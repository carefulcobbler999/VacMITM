import asyncio
import time
from collections import namedtuple

import pytest

import roborock_local_server.ota_install as ota_install
from roborock_local_server import firmware_library, firmware_scan, ota_dry_run
from roborock_local_server.firmware_library import FirmwareLibrary
from test_ota_firmware import _client
from test_ota_install import Robot
from test_ota_install_safety import REPORT, _client_for
from test_ota_package_dry_run import MD5, PACKAGE, URL, FakeCloud, _no_network  # noqa: F401

OFFER = {"currentVersion": "02.15.26", "version": "02.16.00", "updatable": True, "desc": "Fixes"}


class Cloud(FakeCloud):
    """Roborock, with one vacuum in the account and one update for it."""

    login, devices, offer, error = True, [{"duid": "robot"}, {"duid": "second"}], OFFER, None

    def _stored_cloud_login(self):
        if not self.login:
            raise ValueError("No cloud login is stored. Request a code and sign in first.")

    def firmware_devices(self):
        return self.devices

    async def firmware_update_info(self, duid, *, lang="en"):
        if self.error:
            raise self.error
        return dict(self.offer)


@pytest.fixture
def server(tmp_path, monkeypatch):
    """A signed-in dashboard on a server that blocks updates, with a connected vacuum called robot."""
    client, supervisor, _ = _client(tmp_path, blocked=True)
    vacuums = [{"duid": "robot", "local_key": "k", "model": "roborock.vacuum.a296", "connected": True, "pv": "1.0"}]
    monkeypatch.setattr(supervisor, "_vacuums_payload", lambda: {"vacuums": vacuums})
    monkeypatch.setattr(supervisor, "cloud_manager", Cloud())
    monkeypatch.setattr(ota_dry_run, "INSTALL_WATCH_SECONDS", 2)
    monkeypatch.setattr(ota_install, "REPORT_WAIT_SECONDS", 0.2)
    monkeypatch.setattr(ota_install, "REPORT_POLL_SECONDS", 0.02)
    supervisor.context.snapshot_store.record_firmware_version("robot", REPORT % "02.15.26")

    async def headers(url):
        return "2026-11-02T09:00:00Z", len(PACKAGE)

    async def to_file(url, target, on_progress=None):
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(PACKAGE)
        if on_progress:
            on_progress(len(PACKAGE))
        return MD5, {"Etag": f'"{MD5}"', "Content-Length": "1"}

    monkeypatch.setattr(ota_dry_run, "package_headers", headers)
    monkeypatch.setattr(ota_dry_run, "_download_to_file", to_file)
    with client:
        assert client.post("/admin/api/login", json={"password": "correct horse battery staple"}).status_code == 200
        client.supervisor, client.vacuums = supervisor, vacuums
        yield client


def _until(client, done):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        payload = client.get("/admin/api/firmware/downloads").json()
        if done(payload):
            return payload
        time.sleep(0.02)
    raise AssertionError(payload)


def _download(client, duid="robot"):
    assert client.post(f"/admin/api/firmware/{duid}/download", json={"version": "02.16.00"}).status_code == 200
    return _until(client, lambda payload: payload["downloading"] is None)


def _robot(server, monkeypatch, states=("idle", "downloading", "installing", None, "idle"), report="02.16.00", **kwargs):
    robot = Robot(states, **kwargs)
    robot.fetch_from = server.supervisor.ota_dry_run
    robot.on_ota = lambda: server.supervisor.context.snapshot_store.record_firmware_version("robot", REPORT % report)
    monkeypatch.setattr(ota_install, "_RoutineMqttClient", _client_for(robot))
    return robot


def _install(server):
    return server.post("/admin/api/firmware/robot/install", json={"id": MD5})


def _ended(payload):
    return payload["installs"] and not payload["installs"]["robot"]["running"]


def test_a_download_is_kept_and_listed_and_installs_nothing(server) -> None:
    payload = _download(server)

    (entry,) = payload["downloads"]
    assert entry.pop("downloaded_at")
    assert entry == {
        "id": MD5, "version": "02.16.00", "model": "roborock.vacuum.a296", "vacuums": ["robot"], "size": len(PACKAGE), "released": "2026-11-02T09:00:00Z",
    }
    assert payload["installs"] == {} and URL not in str(payload)
    # An install clears its own working folder, which must not take the owner's downloads with it.
    ota_dry_run.clean_package_cache(server.supervisor.ota_installer.cache_dir)
    assert [entry["id"] for entry in FirmwareLibrary(server.supervisor).entries()] == [MD5]


def test_the_check_says_what_roborock_offers(server) -> None:
    check = lambda duid="robot": server.post(f"/admin/api/firmware/{duid}/check")  # noqa: E731
    assert check().json() == {"updatable": True, "version": "02.16.00", "current": "02.15.26", "notes": "Fixes"}
    server.supervisor.context.snapshot_store.record_firmware_version("robot", REPORT % "02.16.00")
    assert check().json()["updatable"] is False


@pytest.mark.parametrize(("change", "words"), [
    ({"login": False}, "copy your vacuum's details"),
    ({"devices": []}, "isn't in the details you copied"),
    ({"error": RuntimeError("secret detail")}, "Roborock didn't answer"),
])
def test_a_check_that_cannot_work_says_why(server, change, words) -> None:
    for key, value in change.items():
        setattr(server.supervisor.cloud_manager, key, value)
    answer = server.post("/admin/api/firmware/robot/check")
    assert answer.status_code == 409 and words in answer.json()["error"] and "secret" not in answer.text


def test_the_page_knows_whose_details_were_copied(server) -> None:
    payload = server.get("/admin/api/firmware/downloads").json()
    assert payload["copied"] is True and payload["account"] == ["robot", "second"]
    server.supervisor.cloud_manager.login = False
    payload = server.get("/admin/api/firmware/downloads").json()
    assert payload["copied"] is False and payload["account"] == []


def test_unknown_and_unsupported_vacuums_are_turned_away(server) -> None:
    server.vacuums.append({"duid": "q7", "pv": "B01", "connected": True})
    for duid, words in (("q7", "can't be updated through the server"), ("nobody", "doesn't know this vacuum")):
        for action in ("check", "download"):
            answer = server.post(f"/admin/api/firmware/{duid}/{action}", json={"version": "02.16.00"})
            assert answer.status_code == 409 and words in answer.json()["error"]
    assert server.supervisor.cloud_manager.asked == []


def test_the_owners_install_works_while_updates_are_blocked_for_apps(server, monkeypatch) -> None:
    _download(server)
    robot = _robot(server, monkeypatch)

    assert _install(server).json()["installs"]["robot"]["running"] is True
    payload = _until(server, _ended)

    assert payload["installs"]["robot"] | {"progress": ""} == {"version": "02.16.00", "running": False, "status": "IDLE", "progress": "", "failed": ""}
    sent = next(params for method, params in robot.asked if method == "miIO.ota")
    assert sent["file_md5"] == MD5 and sent["app_url"].startswith(server.supervisor.context.api_url()) and sent["install"] == "1"
    assert server.supervisor.updates_blocked() is True
    # It stays for the next vacuum, or until the owner deletes it.
    assert [entry["id"] for entry in payload["downloads"]] == [MD5] and not ota_dry_run._PINNED


def test_a_vacuum_that_is_not_ready_is_left_alone(server, monkeypatch) -> None:
    _download(server)
    robot = _robot(server, monkeypatch, battery=10)
    _install(server)
    payload = _until(server, _ended)
    assert "battery" in payload["installs"]["robot"]["failed"]
    assert not any(method == "miIO.ota" for method, _ in robot.asked) and not ota_dry_run._PINNED


def test_installs_that_make_no_sense_are_refused(server, monkeypatch) -> None:
    robot = _robot(server, monkeypatch)
    assert "isn't on the server" in _install(server).json()["error"]
    _download(server)
    server.vacuums.append({"duid": "second", "connected": True, "pv": "1.0"})
    assert "wasn't downloaded for this vacuum" in server.post("/admin/api/firmware/second/install", json={"id": MD5}).json()["error"]

    store = server.supervisor.context.snapshot_store
    for running, words in (("02.16.00", "already runs"), ("02.17.00", "has to be confirmed")):
        store.record_firmware_version("robot", REPORT % running)
        answer = _install(server)
        assert answer.status_code == 409 and words in answer.json()["error"]
    store.record_firmware_version("robot", REPORT % "02.15.26")
    server.vacuums[0]["connected"] = False
    assert "isn't connected" in _install(server).json()["error"]
    assert robot.asked == []


def test_one_file_can_serve_a_second_vacuum_without_a_second_download(server, monkeypatch) -> None:
    _download(server)
    server.vacuums.append({"duid": "second", "connected": True, "pv": "1.0"})

    async def no_download(*args):
        raise AssertionError("downloaded twice")

    monkeypatch.setattr(ota_dry_run, "_download_to_file", no_download)
    (entry,) = _download(server, "second")["downloads"]
    assert entry["vacuums"] == ["robot", "second"]


def test_a_damaged_download_is_not_kept(server, monkeypatch) -> None:
    async def damaged(url, target, on_progress=None):
        target.write_bytes(b"x")
        return "0" * 32, {}

    monkeypatch.setattr(ota_dry_run, "_download_to_file", damaged)
    server.post("/admin/api/firmware/robot/download", json={"version": "02.16.00"})
    payload = _until(server, lambda payload: payload["downloading"]["failed"])
    assert "damaged" in payload["downloading"]["failed"] and payload["downloads"] == []
    assert list(server.supervisor.firmware_library.folder.glob("*.pkg")) == []


def test_a_stored_file_that_went_bad_is_not_installed(server, monkeypatch) -> None:
    _download(server)
    robot = _robot(server, monkeypatch)
    server.supervisor.firmware_library.path(MD5).write_bytes(b"x")
    _install(server)
    payload = _until(server, _ended)
    assert "damaged" in payload["installs"]["robot"]["failed"] and robot.asked == [] and not ota_dry_run._PINNED


def test_a_download_can_be_cancelled_and_only_one_runs(server, monkeypatch) -> None:
    async def slow(url, target, on_progress=None):
        on_progress(5)
        await asyncio.sleep(60)

    monkeypatch.setattr(ota_dry_run, "_download_to_file", slow)
    server.post("/admin/api/firmware/robot/download", json={"version": "02.16.00"})
    payload = _until(server, lambda payload: payload["downloading"]["received"] == 5)
    assert payload["downloading"]["size"] == len(PACKAGE)
    assert "Another update is downloading" in server.post("/admin/api/firmware/robot/download", json={"version": "02.16.00"}).json()["error"]

    assert server.delete(f"/admin/api/firmware/downloads/{MD5}").json()["downloading"] is None
    assert server.get("/admin/api/firmware/downloads").json()["downloads"] == []


def test_deleting_needs_a_stored_update_that_is_not_in_use(server) -> None:
    _download(server)
    ota_dry_run.pin_package(f"{MD5}.pkg")
    try:
        assert "being installed" in server.delete(f"/admin/api/firmware/downloads/{MD5}").json()["error"]
    finally:
        ota_dry_run.release_package(f"{MD5}.pkg")
    assert server.delete(f"/admin/api/firmware/downloads/{MD5}").json()["downloads"] == []
    assert not server.supervisor.firmware_library.path(MD5).exists()
    for wrong in (MD5, "index.json", "..%2Fconfig"):
        assert server.delete(f"/admin/api/firmware/downloads/{wrong}").status_code in (404, 409)
    assert (server.supervisor.firmware_library.folder / "index.json").is_file()


def test_a_full_disk_stops_the_download_before_it_starts(server, monkeypatch) -> None:
    usage = namedtuple("usage", "total used free")
    monkeypatch.setattr(firmware_library, "shutil", type("Disk", (), {"disk_usage": staticmethod(lambda path: usage(1, 1, 1000))}))
    answer = server.post("/admin/api/firmware/robot/download", json={"version": "02.16.00"})
    assert answer.status_code == 409 and "free space" in answer.json()["error"]
    assert server.get("/admin/api/firmware/downloads").json()["downloading"] is None


def test_every_address_needs_the_admin_login(tmp_path) -> None:
    client, _, _ = _client(tmp_path, blocked=True)
    assert client.get("/admin/api/firmware/downloads").status_code == 401
    assert client.delete(f"/admin/api/firmware/downloads/{MD5}").status_code == 401
    for action in ("check", "download", "install", "older"):
        assert client.post(f"/admin/api/firmware/robot/{action}", json={}).status_code == 401
    assert client.delete("/admin/api/firmware/robot/older").status_code == 401


def _older(server, monkeypatch, versions=("02.15.10", "02.14.08"), before=None):
    """Roborock with these versions for the vacuum, and a search that doesn't wait between its questions."""
    asked = []

    async def iot_get(path, params=None):
        asked.append(params["version"])
        if before:
            await before(len(asked))
        return {"url": URL if params["version"] in {"02.15.26", "02.16.00", *versions} else None}

    async def headers(url):
        return "2026-08-01T09:00:00Z", 7

    async def no_wait(seconds):
        return None

    monkeypatch.setattr(server.supervisor.cloud_manager, "iot_get", iot_get, raising=False)
    monkeypatch.setattr(firmware_scan, "package_headers", headers)
    monkeypatch.setattr(server.supervisor.ota_installer.scan, "_sleep", no_wait)
    return asked


def _listed(payload, duid="robot"):
    return [row["version"] for row in payload["lists"][duid]["versions"]]


def test_older_versions_are_found_and_listed_without_touching_the_vacuum(server, monkeypatch) -> None:
    robot = _robot(server, monkeypatch)
    _older(server, monkeypatch)
    before = server.get("/admin/api/firmware/downloads").json()["lists"]["robot"]
    assert before == {"versions": [], "checked_at": "", "search": {"at": "", "ended": "", "running": False}}

    started = server.post("/admin/api/firmware/robot/older")
    assert started.status_code == 200 and started.json()["lists"]["robot"]["search"]["running"] is True
    payload = _until(server, lambda payload: payload["lists"]["robot"]["search"]["at"])

    assert _listed(payload) == ["02.15.26", "02.15.10", "02.14.08"]  # the running one too, so that it can be kept as a way back
    assert payload["lists"]["robot"]["versions"][1] == {"version": "02.15.10", "size": 7, "released": "2026-08-01T09:00:00Z"}
    assert payload["lists"]["robot"]["search"] | {"at": ""} == {"at": "", "ended": "empty_minors", "running": False}
    assert payload["downloads"] == [] and robot.asked == [] and URL not in str(payload)


def test_a_search_can_be_stopped_and_only_one_runs(server, monkeypatch) -> None:
    async def slowly(count):
        if count > 30:
            await asyncio.sleep(0.02)

    _older(server, monkeypatch, before=slowly)
    assert server.delete("/admin/api/firmware/robot/older").status_code == 409
    server.post("/admin/api/firmware/robot/older")
    assert "already looking" in server.post("/admin/api/firmware/robot/older").json()["error"]
    _until(server, lambda payload: payload["lists"]["robot"]["search"].get("found"))

    assert server.delete("/admin/api/firmware/robot/older").status_code == 200
    payload = _until(server, lambda payload: not payload["lists"]["robot"]["search"]["running"] and payload["lists"]["robot"]["search"]["at"])
    assert payload["lists"]["robot"]["search"]["ended"] == "cancelled" and "02.15.10" in _listed(payload)


def test_a_search_that_roborock_stops_answering_says_so(server, monkeypatch) -> None:
    async def fail(count):
        if count > 40:
            raise RuntimeError("secret detail")

    _older(server, monkeypatch, before=fail)
    server.post("/admin/api/firmware/robot/older")
    payload = _until(server, lambda payload: payload["lists"]["robot"]["search"]["at"])
    assert payload["lists"]["robot"]["search"]["ended"] == "error" and "secret" not in str(payload)


@pytest.mark.parametrize(("change", "words"), [({"login": False}, "copy your vacuum's details"), ({"devices": []}, "isn't in the details you copied")])
def test_a_search_that_cannot_work_says_why(server, change, words) -> None:
    for key, value in change.items():
        setattr(server.supervisor.cloud_manager, key, value)
    answer = server.post("/admin/api/firmware/robot/older")
    assert answer.status_code == 409 and words in answer.json()["error"]


def test_a_check_lists_the_newest_and_the_running_version(server) -> None:
    server.post("/admin/api/firmware/robot/check")
    listed = server.get("/admin/api/firmware/downloads").json()["lists"]["robot"]
    assert listed["checked_at"] and [(row["version"], row["size"]) for row in listed["versions"]] == [("02.16.00", len(PACKAGE)), ("02.15.26", len(PACKAGE))]
    (stored, running) = _download(server)["lists"]["robot"]["versions"]
    assert stored["id"] == MD5 and stored["downloaded_at"] and "id" not in running


def _go_back(server, older="02.16.00"):
    server.supervisor.context.snapshot_store.record_firmware_version("robot", REPORT % "02.17.00")
    return server.post("/admin/api/firmware/robot/install", json={"id": MD5, "older": older})


def test_going_back_works_while_updates_are_blocked_once_it_is_confirmed(server, monkeypatch) -> None:
    _download(server)
    robot = _robot(server, monkeypatch)
    for unconfirmed in ("", "02.15.26", "yes"):
        assert "has to be confirmed" in _go_back(server, unconfirmed).json()["error"]
    assert robot.asked == []

    assert _go_back(server).status_code == 200
    payload = _until(server, _ended)
    assert payload["installs"]["robot"]["status"] == "IDLE" and payload["installs"]["robot"]["failed"] == ""
    assert any(method == "miIO.ota" for method, _ in robot.asked) and server.supervisor.updates_blocked() is True
    # Confirming here opens nothing for apps: their way to another version stays off.
    assert server.supervisor.ota_installer.other_versions_allowed is False


@pytest.mark.parametrize(("running", "words"), [
    (URL.replace("/a101/", "/a202/"), "different hardware"),
    (URL.replace("pearl-s_", "other_"), "different hardware"),
    (None, "couldn't check that this version fits"),
])
def test_going_back_to_a_file_that_may_not_fit_is_refused(server, monkeypatch, running, words) -> None:
    _download(server)
    robot = _robot(server, monkeypatch)

    async def iot_get(path, params=None):
        return {"url": running if params["version"] == "02.17.00" else URL}

    monkeypatch.setattr(server.supervisor.cloud_manager, "iot_get", iot_get, raising=False)
    answer = _go_back(server)
    assert answer.status_code == 409 and words in answer.json()["error"] and robot.asked == []
    assert not ota_dry_run._PINNED and server.supervisor.ota_installer._busy() is False
