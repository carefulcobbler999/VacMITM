"""Map & cleaning: the page where people see the map and control the vacuum.

That page is LocalRock Web by Sidon Kodraliu (MIT license). It runs in a container of its own, which has no open port, and
is only reached through here. So this file does three things:

* It lets only people through who are signed in to the dashboard.
* It signs LocalRock Web in to this server, so nobody has to type an address, an email or a PIN a second time.
* It passes on only what the page needs. Adding vacuums, vacuum updates, sign-in and server settings stay in the dashboard,
  so requests for those are refused here, whatever the page asks for.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import logging
import os
from pathlib import Path
import re
import secrets
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

import aiohttp
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

if TYPE_CHECKING:
    from .server import ReleaseSupervisor

_LOGGER = logging.getLogger(__name__)

LOGIN_EMAIL = "map@vacmitm.internal"  # never a real address: it marks the sign-in of our own page
SESSION_SOURCE = "map_page"  # how that sign-in is stored, so Phones and apps doesn't list it as somebody's phone

# What the page may ask for: [method, address]. Anything else is refused.
_VACUUM = r"[\w-][\w.:-]*"
_ALLOWED = [
    ("GET", re.compile(r"api/(auth|state)")),
    ("GET", re.compile(rf"api/vacuums/{_VACUUM}", re.ASCII)),
    ("POST", re.compile(r"api/(devices/refresh|mqtt/retry|notify)")),
    ("POST", re.compile(rf"api/vacuums/{_VACUUM}/call", re.ASCII)),
]
# Its own files. Plain names only, so no spelling of an address under api/ gets through as a file.
_FILE = re.compile(r"(?!api(?:/|$))(?:[\w-][\w.-]*(?:/[\w-][\w.-]*)*)?", re.ASCII | re.IGNORECASE)
_REFUSED_CALLS = {"checkFirmware", "startFirmwareUpdate"}  # vacuum updates are in the dashboard's Settings, behind the block
_PASS_ON = ("content-type", "cache-control", "etag", "last-modified")
_LARGEST_REQUEST = 2 * 1024 * 1024
# Shown in the frame while the other container is stopped or still starting. It tries again by itself.
_NOT_RUNNING = """<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Map &amp; cleaning</title>
<style>@font-face{font-family:Geist;src:url(/admin/fonts/Geist.woff2);font-weight:100 900}:root{color-scheme:light dark}body{margin:0;padding:36px clamp(18px,3.4vw,72px);background:light-dark(#fff,#101113);color:light-dark(#17181a,#f0f0f1);font:15px/1.5 Geist,"Segoe UI",sans-serif}h1{margin:0 0 10px;font-size:30px;font-weight:600;letter-spacing:-.02em}p{max-width:60ch;margin:0 0 8px;color:light-dark(#595c63,#a5a7ad)}</style>
<h1>The map isn't running right now</h1><p>Your vacuum and the rest of VacMITM keep working. This page tries again every few seconds.</p>
<p>If it stays like this, HOW_TO_RESTART.</p></html>"""


class MapPage:
    def __init__(self, supervisor: ReleaseSupervisor) -> None:
        self._supervisor = supervisor
        # Set in compose.yaml and in the Home Assistant app. Without it, the dashboard leaves the page out.
        self._url = os.environ.get("VACMITM_MAP_URL", "").strip().rstrip("/")
        self.available = bool(self._url)
        # How LocalRock Web reaches this server. Both are in one private Docker network, so these names work without any DNS setup.
        self._server_name = os.environ.get("VACMITM_SERVER_NAME", "roborock-local-server")
        self._key_file: Path = supervisor.paths.data_dir / "map" / "key"
        self._cookie = ""
        self._http: aiohttp.ClientSession | None = None
        self._signing_in = asyncio.Lock()

    # ---- The key both containers share ----

    def key(self) -> str:
        """A long random key in a folder that only the two containers see. Made on the first start."""
        try:
            if key := self._key_file.read_text(encoding="ascii").strip():
                return key
        except FileNotFoundError:
            pass
        self._key_file.parent.mkdir(parents=True, exist_ok=True)
        key = secrets.token_hex(32)
        with open(os.open(self._key_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="ascii") as file:
            file.write(key)
        return key

    def is_own_login(self, account: str, code: str) -> bool:
        return self.available and account.strip().casefold() == LOGIN_EMAIL and hmac.compare_digest(code.strip().encode(), self.key().encode())

    def own_addresses(self, user_data: dict[str, Any]) -> dict[str, Any]:
        """The sign-in answer for our own page, with addresses inside the private network."""
        rriot = dict(user_data.get("rriot") or {})
        mqtt = f"{'ssl' if self._encrypted() else 'tcp'}://{self._server_name}:{self._supervisor.config.network.mqtt_tls_port}"
        rriot["r"] = {**(rriot.get("r") or {}), "a": self._server_address(), "l": self._server_address(), "m": mqtt}
        return {**user_data, "rriot": rriot}

    def _encrypted(self) -> bool:
        return self._supervisor.config.network.listener_mode == "local_tls"  # else a proxy in front of this server does that

    def _server_address(self) -> str:
        return f"{'https' if self._encrypted() else 'http'}://{self._server_name}:{self._supervisor.config.network.https_port}"

    # ---- Talking to LocalRock Web ----

    async def _send(self, method: str, path: str, *, query: str = "", body: bytes | None = None, headers: dict[str, str] | None = None) -> tuple[int, dict[str, str], bytes]:
        if self._http is None:
            self._http = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=90, connect=5), auto_decompress=False)
        url = f"{self._url}/{path}" + (f"?{query}" if query else "")
        send = {**(headers or {}), "Cookie": self._cookie}
        async with self._http.request(method, url, data=body, headers=send, allow_redirects=False) as answer:
            return answer.status, {k.lower(): v for k, v in answer.headers.items()}, await answer.read()

    async def _post(self, path: str, body: dict[str, Any]) -> None:
        status, headers, raw = await self._send("POST", path, body=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        if status != 200:
            raise RuntimeError(f"{path} answered {status}: {raw[:200]!r}")
        if cookie := headers.get("set-cookie"):
            self._cookie = cookie.split(";", 1)[0]

    async def sign_in(self) -> None:
        """Opens LocalRock Web with the shared key, and signs it in to this server if it isn't yet."""
        async with self._signing_in:
            status, _, raw = await self._send("GET", "api/state")
            if status == 401:
                await self._post("api/auth/login", {"password": self.key()})
                status, _, raw = await self._send("GET", "api/state")
            if status != 200:
                raise RuntimeError(f"api/state answered {status}")
            state = json.loads(raw)["result"]["app"]
            address = self._server_address()
            if state.get("serverBaseUrl") != address:
                # The two containers talk inside one computer, where the certificate's public name doesn't fit.
                await self._post("api/server", {"url": address, "allowSelfSigned": True})
            if not state.get("signedIn") or state.get("serverBaseUrl") != address or state.get("sessionProblem"):
                await self._post("api/login", {"email": LOGIN_EMAIL, "code": self.key()})

    # ---- What the browser asks for ----

    @staticmethod
    def same_site(headers: Any) -> bool:
        """Another website open in the same browser must not be able to drive the vacuum."""
        origin = headers.get("origin")
        return not origin or urlsplit(origin).netloc.casefold() == (headers.get("host") or "").casefold()

    async def page(self, request: Request, path: str) -> Response:
        if not self._supervisor._authenticated(request):
            return JSONResponse({"error": "Sign in first"}, status_code=401) if path.startswith("api/") else RedirectResponse("/admin")
        body = b""
        if path.startswith("api/"):
            if not any(request.method == method and rule.fullmatch(path) for method, rule in _ALLOWED):
                return JSONResponse({"ok": False, "error": "That's in the dashboard, not here."}, status_code=403)
            if request.method == "POST":
                if not self.same_site(request.headers):
                    return JSONResponse({"ok": False, "error": "Refused: that came from another website."}, status_code=403)
                body = await request.body()
                if len(body) > _LARGEST_REQUEST:
                    return JSONResponse({"ok": False, "error": "Too large"}, status_code=413)
                if path.endswith("/call"):
                    try:
                        name = json.loads(body).get("name")
                    except (ValueError, AttributeError):
                        name = None
                    if not isinstance(name, str) or name in _REFUSED_CALLS:
                        return JSONResponse({"ok": False, "error": "Firmware updates are in Settings."}, status_code=403)
        elif request.method != "GET" or not _FILE.fullmatch(path):
            return JSONResponse({"error": "Not Found"}, status_code=404)
        headers = {"Content-Type": "application/json"} if body else {}
        if tag := request.headers.get("if-none-match"):
            headers["If-None-Match"] = tag
        try:
            if path == "api/state" or path == "":
                await self.sign_in()
            status, answer, raw = await self._send(request.method, path, query=request.url.query, body=body or None, headers=headers)
            if status == 401:  # LocalRock Web was restarted and forgot us
                await self.sign_in()
                status, answer, raw = await self._send(request.method, path, query=request.url.query, body=body or None, headers=headers)
        except (aiohttp.ClientError, asyncio.TimeoutError, RuntimeError, OSError) as error:
            _LOGGER.warning("Map & cleaning isn't answering: %s", error)
            if path == "":
                how = "restart VacMITM in Home Assistant" if os.environ.get("VACMITM_HOME_ASSISTANT") == "1" else "open Docker Desktop on the server's computer and restart vacmitm-map"
                return HTMLResponse(_NOT_RUNNING.replace("HOW_TO_RESTART", how), status_code=503, headers={"X-Frame-Options": "SAMEORIGIN"})
            return JSONResponse({"ok": False, "error": "Map & cleaning isn't running right now."}, status_code=503)
        send = {key: answer[key] for key in _PASS_ON if key in answer}
        # Only the dashboard may show this page inside itself.
        send.update({"X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": "frame-ancestors 'self'", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin"})
        return Response(raw, status_code=status, headers=send)

    async def live(self, browser: WebSocket) -> None:
        """The live connection behind the map: passes messages both ways until one side closes."""
        if not self._supervisor._authenticated(browser) or not self.same_site(browser.headers):
            await browser.close(code=1008)
            return
        try:
            await self.sign_in()
            assert self._http is not None
            upstream = await self._http.ws_connect(f"{self._url}/ws", headers={"Cookie": self._cookie}, heartbeat=30, max_msg_size=0)
        except (aiohttp.ClientError, asyncio.TimeoutError, RuntimeError, OSError) as error:
            _LOGGER.warning("Map & cleaning isn't answering: %s", error)
            await browser.close(code=1013)
            return
        await browser.accept()

        async def up() -> None:
            while True:
                message = await browser.receive()
                if message["type"] == "websocket.disconnect":
                    return
                if (text := message.get("text")) is not None:
                    await upstream.send_str(text)

        async def down() -> None:
            async for message in upstream:
                if message.type == aiohttp.WSMsgType.TEXT:
                    await browser.send_text(message.data)

        tasks = [asyncio.create_task(up()), asyncio.create_task(down())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await upstream.close()
            try:
                await browser.close()
            except (RuntimeError, WebSocketDisconnect):
                pass  # the browser closed it already


def register_map_page(app: FastAPI, supervisor: ReleaseSupervisor) -> MapPage:
    page = MapPage(supervisor)
    if not page.available:
        return page
    page.key()  # the other container waits for it before it starts

    @app.websocket("/admin/map/ws")
    async def map_live(browser: WebSocket) -> None:
        await page.live(browser)

    @app.get("/admin/map")
    async def map_address() -> Response:
        return RedirectResponse("/admin/map/")

    @app.api_route("/admin/map/{path:path}", methods=["GET", "POST"])
    async def map_page(request: Request, path: str) -> Response:
        return await page.page(request, path)

    return page
