"""The dashboard's Map & cleaning page: who gets in, what it may ask for, and how it signs itself in."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from conftest import write_release_config
from roborock_local_server.config import load_config, resolve_paths
from roborock_local_server.map_page import LOGIN_EMAIL
from roborock_local_server.server import ReleaseSupervisor

ROOT = Path(__file__).resolve().parents[1]
LOGIN = {"password": "correct horse battery staple"}
CODE_LOGIN = "/api/v5/auth/email/login/code"


class LocalRockWeb:
    """Stands in for the other container. It opens for the shared key only, like the real one."""

    def __init__(self, page):
        self.page, self.asked, self.open, self.app, self.down = page, [], False, {"serverBaseUrl": None, "signedIn": False}, False

    async def send(self, method, path, *, query="", body=None, headers=None):
        if self.down:
            raise OSError("not running")
        sent = json.loads(body) if body else {}
        self.asked.append((method, path, sent))
        if path == "api/auth/login":
            self.open = sent == {"password": self.page.key()}
            return (200, {"set-cookie": "lrw_session=abc; HttpOnly"}, b"{}") if self.open else (401, {}, b"{}")
        if path.startswith("api/") and not self.open:
            return 401, {}, b"{}"
        if path == "api/server":
            self.app["serverBaseUrl"] = sent["url"]
        elif path == "api/login":
            self.app["signedIn"] = True
        elif path == "api/state":
            return 200, {"content-type": "application/json"}, json.dumps({"ok": True, "result": {"app": self.app}}).encode()
        return 200, {"content-type": "text/html", "x-frame-options": "DENY", "set-cookie": "lrw_session=abc"}, b"answer"


def _supervisor(tmp_path, **config):
    config_file = write_release_config(tmp_path, **config)
    loaded = load_config(config_file)
    return ReleaseSupervisor(config=loaded, paths=resolve_paths(config_file, loaded))


@pytest.fixture
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("VACMITM_MAP_URL", "http://vacmitm-map:8080")
    supervisor = _supervisor(tmp_path)
    client = TestClient(supervisor.app, base_url="https://testserver", follow_redirects=False)
    client.supervisor, client.other = supervisor, LocalRockWeb(supervisor.map_page)
    monkeypatch.setattr(supervisor.map_page, "_send", client.other.send)
    return client


def test_nobody_gets_in_without_signing_in(server) -> None:
    assert server.get("/admin/map/").headers["location"] == "/admin"
    assert server.get("/admin/map/api/state").status_code == 401
    assert server.post("/admin/map/api/vacuums/robot/call", json={"name": "clean"}).status_code == 401
    assert server.get("/admin/scene.js").status_code == 401
    with pytest.raises(WebSocketDisconnect):
        with server.websocket_connect("/admin/map/ws"):
            pass
    assert server.other.asked == []


def test_it_signs_itself_in_once(server) -> None:
    server.post("/admin/api/login", json=LOGIN)
    page = server.get("/admin/map/")
    key = server.supervisor.map_page.key()
    assert page.status_code == 200 and page.content == b"answer"
    assert [asked[1:] for asked in server.other.asked] == [
        ("api/state", {}), ("api/auth/login", {"password": key}), ("api/state", {}),
        ("api/server", {"url": "https://roborock-local-server:443", "allowSelfSigned": True}), ("api/login", {"email": LOGIN_EMAIL, "code": key}), ("", {}),
    ]
    # Only the dashboard may show it inside itself, and the key to the other container stays here.
    assert page.headers["x-frame-options"] == "SAMEORIGIN" and "set-cookie" not in page.headers
    server.other.asked.clear()
    for file in ("favicon.svg", "assets/index-CiShNCG0.css", "furniture/furniture_wide_bed.png"):
        assert server.get(f"/admin/map/{file}").content == b"answer"
    assert server.get("/admin/map/api/state").status_code == 200
    assert "api/login" not in [asked[1] for asked in server.other.asked]


def test_what_the_dashboard_already_has_is_refused_there(server) -> None:
    server.post("/admin/api/login", json=LOGIN)
    server.get("/admin/map/")
    server.other.asked.clear()
    for path in ("server", "login", "logout", "auth/login", "auth/logout", "onboarding/devices", "onboarding/send", "vacuums/robot/other", "..%2Fserver"):
        assert server.post(f"/admin/map/api/{path}", json={}).status_code == 403, path
    assert server.get("/admin/map/api/onboarding").status_code == 403
    for name in ("checkFirmware", "startFirmwareUpdate", None, 3, ["startFirmwareUpdate"]):
        assert server.post("/admin/map/api/vacuums/robot/call", json={"name": name}).status_code == 403, name
    assert server.post("/admin/map/api/vacuums/robot/call", content=b"[]").status_code == 403
    assert server.post("/admin/map/index.html").status_code == 404
    # Other spellings of a refused address don't count as one of the page's files.
    for path in ("x/..%2Fapi/onboarding", "%2Fapi/onboarding", "API/onboarding", "%2561pi/onboarding", "x%2F%2E%2E%2Fapi/onboarding", "api", ".env", "a%3Fb", "a%23b"):
        assert server.get(f"/admin/map/{path}").status_code in (403, 404), path
    for path in ("vacuums/robot%3Fx/call", "vacuums/%2E%2E/call", "vacuums/robot%23/call"):
        assert server.post(f"/admin/map/api/{path}", json={"name": "clean"}).status_code == 403, path
    assert server.other.asked == []


def test_commands_come_from_this_page_only(server) -> None:
    server.post("/admin/api/login", json=LOGIN)
    server.get("/admin/map/")
    address, start = "/admin/map/api/vacuums/robot/call", {"name": "clean"}
    assert server.post(address, json=start, headers={"origin": "https://elsewhere.example"}).status_code == 403
    assert server.post(address, json=start, headers={"origin": "null"}).status_code == 403
    assert server.post(address, json=start, headers={"origin": "https://testserver"}).status_code == 200
    assert server.other.asked[-1] == ("POST", "api/vacuums/robot/call", start)
    with pytest.raises(WebSocketDisconnect):
        with server.websocket_connect("/admin/map/ws", headers={"origin": "https://elsewhere.example"}):
            pass


def test_the_other_container_being_away_is_said_in_words(server) -> None:
    server.post("/admin/api/login", json=LOGIN)
    server.other.down = True
    page = server.get("/admin/map/")
    assert page.status_code == 503 and "The map isn't running right now" in page.text
    assert server.get("/admin/map/api/state").json()["error"] == "Map & cleaning isn't running right now."
    server.other.down = False
    assert server.get("/admin/map/").status_code == 200


@pytest.mark.parametrize("mode, web, mqtt", [("local_tls", "https", "ssl"), ("external_tls", "http", "tcp")])
def test_its_sign_in_gets_inside_addresses_and_is_not_a_phone(tmp_path, monkeypatch, mode, web, mqtt) -> None:
    monkeypatch.setenv("VACMITM_MAP_URL", "http://vacmitm-map:8080")
    supervisor = _supervisor(tmp_path, listener_mode=mode, new_connections_enabled=False)  # "no new phones" is for phones
    client, key = TestClient(supervisor.app, base_url="https://testserver"), supervisor.map_page.key()
    for _ in range(3):
        answer = client.post(CODE_LOGIN, json={"email": LOGIN_EMAIL, "code": key})
        assert answer.status_code == 200
    addresses = answer.json()["data"]["rriot"]["r"]
    assert (addresses["a"], addresses["m"]) == (f"{web}://roborock-local-server:443", f"{mqtt}://roborock-local-server:8883")
    assert len(supervisor.protocol_auth.persisted_sessions()) == 1  # the older ones are gone
    client.post("/admin/api/login", json=LOGIN)
    auth = client.get("/admin/api/auth").json()
    assert auth["protocol_sessions"] == [] and auth["protocol_session_count"] == 0

    assert client.post(CODE_LOGIN, json={"email": LOGIN_EMAIL, "code": "123456"}).status_code != 200
    assert client.post(CODE_LOGIN, json={"email": "user@example.com", "code": key}).status_code != 200
    log = supervisor.context.http_jsonl.read_text(encoding="utf-8")
    assert key not in log


def test_the_key_is_made_once_and_again_when_it_is_deleted(server) -> None:
    page, file = server.supervisor.map_page, server.supervisor.paths.data_dir / "map" / "key"
    first = page.key()
    assert len(first) == 64 and first == page.key() == file.read_text(encoding="ascii")
    file.unlink()
    assert page.key() != first


def test_an_install_without_that_container_leaves_the_page_out(tmp_path, monkeypatch) -> None:
    monkeypatch.delenv("VACMITM_MAP_URL", raising=False)
    supervisor = _supervisor(tmp_path)
    client = TestClient(supervisor.app, base_url="https://testserver")
    client.post("/admin/api/login", json=LOGIN)
    info = client.get("/admin/api/server-info").json()
    assert info["map"] is False and info["models"]["a296"] == "Roborock Qrevo Edge 3 Pro"
    assert not (supervisor.paths.data_dir / "map").exists()
    assert "LocalRock" not in client.get("/admin/map/").text
    code = client.post(CODE_LOGIN, json={"email": LOGIN_EMAIL, "code": ""})
    assert code.status_code != 200


def test_its_license_and_source_are_named() -> None:
    folder = ROOT / "map_page"
    assert "Sidon Kodraliu" in (folder / "localrock-web/LICENSE").read_text(encoding="utf-8")
    assert "01d35be703a07e39ae4203640feeadedd90dfbc3" in (folder / "README.md").read_text(encoding="utf-8")
    assert "ports:" not in (ROOT / "compose.yaml").read_text(encoding="utf-8").split("vacmitm-map:\n", 1)[1]
