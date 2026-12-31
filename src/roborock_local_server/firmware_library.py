"""The versions of a vacuum's software: which ones there are, and the ones the owner downloaded to this server.

Roborock says which update a vacuum may have and gives its address. The file is fetched once, checked against the
checksum in that address and stored in the data folder. Installing one is the owner's choice on the dashboard, so it
also works while updates are blocked for apps, and the vacuum gets the file from this server, not from the internet.

Roborock only names the newest version. Older ones are found by asking for every version number below the one the vacuum
runs (firmware_scan.py), which takes minutes and installs nothing. What was found stays in the version catalog.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import firmware_versions, ota_dry_run
from .firmware_catalog import SOURCE_OFFER
from .ota_dry_run import PackageRefused, package_address, package_md5

logger = logging.getLogger("real_stack.api")

_ID = re.compile(r"^[0-9a-f]{32}$")
# Room that must be left on the disk after a download, so the server itself never runs out.
SPARE_BYTES = 500 * 1024 * 1024
NO_ANSWER = "Roborock didn't answer. Check the server's internet and try again later."
# A check may wait this long for a version's date and size, which the list can do without.
DETAILS_SECONDS = 12


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


class FirmwareLibrary:
    """The folder ``runtime/vacuum_updates``: one ``<checksum>.pkg`` per update, an ``index.json`` that describes them, and
    ``looked.json`` with when each vacuum's newer and older versions were last looked for."""

    def __init__(self, supervisor: Any) -> None:
        self._supervisor = supervisor
        self._task: asyncio.Task[None] | None = None
        self._busy = False
        # The download that is running, or the last one when it failed: what the page shows.
        self.current: dict[str, Any] | None = None
        self._search: asyncio.Task[None] | None = None  # notes how the running search for older versions ends
        self._search_starting = False

    @property
    def folder(self) -> Path:
        return self._supervisor.paths.runtime_dir / "vacuum_updates"

    def path(self, update_id: str) -> Path:
        if not _ID.match(update_id):
            raise ValueError("not an update id")
        return self.folder / f"{update_id}.pkg"

    # ---- What is stored ----

    def _read(self, name: str) -> dict[str, dict[str, Any]]:
        try:
            data = json.loads((self.folder / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return {key: value for key, value in data.items() if isinstance(value, dict)} if isinstance(data, dict) else {}

    def _write(self, name: str, data: dict[str, dict[str, Any]]) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        partial = self.folder / f"{name}.tmp"
        partial.write_text(json.dumps(data, indent=2, sort_keys=True), encoding="utf-8")
        partial.replace(self.folder / name)

    def _load(self) -> dict[str, dict[str, Any]]:
        return {key: value for key, value in self._read("index.json").items() if _ID.match(key)}

    def _save(self, index: dict[str, dict[str, Any]]) -> None:
        self._write("index.json", index)

    def _note(self, duid: str, **facts: Any) -> None:
        """Remembers when this vacuum's versions were looked for, and how that ended."""
        looked = self._read("looked.json")
        looked[duid] = {**looked.get(duid, {}), **facts}
        self._write("looked.json", looked)

    def entry(self, update_id: str) -> dict[str, Any] | None:
        found = self._load().get(update_id) if _ID.match(update_id) else None
        return {"id": update_id, **found} if found and self.path(update_id).is_file() else None

    def entries(self) -> list[dict[str, Any]]:
        """Every stored update, newest version first."""
        found = [entry for key in self._load() if (entry := self.entry(key))]
        return sorted(found, key=lambda entry: firmware_versions.parse(entry["version"]) or (), reverse=True)

    def remove(self, update_id: str) -> str:
        """Deletes a stored update, or stops its download. Returns why not, or an empty string."""
        if self.current and self.current["id"] == update_id:
            if self._task is not None and not self._task.done():
                self._task.cancel()
            self.current = None
            if self.entry(update_id) is None:
                return ""
        if self.entry(update_id) is None:
            return "That update isn't on the server anymore."
        if ota_dry_run._PINNED.get(f"{update_id}.pkg"):
            return "That update is being installed right now."
        self.path(update_id).unlink(missing_ok=True)
        index = self._load()
        index.pop(update_id, None)
        self._save(index)
        return ""

    # ---- Asking Roborock ----

    def _not_available(self, duid: str) -> str:
        """Why there can be no update for this vacuum, or an empty string."""
        cloud, installer = self._supervisor.cloud_manager, self._supervisor.ota_installer
        vacuum = installer._vacuum(duid)
        if vacuum is None:
            return "The server doesn't know this vacuum."
        if installer._unsupported_protocol(vacuum):
            return "This model can't be updated through the server."
        try:
            cloud._stored_cloud_login()
        except ValueError:
            return "First copy your vacuum's details from Roborock. That's in Settings, under Firmware Updates."
        if not any(str(row.get("duid") or "") == duid for row in cloud.firmware_devices()):
            return (
                "Roborock only has updates for vacuums in your Roborock account, and this one isn't in the details you copied. "
                "Add it to the official app, then copy its details again."
            )
        return ""

    async def offer(self, duid: str) -> dict[str, Any]:
        """What Roborock offers this vacuum now, against the version the vacuum itself reports."""
        reason = self._not_available(duid)
        if reason:
            return {"error": reason}
        reported = firmware_versions.reported_version(self._supervisor.context.snapshot_store, duid)
        try:
            info = await self._supervisor.cloud_manager.firmware_update_info(duid)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Asking Roborock about an update for %s failed: %s", duid, exc)
            return {"error": NO_ANSWER}
        info = firmware_versions.apply_reported(info, reported)
        if not isinstance(info, dict):
            return {"error": NO_ANSWER}
        await asyncio.gather(*(self._describe(duid, str(info.get(key) or "")) for key in ("version", "currentVersion")))
        self._note(duid, checked_at=_now())
        return {
            "updatable": info.get("updatable") is True, "version": str(info.get("version") or ""),
            "current": str(info.get("currentVersion") or ""), "notes": str(info.get("desc") or ""),
        }

    async def _describe(self, duid: str, version: str) -> None:
        """Puts a version Roborock has for this vacuum in the catalog, with its date and size, so that the page can list it."""
        installer = self._supervisor.ota_installer
        model = installer.model_of(duid)
        known = installer.catalog.entry(model, version) or {}
        if not model or firmware_versions.parse(version) is None or (known.get("md5") and known.get("size") and known.get("released")):
            return
        try:
            async with asyncio.timeout(DETAILS_SECONDS):
                url = await package_address(self._supervisor.cloud_manager, duid, version)
                released, size = await ota_dry_run.package_headers(url) if url else ("", None)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Asking Roborock about version %s of %s failed: %s", version, duid, exc)
            return
        if url:
            installer.catalog.add(model, version, source=SOURCE_OFFER, url=url, md5=package_md5(url), size=size, released=released)

    async def find_older(self, duid: str) -> str:
        """Begins looking for older versions in the background. Returns why not, or an empty string."""
        reason, installer = self._not_available(duid), self._supervisor.ota_installer
        if reason:
            return reason
        if self._search_starting or installer.scan.running:
            return "The server is already looking for older versions. Wait until it's done."
        self._search_starting = True
        try:
            status, answer = await installer.start_scan(duid)
        finally:
            self._search_starting = False
        if status != 200:
            logger.warning("Looking for older versions for %s couldn't start: %s", duid, answer.get("error"))
            return "The server doesn't know yet which version the vacuum runs. Press Check for updates, then try again."
        self._search = asyncio.create_task(self._follow_search(duid, str(answer["scan"].get("startVersion") or "")))
        return ""

    async def _follow_search(self, duid: str, running: str) -> None:
        await self._describe(duid, running)  # the search itself starts below this one
        scan = self._supervisor.ota_installer.scan
        await scan.wait()
        state = scan.state()
        self._note(duid, searched_at=state.get("finishedAt") or _now(), search_ended=state.get("stoppedReason") or "error")

    def stop_search(self, duid: str) -> str:
        """Ends the search for this vacuum. What it found so far stays. Returns why not, or an empty string."""
        scan = self._supervisor.ota_installer.scan
        if not scan.running or scan.state().get("duid") != duid:
            return "The server isn't looking for older versions anymore."
        scan.cancel()
        return ""

    def _versions(self, duid: str) -> dict[str, Any]:
        """What the page lists for one vacuum: every version known for its model, newest first, each with the id of its
        file when that is on this server, and when somebody last looked for newer and older ones."""
        installer, rows = self._supervisor.ota_installer, {}
        for entry in installer.catalog.versions(installer.model_of(duid)):
            rows[firmware_versions.parse(entry["version"])] = {"version": entry["version"], "size": entry.get("size"), "released": entry.get("released") or ""}
        for entry in self.entries():
            if duid in entry.get("vacuums", []):
                row = rows.setdefault(firmware_versions.parse(entry["version"]), {"version": entry["version"], "size": None, "released": ""})
                row |= {"id": entry["id"], "size": entry.get("size") or row["size"], "released": entry.get("released") or row["released"], "downloaded_at": entry.get("downloaded_at") or ""}
        looked, scan = self._read("looked.json").get(duid, {}), installer.scan.state()
        search = {"at": looked.get("searched_at") or "", "ended": looked.get("search_ended") or "", "running": False}
        if scan.get("running") and scan.get("duid") == duid:
            search |= {"running": True, "stopping": installer.scan._cancel, "checking": scan.get("checking") or "", "found": len(scan.get("found") or [])}
        return {
            "versions": [rows[key] for key in sorted(rows, key=lambda key: key or (), reverse=True)],
            "checked_at": looked.get("checked_at") or "", "search": search,
        }

    async def download(self, duid: str, version: str) -> str:
        """Begins fetching an update in the background. Returns why not, or an empty string."""
        if self._busy or (self._task is not None and not self._task.done()):
            return "Another update is downloading. Wait until it's done."
        self._busy = True
        try:
            return await self._begin(duid, version)
        finally:
            self._busy = False

    async def _begin(self, duid: str, version: str) -> str:
        reason = self._not_available(duid) or ("" if firmware_versions.parse(version) else "That isn't a version number.")
        if reason:
            return reason
        try:
            url = await package_address(self._supervisor.cloud_manager, duid, version)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Asking Roborock for the file of %s failed: %s", version, exc)
            return NO_ANSWER
        if not url:
            return f"Roborock has no file of version {version} for this vacuum."
        update_id = package_md5(url)
        index = self._load()
        if self.entry(update_id):
            # Another vacuum already needed this very file, and Roborock just named it for this one too.
            index[update_id]["vacuums"] = sorted({*index[update_id].get("vacuums", []), duid})
            self._save(index)
            self.current = None
            return ""
        released, size = await ota_dry_run.package_headers(url)
        installer = self._supervisor.ota_installer
        installer.catalog.add(installer.model_of(duid), version, source=SOURCE_OFFER, url=url, md5=update_id, size=size, released=released)
        self.folder.mkdir(parents=True, exist_ok=True)
        for leftover in self.folder.glob("*.part"):  # a download the last restart cut off
            leftover.unlink(missing_ok=True)
        if shutil.disk_usage(self.folder).free < (size or ota_dry_run.MAX_PACKAGE_BYTES) + SPARE_BYTES:
            return "There isn't enough free space on the server's computer."
        self.current = {"id": update_id, "vacuum": duid, "version": version, "received": 0, "size": size, "failed": ""}
        entry = {
            "version": version, "model": self._supervisor.ota_installer.model_of(duid), "vacuums": [duid], "url": url,
            "filename": url.rsplit("/", 1)[-1], "released": released,
        }
        self._task = asyncio.create_task(self._fetch(self.current, entry))
        return ""

    async def _fetch(self, state: dict[str, Any], entry: dict[str, Any]) -> None:
        target = self.path(state["id"])

        def progress(received: int) -> None:
            state["received"] = received

        try:
            checksum, headers = await ota_dry_run._download_to_file(entry["url"], target, progress)
            if checksum != state["id"]:
                target.unlink(missing_ok=True)
                raise PackageRefused("The file arrived damaged. Try again.")
            index = self._load()
            index[state["id"]] = {
                **entry, "size": target.stat().st_size, "downloaded_at": _now(),
                "headers": {key: value for key, value in headers.items() if key.lower() not in ota_dry_run._NOT_MIRRORED},
            }
            self._save(index)
            logger.info("Downloaded vacuum update %s (%s)", entry["version"], entry["filename"])
            if self.current is state:
                self.current = None
        except Exception as exc:  # noqa: BLE001
            logger.warning("Downloading vacuum update %s failed: %s", entry["version"], exc)
            state["failed"] = str(exc) if isinstance(exc, PackageRefused) else "The download stopped. Check the server's internet and try again."

    # ---- For the installer ----

    async def package(self, update_id: str) -> dict[str, Any]:
        """The stored file as the installer needs it, checked again. It stays pinned until the installer releases it."""
        entry, name = self.entry(update_id), f"{update_id}.pkg"
        if entry is None:
            raise PackageRefused("That update isn't on the server anymore.")
        ota_dry_run.pin_package(name)
        try:
            path = self.path(update_id)
            if await asyncio.get_running_loop().run_in_executor(None, ota_dry_run._file_md5, path) != update_id:
                raise PackageRefused("The stored file is damaged. Delete it and download it again.")
        except BaseException:
            ota_dry_run.release_package(name)
            raise
        return {"url": entry["url"], "md5": update_id, "data": path, "filename": entry["filename"], "headers": dict(entry.get("headers") or {})}

    def payload(self) -> dict[str, Any]:
        """Everything the dashboard's page shows, without the addresses."""
        installer = self._supervisor.ota_installer
        shown = ("id", "version", "model", "vacuums", "size", "released", "downloaded_at")
        vacuums = [str(vac.get("duid")) for vac in self._supervisor._vacuums_payload()["vacuums"] if vac.get("duid")]
        try:
            self._supervisor.cloud_manager._stored_cloud_login()
            account = [str(row["duid"]) for row in self._supervisor.cloud_manager.firmware_devices()]
            copied = True
        except ValueError:
            account, copied = [], False
        return {
            "copied": copied, "account": account,  # whose details were copied from Roborock; only those can have updates
            "downloads": [{key: entry.get(key) for key in shown} for entry in self.entries()],
            "downloading": dict(self.current) if self.current else None,
            "installs": {duid: state for duid in vacuums if (state := installer.install_state(duid))},
            "lists": {duid: self._versions(duid) for duid in vacuums},
        }
