"""Standalone admin/dashboard adapter routes."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
from pathlib import Path
from typing import Any

from cryptography import x509
from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response

from . import __version__, firmware_versions
from .admin_setup import ServiceCheck, check_router_name, known_vacuums, load_progress, pairing_kit, pairing_kit_available, router_guides, save_progress
from .certs import certificate_expiry_unix_seconds, certificate_maker
from .config import AppConfig, AppPaths
from .firmware_catalog import SOURCE_PROBE
from .ota_dry_run import package_address, package_headers, package_md5
from .product_registry import PRODUCT_NAMES
from .security import LoginThrottle


_UI_DIR = Path(__file__).parent / "admin_ui"
# The pages' typeface. It comes from this server, so the dashboard looks the same without internet and tells no one else that it was opened.
_FONTS = frozenset({"Geist.woff2", "GeistMono.woff2"})
# The vacuum and its dock, in the parts the page puts together and moves. Made for this project, so they may be shared with it.
_ICONS = frozenset({"180.png", "192.png", "512.png"})
# Lets phones put the page on the home screen as an app of its own.
_WEB_APP = {
    "name": "VacMITM", "short_name": "VacMITM", "id": "/admin", "start_url": "/admin#overview", "scope": "/admin", "display": "standalone",
    "background_color": "#101113", "theme_color": "#101113",
    "icons": [{"src": f"/admin/icons/{size}.png", "sizes": f"{size}x{size}", "type": "image/png", "purpose": "any maskable"} for size in (192, 512)],
}
_PICTURES = frozenset(path.name for path in (_UI_DIR / "pictures").glob("*.webp"))
# Changes with every update that changes the page. A page that's still open compares it with its own and loads the new one.
_PAGE_VERSION = hashlib.sha256(b"".join((_UI_DIR / name).read_bytes() for name in ("dashboard.html", "scene.js"))).hexdigest()[:12]
# Phones like to bring back an old copy of a page. Without a stored one they have to ask.
_NOT_STORED = {"Cache-Control": "no-store"}


def _certificate_from(config: AppConfig, paths: AppPaths) -> str:
    """Where the server's name and certificate come from, so that the guide only tells people what concerns them."""
    if config.tls.mode != "provided":
        return config.tls.mode.removesuffix("_acme")  # duckdns or cloudflare
    if config.network.stack_fqdn.endswith(".ts.net"):
        return "tailscale"
    # The owner's own files. Anywhere else, such as in Home Assistant or a proxy, something outside this server looks after them.
    return "files" if config.network.listener_mode == "local_tls" and paths.cert_file.parent == paths.certs_dir else "other"


def _certificate_kind(config: AppConfig, paths: AppPaths) -> str:
    """Whose certificate this server has, in the words of vacuums.json, or nothing when that isn't known."""
    maker = ""
    with contextlib.suppress(OSError, ValueError, UnsupportedAlgorithm):
        cert = x509.load_pem_x509_certificate(paths.cert_file.read_bytes())
        maker = certificate_maker(cert)
        if maker == "zerossl" and isinstance(cert.public_key(), ec.EllipticCurvePublicKey):
            return "ecdsa"  # one model only accepts this one
    if not maker and config.tls.mode != "provided":
        maker = config.tls.acme_server
    return "tailscale" if maker == "letsencrypt" or _certificate_from(config, paths) == "tailscale" else maker


async def _json_object(request: Request) -> dict[str, Any]:
    try:
        body = await request.json()
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def _admin_login_html() -> str:
    return (_UI_DIR / "login.html").read_text(encoding="utf-8")


def _admin_dashboard_html(project_support: dict[str, Any]) -> str:
    # "<" is escaped so no value can close the script element the JSON sits in.
    page = (_UI_DIR / "dashboard.html").read_text(encoding="utf-8").replace("__PAGE_VERSION__", _PAGE_VERSION)
    for marker, value in (("__SUPPORT_JSON__", project_support), ("__ROUTERS_JSON__", router_guides()), ("__VACUUMS_JSON__", known_vacuums())):
        page = page.replace(marker, json.dumps(value).replace("<", "\\u003c"))
    return page


def register_standalone_admin_routes(
    *,
    app: FastAPI,
    supervisor: Any,
    project_support: dict[str, Any],
) -> None:
    @app.get("/admin", response_class=HTMLResponse)
    async def admin_page(request: Request) -> HTMLResponse:
        if not supervisor._authenticated(request):
            return HTMLResponse(_admin_login_html(), headers=_NOT_STORED)
        return HTMLResponse(_admin_dashboard_html(project_support), headers=_NOT_STORED)

    @app.get("/admin/fonts/{name}")
    async def admin_font(name: str) -> Response:
        # No sign-in needed: the sign-in page uses it too. Only these two files can be asked for.
        if name not in _FONTS:
            return JSONResponse({"error": "Not Found"}, status_code=404)
        return FileResponse(_UI_DIR / "fonts" / name, media_type="font/woff2", headers={"Cache-Control": "public, max-age=2592000"})

    @app.get("/admin/app.webmanifest")
    async def admin_web_app() -> Response:
        # No sign-in needed, like the typeface: phones ask for these two without the page's sign-in, and they say nothing about this server.
        return JSONResponse(_WEB_APP, media_type="application/manifest+json", headers={"Cache-Control": "no-cache"})

    @app.get("/admin/icons/{name}")
    async def admin_icon(name: str) -> Response:
        if name not in _ICONS:
            return JSONResponse({"error": "Not Found"}, status_code=404)
        return FileResponse(_UI_DIR / "icons" / name, media_type="image/png", headers={"Cache-Control": "public, max-age=2592000"})

    @app.get("/admin/scene.js")
    async def admin_scene(request: Request) -> Response:
        supervisor._require_admin(request)
        return FileResponse(_UI_DIR / "scene.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/admin/pictures/{name}")
    async def admin_picture(name: str, request: Request) -> Response:
        supervisor._require_admin(request)
        if name not in _PICTURES:
            return JSONResponse({"error": "Not Found"}, status_code=404)
        # Kept by the browser for a month. The page puts a number behind the name, which changes when the pictures do.
        return FileResponse(_UI_DIR / "pictures" / name, media_type="image/webp", headers={"Cache-Control": "private, max-age=2592000"})

    login_throttle = LoginThrottle()

    @app.post("/admin/api/login")
    async def admin_login(request: Request) -> JSONResponse:
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        password = str((body or {}).get("password") or "")
        matches = await login_throttle.check(password, supervisor.config.admin.password_hash)
        if matches is None:
            return JSONResponse({"error": "Too many wrong passwords. Wait a minute, then try again."}, status_code=429)
        if not matches:
            return JSONResponse({"error": "Invalid password"}, status_code=401)
        response = JSONResponse({"ok": True})
        response.set_cookie(
            supervisor.session_manager.cookie_name,
            supervisor.session_manager.issue(),
            httponly=True,
            secure=supervisor.cookie_secure(request),
            samesite="lax",
            max_age=supervisor.config.admin.session_ttl_seconds,
            path="/",
        )
        return response

    @app.post("/admin/api/logout")
    async def admin_logout() -> JSONResponse:
        response = JSONResponse({"ok": True})
        response.delete_cookie(supervisor.session_manager.cookie_name, path="/")
        return response

    service_check = ServiceCheck()

    @app.get("/admin/api/status")
    async def admin_status(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        payload = supervisor._status_payload()
        await asyncio.to_thread(service_check.update, payload["health"], supervisor.config)
        return JSONResponse({**payload, "page": _PAGE_VERSION})

    @app.get("/admin/api/server-info")
    async def admin_server_info(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        network = supervisor.config.network
        return JSONResponse({
            "version": __version__,
            "address": f"{network.stack_fqdn}:{network.advertised_https_port}",
            "login_email": supervisor.config.admin.protocol_login_email,
            "pairing_kit": pairing_kit_available(),
            "map": supervisor.map_page is not None and supervisor.map_page.available,
            # Set by the Home Assistant app (home_assistant_addon). The page then says where things are there, not on a Windows PC.
            "home_assistant": os.environ.get("VACMITM_HOME_ASSISTANT") == "1",
            # The names behind the model codes, for the preview people see before they add a vacuum.
            "models": {code.rsplit(".", 1)[-1]: name for code, name in PRODUCT_NAMES.items() if ".vacuum." in code and name},
            # The name a vacuum's camera looks for, which needs its own entry in the router. Empty without live video.
            "camera_name": network.stack_fqdn.removeprefix("api-") if supervisor.config.turn.mode != "disabled" else "",
            "certificate_expires": certificate_expiry_unix_seconds(
                supervisor.certificate_manager.certificate_paths.cert_file
            ),
            "certificate_from": _certificate_from(supervisor.config, supervisor.paths),
            "certificate_kind": _certificate_kind(supervisor.config, supervisor.paths),
            # Only the installer's weekly renewal writes this log. Other provided certificates may have nothing that renews them.
            "certificate_renews": supervisor.config.tls.mode != "provided"
            or (supervisor.paths.data_dir / "certificate-renewal.log").exists(),
        })

    progress_file = supervisor.paths.state_dir / "dashboard_progress.json"

    @app.get("/admin/api/progress")
    async def admin_progress(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse(load_progress(progress_file))

    @app.post("/admin/api/progress")
    async def admin_progress_update(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            return JSONResponse(save_progress(progress_file, await request.json()))
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)

    @app.get("/admin/api/router-check")
    async def admin_router_check(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        network = supervisor.config.network
        return JSONResponse(await asyncio.to_thread(
            check_router_name,
            network.stack_fqdn,
            network.advertised_https_port,
            supervisor.certificate_manager.certificate_paths.cert_file,
            str(load_progress(progress_file)["router"].get("pc") or ""),
        ))

    @app.get("/admin/api/pairing-kit")
    async def admin_pairing_kit(request: Request) -> Response:
        supervisor._require_admin(request)
        network = supervisor.config.network
        kit = pairing_kit(f"{network.stack_fqdn}:{network.advertised_https_port}")
        if kit is None:
            return JSONResponse({"error": "This server was installed without the pairing tool."}, status_code=404)
        return Response(kit, media_type="application/zip", headers={"Content-Disposition": 'attachment; filename="Add a vacuum.zip"'})

    @app.get("/admin/api/vacuums")
    async def admin_vacuums(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse(supervisor._vacuums_payload())

    @app.get("/admin/api/vacuums/{duid}/network")
    async def admin_vacuum_network(duid: str, request: Request) -> JSONResponse:
        """The vacuum's MAC address, for the block in the router. Empty when the vacuum can't be asked."""
        supervisor._require_admin(request)
        return JSONResponse({"mac": await supervisor.vacuum_control.mac(duid)})

    @app.post("/admin/api/vacuums/{duid}/{action}")
    async def admin_vacuum_action(duid: str, action: str, request: Request) -> JSONResponse:
        """Start, send home, stop or find. Answers after the vacuum did, with the reason in "error" when it didn't work."""
        supervisor._require_admin(request)
        reason = await supervisor.vacuum_control.do(duid, action)
        return JSONResponse({"error": reason}, status_code=409) if reason else JSONResponse({"ok": True})

    @app.get("/admin/api/auth")
    async def admin_auth(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse(supervisor._auth_payload())

    @app.post("/admin/api/auth")
    async def admin_auth_update(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            return JSONResponse({"error": "Invalid JSON body"}, status_code=400)
        if not isinstance(body, dict):
            return JSONResponse({"error": "JSON body must be an object"}, status_code=400)
        if "new_connections_enabled" in body:
            new_connections_enabled = body.get("new_connections_enabled")
            if not isinstance(new_connections_enabled, bool):
                return JSONResponse({"error": "new_connections_enabled must be a boolean"}, status_code=400)
            try:
                payload = supervisor.set_new_connections_enabled(new_connections_enabled)
            except Exception as exc:  # noqa: BLE001
                return JSONResponse({"error": str(exc)}, status_code=500)
            return JSONResponse(payload)
        if "updates_blocked" in body:
            updates_blocked = body.get("updates_blocked")
            if not isinstance(updates_blocked, bool):
                return JSONResponse({"error": "updates_blocked must be a boolean"}, status_code=400)
            try:
                payload = supervisor.set_updates_blocked(updates_blocked)
            except ValueError as exc:
                return JSONResponse({"error": str(exc)}, status_code=409)  # the page shows this reason
            except Exception as exc:  # noqa: BLE001
                return JSONResponse({"error": str(exc)}, status_code=500)
            return JSONResponse(payload)
        if "protocol_auth_enabled" in body:
            protocol_auth_enabled = body.get("protocol_auth_enabled")
            if not isinstance(protocol_auth_enabled, bool):
                return JSONResponse({"error": "protocol_auth_enabled must be a boolean"}, status_code=400)
            try:
                payload = supervisor.set_protocol_auth_enabled(protocol_auth_enabled)
            except Exception as exc:  # noqa: BLE001
                return JSONResponse({"error": str(exc)}, status_code=500)
            return JSONResponse(payload)
        return JSONResponse(
            {"error": "new_connections_enabled or protocol_auth_enabled is required"},
            status_code=400,
        )

    @app.delete("/admin/api/auth/sessions/{hawk_id}/{hawk_session}")
    async def admin_auth_delete_session(hawk_id: str, hawk_session: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        if not supervisor.remove_protocol_session(hawk_id=hawk_id, hawk_session=hawk_session):
            return JSONResponse({"error": "Protocol session not found"}, status_code=404)
        return JSONResponse({"ok": True, "auth": supervisor._auth_payload()})

    @app.get("/admin/api/onboarding/devices")
    async def admin_onboarding_devices(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse(supervisor._onboarding_devices_payload())

    @app.post("/admin/api/onboarding/sessions")
    async def admin_onboarding_start(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        duid = str((body or {}).get("duid") or "").strip()
        new_vacuum = bool((body or {}).get("new_vacuum"))
        name = str((body or {}).get("name") or "").strip()
        model = str((body or {}).get("model") or "").strip()
        try:
            payload = supervisor.start_onboarding_session(
                duid=duid,
                new_vacuum=new_vacuum,
                name=name,
                model=model,
            )
        except ValueError as exc:
            return JSONResponse({"error": str(exc)}, status_code=400)
        except KeyError:
            return JSONResponse({"error": "Unknown onboarding device"}, status_code=404)
        return JSONResponse(payload)

    @app.get("/admin/api/onboarding/sessions/{session_id}")
    async def admin_onboarding_status(session_id: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            payload = supervisor.onboarding_session_snapshot(session_id=session_id)
        except KeyError:
            return JSONResponse({"error": "Onboarding session not found"}, status_code=404)
        return JSONResponse(payload)

    @app.delete("/admin/api/onboarding/sessions/{session_id}")
    async def admin_onboarding_delete(session_id: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            payload = supervisor.clear_onboarding_session(session_id=session_id)
        except KeyError:
            return JSONResponse({"error": "Onboarding session not found"}, status_code=404)
        return JSONResponse(payload)


    @app.post("/admin/api/cloud/request-code")
    async def admin_cloud_request_code(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        try:
            result = await supervisor.cloud_manager.request_code(
                email=str((body or {}).get("email") or ""),
                base_url=str((body or {}).get("base_url") or ""),
            )
        except Exception as exc:  # noqa: BLE001
            result = {"success": False, "step": "code_request_failed", "error": str(exc)}
        supervisor.runtime_state.record_cloud_request(result)
        return JSONResponse(result, status_code=200 if result.get("success") else 400)

    @app.post("/admin/api/cloud/submit-code")
    async def admin_cloud_submit_code(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        try:
            result = await supervisor.cloud_manager.submit_code(
                session_id=str((body or {}).get("session_id") or ""),
                code=str((body or {}).get("code") or ""),
            )
            supervisor.refresh_inventory_state()
        except Exception as exc:  # noqa: BLE001
            result = {"success": False, "step": "code_submit_failed", "error": str(exc)}
        supervisor.runtime_state.record_cloud_request(result)
        return JSONResponse(result, status_code=200 if result.get("success") else 400)

    @app.get("/admin/api/cloud/plugins")
    async def admin_cloud_plugins(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse({"success": True, **supervisor.cloud_manager.plugin_catalogs()})

    @app.get("/admin/api/cloud/firmware")
    async def admin_cloud_firmware(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            devices = await supervisor.cloud_manager.firmware_status()
        except Exception as exc:  # noqa: BLE001
            return JSONResponse({"success": False, "step": "firmware_status_failed", "error": str(exc)}, status_code=400)
        for row in devices:
            supervisor.ota_installer.learn_offers(row.get("update"), str(row.get("duid") or ""))
        return JSONResponse({"success": True, "devices": devices})

    @app.get("/admin/api/firmware/catalog")
    async def admin_firmware_catalog(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        model = str(request.query_params.get("model") or "").strip()
        return JSONResponse({"success": True, "models": supervisor.ota_installer.catalog.models(model)})

    # Vacuum updates in Settings: list, delete, check, find older versions, download and install. Each one that changes something answers
    # with the whole list again, so the page can show the result at once. A refusal is a 409 with the reason in "error".
    @app.get("/admin/api/firmware/downloads")
    async def admin_firmware_downloads(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse(supervisor.firmware_library.payload())

    @app.delete("/admin/api/firmware/downloads/{update_id}")
    async def admin_firmware_delete(update_id: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        reason = supervisor.firmware_library.remove(update_id)
        return JSONResponse({"error": reason}, status_code=409) if reason else JSONResponse(supervisor.firmware_library.payload())

    @app.post("/admin/api/firmware/{duid}/check")
    async def admin_firmware_check(duid: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        found = await supervisor.firmware_library.offer(duid)
        return JSONResponse(found, status_code=409 if "error" in found else 200)

    @app.post("/admin/api/firmware/{duid}/older")
    async def admin_firmware_find_older(duid: str, request: Request) -> JSONResponse:
        """Starts looking for versions older than the one the vacuum runs. It takes minutes and installs nothing."""
        supervisor._require_admin(request)
        reason = await supervisor.firmware_library.find_older(duid)
        return JSONResponse({"error": reason}, status_code=409) if reason else JSONResponse(supervisor.firmware_library.payload())

    @app.delete("/admin/api/firmware/{duid}/older")
    async def admin_firmware_stop_older(duid: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        reason = supervisor.firmware_library.stop_search(duid)
        return JSONResponse({"error": reason}, status_code=409) if reason else JSONResponse(supervisor.firmware_library.payload())

    @app.post("/admin/api/firmware/{duid}/download")
    async def admin_firmware_download(duid: str, request: Request) -> JSONResponse:
        """Fetches an update from Roborock and keeps it on this server; installs nothing."""
        supervisor._require_admin(request)
        body = await _json_object(request)
        reason = await supervisor.firmware_library.download(duid, str(body.get("version") or "").strip())
        return JSONResponse({"error": reason}, status_code=409) if reason else JSONResponse(supervisor.firmware_library.payload())

    @app.post("/admin/api/firmware/{duid}/install")
    async def admin_firmware_install(duid: str, request: Request) -> JSONResponse:
        """Installs a version that is already on this server. An older one also needs "older" with that version, as the owner's yes."""
        supervisor._require_admin(request)
        body = await _json_object(request)
        started = await supervisor.ota_installer.start_downloaded(duid, str(body.get("id") or "").strip(), str(body.get("older") or "").strip())
        return JSONResponse(supervisor.firmware_library.payload()) if started["started"] else JSONResponse({"error": started["reason"]}, status_code=409)

    @app.get("/admin/api/firmware/{duid}/versions")
    async def admin_firmware_versions(duid: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        installer = supervisor.ota_installer
        return JSONResponse({
            "success": True, "duid": duid, "model": installer.model_of(duid),
            "running": firmware_versions.reported_version(supervisor.context.snapshot_store, duid),
            "lastInstall": installer.catalog.robot(duid), **installer.version_info(duid),
        })

    @app.post("/admin/api/firmware/{duid}/install-version")
    async def admin_firmware_install_version(duid: str, request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        version = str((body or {}).get("version") or "").strip() if isinstance(body, dict) else ""
        confirmed = isinstance(body, dict) and body.get("confirm_downgrade") is True
        started = await supervisor.ota_installer.start_version(duid, version, confirmed, version)
        return JSONResponse({"success": started["started"], **started}, status_code=200 if started["started"] else 409)

    @app.post("/admin/api/firmware/{duid}/learn-versions")
    async def admin_firmware_learn_versions(duid: str, request: Request) -> JSONResponse:
        """Adds listed versions to the catalog when the cloud itself gives a package address for them; installs nothing."""
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        versions = (body or {}).get("versions")
        if not isinstance(versions, list) or not 0 < len(versions) <= 100:
            return JSONResponse({"error": "versions must be a list of 1 to 100"}, status_code=400)
        installer = supervisor.ota_installer
        model = installer.model_of(duid)
        if not model:
            return JSONResponse({"success": False, "error": f"Unknown device {duid!r}"}, status_code=404)
        learned: list[str] = []
        for version in (str(v).strip() for v in versions):
            if firmware_versions.parse(version) is None:
                continue
            try:
                url = await package_address(supervisor.cloud_manager, duid, version)
            except Exception as exc:  # noqa: BLE001
                return JSONResponse({"success": False, "stoppedAt": version, "error": str(exc), "learned": learned}, status_code=502)
            if not url:
                await asyncio.sleep(0.2)
                continue
            known = installer.catalog.entry(model, version) or {}
            released, size = ("", None) if known.get("released") and known.get("size") else await package_headers(url)
            if installer.catalog.add(model, version, source=SOURCE_PROBE, url=url, md5=package_md5(url), size=size, released=released):
                learned.append(version)
            await asyncio.sleep(0.2)
        return JSONResponse({"success": True, "model": model, "checked": len(versions), "learned": learned})

    @app.post("/admin/api/firmware/{duid}/scan-versions")
    async def admin_firmware_scan_versions(duid: str, request: Request) -> JSONResponse:
        """Starts a background scan that asks the cloud for released versions below the current one; installs nothing."""
        supervisor._require_admin(request)
        try:
            body = await request.json()
        except json.JSONDecodeError:
            body = {}
        raw = body.get("max_empty_minors", 8) if isinstance(body, dict) else 8
        if isinstance(raw, bool) or not isinstance(raw, int) or not 1 <= raw <= 30:
            return JSONResponse({"success": False, "error": "max_empty_minors must be an integer from 1 to 30"}, status_code=400)
        status, payload = await supervisor.ota_installer.start_scan(duid, raw)
        return JSONResponse(payload, status_code=status)

    @app.get("/admin/api/firmware/scan")
    async def admin_firmware_scan_state(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        return JSONResponse({"success": True, "scan": supervisor.ota_installer.scan.state()})

    @app.post("/admin/api/firmware/scan/cancel")
    async def admin_firmware_scan_cancel(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        cancelled = supervisor.ota_installer.scan.cancel()
        return JSONResponse({"success": True, "cancelled": cancelled, "scan": supervisor.ota_installer.scan.state()})

    @app.post("/admin/api/cloud/refresh-plugins")
    async def admin_cloud_refresh_plugins(request: Request) -> JSONResponse:
        supervisor._require_admin(request)
        try:
            result = await supervisor.cloud_manager.refresh_plugin_catalogs()
        except Exception as exc:  # noqa: BLE001
            result = {"success": False, "step": "plugin_refresh_failed", "error": str(exc)}
        supervisor.runtime_state.record_cloud_request(result)
        return JSONResponse(result, status_code=200 if result.get("success") else 400)
