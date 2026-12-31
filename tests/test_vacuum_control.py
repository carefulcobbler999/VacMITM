"""The dashboard's start, send home, stop and find buttons, and the pictures of the vacuums."""

import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import write_release_config
from roborock_local_server import vacuum_control
from roborock_local_server.config import load_config, resolve_paths
from roborock_local_server.product_registry import BUILTIN_PRODUCT_REGISTRY
from roborock_local_server.server import ReleaseSupervisor
from test_ota_firmware import _client

ADMIN_UI = Path(vacuum_control.__file__).parent / "admin_ui"
LOGIN = {"password": "correct horse battery staple"}


class Vacuum:
    """A made-up vacuum. It writes down what it was asked, and refuses or ignores the commands in [refuse] and [ignore]."""

    def __init__(self):
        self.asked, self.status, self.refuse, self.ignore, self.closed = [], {"state": 8, "in_cleaning": 0}, set(), set(), 0
        self.network = {"ssid": "Home", "ip": "192.168.1.9", "mac": "a1:b2:c3:d4:e5:f6"}

    def client(self, context, device, logger):
        self.device = device
        return self

    async def connect(self):
        if "connect" in self.ignore:
            raise OSError("no hub")

    async def close(self):
        self.closed += 1

    async def send_command(self, method, params):
        self.asked.append(method.value)
        assert params == []
        if method.value in self.ignore:
            raise TimeoutError
        if method.value in self.refuse:
            raise RuntimeError("action locked")
        return {"get_status": [self.status], "get_network_info": self.network}.get(method.value, ["ok"])


@pytest.fixture
def server(tmp_path, monkeypatch):
    client, supervisor, _ = _client(tmp_path, blocked=True)
    record = {"duid": "robot", "local_key": "k", "model": "roborock.vacuum.a296", "connected": True, "pv": "1.0"}
    vacuum = Vacuum()
    monkeypatch.setattr(supervisor, "_vacuums_payload", lambda: {"vacuums": [record]})
    monkeypatch.setattr(vacuum_control, "_RoutineMqttClient", vacuum.client)
    monkeypatch.setattr(vacuum_control, "SETTLE_SECONDS", 0)
    monkeypatch.setattr(vacuum_control, "RETRY_SECONDS", 0)
    client.base_url = "https://testserver"
    assert client.post("/admin/api/login", json=LOGIN).status_code == 200
    client.supervisor, client.record, client.vacuum = supervisor, record, vacuum
    return client


def _press(server, action, duid="robot"):
    answer = server.post(f"/admin/api/vacuums/{duid}/{action}")
    return answer.status_code, answer.json()


@pytest.mark.parametrize(("action", "in_cleaning", "command"), [
    ("start", 0, "app_start"), ("start", 1, "app_start"), ("start", 2, "resume_zoned_clean"), ("start", 3, "resume_segment_clean"),
    ("start", 4, "app_resume_build_map"), ("home", 0, "app_charge"), ("home", 3, "app_charge"), ("stop", 0, "app_stop"), ("stop", 3, "app_stop"), ("find", 0, "find_me"),
])
def test_each_button_sends_its_command_and_asks_what_the_vacuum_does_now(server, action, in_cleaning, command) -> None:
    server.vacuum.status["in_cleaning"] = in_cleaning
    assert _press(server, action) == (200, {"ok": True})
    assert server.vacuum.asked == ["get_status", command, "get_status"]
    assert server.vacuum.device == {"duid": "robot", "localkey": "k"} and server.vacuum.closed == 1


@pytest.mark.parametrize(("change", "words"), [
    ({"connected": False}, "isn't connected"), ({"pv": "B01"}, "can't be controlled"), ({"onboarding": {"unsupported": True}}, "can't be controlled"),
])
def test_a_vacuum_that_cannot_be_asked_is_left_alone(server, change, words) -> None:
    server.record.update(change)
    code, body = _press(server, "start")
    assert code == 409 and words in body["error"] and not server.vacuum.asked


def test_unknown_vacuums_and_buttons_do_nothing(server) -> None:
    assert _press(server, "start", "other")[0] == 409 and _press(server, "reset")[0] == 409
    assert not server.vacuum.asked


def test_nothing_is_sent_during_an_update(server, monkeypatch) -> None:
    monkeypatch.setattr(server.supervisor.ota_installer, "install_state", lambda duid: {"running": True})
    assert "installing an update" in _press(server, "start")[1]["error"] and not server.vacuum.asked
    monkeypatch.undo()


def test_a_vacuum_that_says_it_is_updating_gets_no_command(server) -> None:
    server.vacuum.status["state"] = 14
    assert "installing an update" in _press(server, "start")[1]["error"] and server.vacuum.asked == ["get_status"]


def test_what_went_wrong_is_said_in_words(server) -> None:
    server.vacuum.ignore = {"get_status"}
    assert "didn't answer" in _press(server, "home")[1]["error"]
    server.vacuum.ignore, server.vacuum.refuse = set(), {"app_charge"}
    assert "can't do that right now" in _press(server, "home")[1]["error"]
    server.vacuum.ignore = {"connect"}
    assert "couldn't reach" in _press(server, "home")[1]["error"]
    assert server.vacuum.closed == 3  # it hangs up every time
    server.vacuum.ignore, server.vacuum.refuse = set(), set()
    assert _press(server, "home")[0] == 200  # and the next press works


@pytest.mark.parametrize(("action", "command"), [("home", "app_charge"), ("start", "app_start"), ("stop", "app_stop"), ("find", "find_me")])
def test_a_vacuum_that_stopped_with_an_error_still_gets_every_command(server, action, command) -> None:
    server.vacuum.status.update(state=12, error_code=24)
    code, body = _press(server, action)
    assert command in server.vacuum.asked
    if action in ("home", "start"):  # it said yes, but it's still standing there with its error
        assert code == 409 and "stopped again" in body["error"]
    else:
        assert code == 200


def test_a_vacuum_that_gets_going_again_after_an_error_is_no_problem(server, monkeypatch) -> None:
    server.vacuum.status.update(state=12, error_code=24)
    answer = server.vacuum.send_command

    async def moves_on(method, params):
        result = await answer(method, params)
        if method.value == "app_charge":
            server.vacuum.status = {"state": 6, "error_code": 0}
        return result

    monkeypatch.setattr(server.vacuum, "send_command", moves_on)
    assert _press(server, "home") == (200, {"ok": True})


def test_the_vacuum_says_its_mac_address_once(server) -> None:
    def mac():
        return server.get("/admin/api/vacuums/robot/network").json()

    server.vacuum.ignore = {"get_network_info"}
    assert mac() == {"mac": ""}
    server.vacuum.ignore, server.vacuum.network = set(), {"mac": "<b>"}
    assert mac() == {"mac": ""}
    server.vacuum.network = {"mac": "a1:b2:c3:d4:e5:f6"}
    assert mac() == {"mac": "A1:B2:C3:D4:E5:F6"} == mac()
    assert server.vacuum.asked == ["get_network_info"] * 3 and server.vacuum.closed == 3  # it isn't asked again
    assert server.get("/admin/api/vacuums/other/network").json() == {"mac": ""}


def test_the_buttons_and_the_pictures_need_a_sign_in(tmp_path) -> None:
    client, _, _ = _client(tmp_path)
    assert client.post("/admin/api/vacuums/robot/start").status_code == 401
    assert client.get("/admin/api/vacuums/robot/network").status_code == 401
    assert client.get("/admin/pictures/edge-dock.webp").status_code == 401


def test_the_status_has_the_name_on_the_box(server) -> None:
    def name():
        return server.get("/admin/api/status").json()["health"]["all_vacuums"][0]["model_name"]

    assert name() == "Roborock Qrevo Edge 3 Pro"
    server.record["model"] = "roborock.vacuum.a9999"
    assert name() == ""


def test_every_model_has_a_picture_and_every_picture_is_there(server) -> None:
    """The tables are in scene.js. A name that's missing there or here would leave an empty space."""
    page = (ADMIN_UI / "scene.js").read_text(encoding="utf-8")
    looks = dict(re.findall(r'^\s+"?([a-z0-9-]+)"?: \{bot: "([a-z0-9-]+)"', page, re.M))
    models = {code: look for look, codes in re.findall(r'^\s+"?([a-z0-9-]+)"?: "((?:(?:a\d+|s\w+) ?)+)",', page, re.M) for code in codes.split()}
    assert len(looks) == 11 and set(models.values()) <= set(looks)
    known = {model.rsplit(".", 1)[1] for model in BUILTIN_PRODUCT_REGISTRY}
    assert known <= set(models), f"no picture for {sorted(known - set(models))}"

    wanted = {f"{look}-{part}.webp" for look in looks for part in ("dock", "front", "in")} | {f"r-{bot}.webp" for bot in looks.values()}
    wanted |= {"rug.webp", "rug-lines.webp", "pin.webp"}  # for the page of the map: the carpet settings and Pin n Go
    assert wanted == {path.name for path in (ADMIN_UI / "pictures").iterdir()}
    for name in sorted(wanted):
        picture = server.get(f"/admin/pictures/{name}")
        assert picture.status_code == 200 and picture.headers["content-type"] == "image/webp" and picture.content[8:12] == b"WEBP"
    for name in ("nothing.webp", "..%2Fdashboard.html", "%2e%2e%2flogin.html"):
        assert server.get(f"/admin/pictures/{name}").status_code == 404


def test_how_a_vacuum_looks_is_kept_for_each_vacuum(server) -> None:
    saved = server.post("/admin/api/progress", json={"pictures": {"robot": "edge-black"}})
    assert saved.json()["pictures"] == {"robot": "edge-black"} == server.get("/admin/api/progress").json()["pictures"]
    assert server.post("/admin/api/progress", json={"pictures": {"robot": None}}).json()["pictures"] == {}
    for bad in ({"a/b": "x"}, {"": "x"}, {"x" * 65: "x"}, {"robot": "x" * 41}):
        assert server.post("/admin/api/progress", json={"pictures": bad}).status_code == 400


def test_core_only_mode_has_neither(tmp_path) -> None:
    config_file = write_release_config(tmp_path)
    config = load_config(config_file)
    client = TestClient(ReleaseSupervisor(config=config, paths=resolve_paths(config_file, config), enable_standalone_admin=False).app)
    assert not client.get("/admin/pictures/edge-dock.webp").content[8:12] == b"WEBP"
    assert client.post("/admin/api/vacuums/robot/start").json() != {"ok": True}
