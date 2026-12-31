import asyncio
import json
import logging
import socket

import pytest
from roborock.protocol import create_mqtt_decoder, create_mqtt_encoder
from roborock.roborock_message import RoborockMessage, RoborockMessageProtocol

import roborock_local_server.ota_install as ota_install
from conftest import write_release_config
from roborock_local_server.config import load_config
from test_mqtt_tls_proxy import MqttTlsProxy, _build_connect_packet, _FakeBackendSocket, _FakeSourceSocket, _seed_cloud_snapshot
from test_ota_firmware import CHECK, CHECK_BY_PATH, STATUS, UPGRADE, _client, _hawk_headers, _record_reads, _signed
from test_ota_upgrade_button import _supervisor

KEY = "test-local-key16"
TOPIC = b"rr/m/i/user/mqttuser/duid-1"
STATUS_BY_PATH = "/ota/firmware/duid-1/upgrade/status"


def _admin(client) -> None:
    assert client.post("/admin/api/login", json={"password": "correct horse battery staple"}).status_code == 200


def test_the_switch_is_on_by_default_and_is_kept_in_the_config(tmp_path) -> None:
    client, supervisor, _ = _client(tmp_path, blocked=True)
    config_file = supervisor.paths.config_file
    assert client.post("/admin/api/auth", json={"updates_blocked": False}).status_code == 401
    _admin(client)
    before = config_file.read_text(encoding="utf-8")

    assert client.get("/admin/api/auth").json()["updates_blocked"] is True
    assert client.post("/admin/api/auth", json={"updates_blocked": False}).json()["updates_blocked"] is False
    assert load_config(config_file).ota.enable_install is True
    assert client.post("/admin/api/auth", json={"updates_blocked": True}).json()["updates_blocked"] is True
    after = config_file.read_text(encoding="utf-8")

    assert load_config(config_file).ota.enable_install is False and after.count("enable_install") == 1
    assert after.replace("[ota]\nenable_install = false\n", "").strip() == before.strip()
    assert client.post("/admin/api/auth", json={"updates_blocked": "yes"}).status_code == 400


def test_the_switch_says_so_when_the_environment_decides(tmp_path, monkeypatch) -> None:
    client, _, _ = _client(tmp_path, blocked=True)
    _admin(client)
    monkeypatch.setenv("ROBOROCK_SERVER_OTA_ENABLE_INSTALL", "true")
    answer = client.post("/admin/api/auth", json={"updates_blocked": True})
    assert answer.status_code == 409 and "ROBOROCK_SERVER_OTA_ENABLE_INSTALL" in answer.json()["error"]
    assert client.get("/admin/api/auth").json()["updates_blocked"] is False


def test_apps_are_told_there_is_no_update_without_asking_roborock(tmp_path, monkeypatch) -> None:
    client, supervisor, snapshot = _client(tmp_path, blocked=True)
    calls = _record_reads(supervisor, monkeypatch)
    monkeypatch.setattr(ota_install.firmware_versions, "reported_version", lambda store, duid: "02.43.62" if duid == "duid-1" else "")
    none = {"updatable": False, "currentVersion": "02.43.62", "version": "02.43.62", "desc": ""}

    rows = client.get(CHECK, params={"duids": "duid-1"}, headers=_signed(snapshot, CHECK, duids="duid-1")).json()
    one = client.get(CHECK_BY_PATH, headers=_signed(snapshot, CHECK_BY_PATH)).json()
    status = client.get(STATUS, params={"duids": "duid-1"}, headers=_signed(snapshot, STATUS, duids="duid-1")).json()
    status_by_path = client.get(STATUS_BY_PATH, headers=_signed(snapshot, STATUS_BY_PATH)).json()

    assert rows["success"] is True and rows["result"] == [{"duid": "duid-1", "firmwareUpdateResponse": none}]
    assert {key: one["result"][key] for key in none} == none and one["result"]["downgradeAllowed"] is False
    assert status["result"][0]["duid"] == "duid-1" and status["result"][0]["status"] == "IDLE"
    assert status_by_path["result"]["status"] == "IDLE"
    assert client.get(CHECK, params={"duids": "duid-1"}).status_code == 401
    assert calls == []


def test_the_update_button_says_updates_are_blocked(tmp_path) -> None:
    client, _, snapshot = _client(tmp_path, blocked=True)
    body = client.post(UPGRADE, json={}, headers=_hawk_headers(snapshot, UPGRADE, json_values={})).json()
    assert body["success"] is False and "blocked" in body["data"]["error"]


def test_blocking_stops_an_install_that_is_still_fetching_its_package(tmp_path, monkeypatch) -> None:
    supervisor = _supervisor(tmp_path, monkeypatch, enable=True)
    installer = supervisor.ota_installer
    installs = []

    async def slow_resolve(*args, **kwargs):
        supervisor.set_updates_blocked(True)
        return {"url": "https://files.roborock.com/x.pkg", "md5": "0" * 32, "data": b"x"}

    async def install(*args, **kwargs):
        installs.append(args)

    monkeypatch.setattr(ota_install, "resolve_package", slow_resolve)
    monkeypatch.setattr(installer, "_install", install)

    async def run():
        assert (await installer.start("robot"))["started"] is True
        await installer._running["robot"]

    asyncio.run(run())
    assert installs == [] and "blocked" in installer.results["robot"]["reason"]


# ---- Commands an app sends to the vacuum through this server ----

def _command(method: str, params=None) -> bytes:
    inner = json.dumps({"id": 7, "method": method, "params": params or []})
    payload = json.dumps({"dps": {"101": inner}, "t": 1}).encode()
    return create_mqtt_encoder(KEY)(RoborockMessage(protocol=RoborockMessageProtocol.RPC_REQUEST, payload=payload))


def _length(value: int) -> bytes:
    out = bytearray()
    while True:
        value, digit = divmod(value, 128)
        out.append(digit | (0x80 if value else 0))
        if not value:
            return bytes(out)


def _publish(payload: bytes, qos: int = 0, level: int = 4, topic: bytes = TOPIC, retain: bool = False) -> bytes:
    body = len(topic).to_bytes(2, "big") + topic + (b"\x12\x34" if qos else b"") + (b"\x00" if level == 5 else b"") + payload
    return bytes([0x30 | qos << 1 | retain]) + _length(len(body)) + body


def _proxy(tmp_path, blocked):
    snapshot = tmp_path / "cloud_snapshot.json"
    _seed_cloud_snapshot(snapshot)
    proxy = MqttTlsProxy(
        cert_file=None, key_file=None, listen_host="127.0.0.1", listen_port=8883, backend_host="127.0.0.1", backend_port=1883,
        localkey=KEY, logger=logging.getLogger("test.updates_blocked"), decoded_jsonl=tmp_path / "decoded.jsonl",
        cloud_snapshot_path=snapshot, updates_blocked=blocked,
    )
    proxy._running = True
    return proxy


def _pass_on(proxy, monkeypatch, *chunks: bytes) -> bytes:
    """What the broker gets when a signed-in app sends these chunks after its CONNECT."""
    connect = _build_connect_packet(client_id="app", username="52359d04", password="cb5af78c8d901feb")
    backend = _FakeBackendSocket()
    with monkeypatch.context() as patch:
        patch.setattr(socket, "socket", lambda *args, **kwargs: backend)
        proxy._handle_client(_FakeSourceSocket(connect + chunks[0], *chunks[1:]), ("127.0.0.1", 4321))
    sent = b"".join(backend.sent)
    assert sent.startswith(connect)
    return sent[len(connect):]


UPDATE = {"mode": "normal", "install": "1", "app_url": "https://example.com/x.pkg", "file_md5": "0" * 32, "proc": "dnld install"}


@pytest.mark.parametrize("qos", [0, 1, 2])
@pytest.mark.parametrize("level", [4, 5])
def test_an_update_command_never_reaches_the_vacuum(tmp_path, qos, level) -> None:
    proxy = _proxy(tmp_path, lambda: True)
    proxy._set_conn_protocol_level("1", level)
    packet = _publish(_command("miIO.ota", UPDATE), qos, level, retain=True)
    passed = proxy._without_update_command("1", packet)

    topic, payload = proxy._extract_publish(passed, level)
    assert topic == "rr/blocked/update" and payload == b""
    assert passed[0] == 0x30 | qos << 1  # the same receipt is due, and nothing is retained
    assert len(proxy._extract_packets(bytearray(passed))) == 1
    if qos:
        assert b"\x12\x34" in passed


def test_everything_else_reaches_the_vacuum_unchanged(tmp_path, monkeypatch) -> None:
    proxy = _proxy(tmp_path, lambda: True)
    clean = [
        _publish(_command("app_start")), _publish(_command("get_status"), 1), _publish(_command("miIO.get_ota_state")),
        _publish(_command("app_segment_clean", [{"note": "miIO.ota"}])), _publish(b"not a vacuum message"), _publish(b""),
        b"\xc0\x00", _publish(_command("set_custom_mode", ["x" * 9000])),
    ]
    stream = b"".join(clean)
    assert _pass_on(proxy, monkeypatch, stream) == stream
    assert _pass_on(proxy, monkeypatch, *(stream[i : i + 7] for i in range(0, len(stream), 7))) == stream


def test_only_the_update_command_is_held_back_from_a_running_connection(tmp_path, monkeypatch) -> None:
    proxy = _proxy(tmp_path, lambda: True)
    start, update, stop = _publish(_command("app_start")), _publish(_command("miIO.ota", UPDATE)), _publish(_command("app_stop"))
    stream = start + update + stop
    for size in (1, 50, 4096):
        got = _pass_on(proxy, monkeypatch, *(stream[i : i + size] for i in range(0, len(stream), size)))
        assert got.startswith(start) and got.endswith(stop) and b"rr/blocked/update" in got
        assert update not in got and len(got) == len(start) + len(stop) + 21


def test_the_switch_works_on_a_connection_that_is_already_open(tmp_path) -> None:
    blocked = [False]
    proxy = _proxy(tmp_path, lambda: blocked[0])
    packet = _publish(_command("miIO.ota", UPDATE))
    assert proxy._without_update_command("1", packet) == packet
    blocked[0] = True
    assert proxy._without_update_command("1", packet) != packet


def test_a_vacuums_own_connection_is_passed_on_as_it_comes(tmp_path, monkeypatch) -> None:
    proxy = _proxy(tmp_path, lambda: True)
    proxy._bind_authenticated_device_topic = lambda conn_id, *_: proxy._set_conn_device_topic(conn_id, "rr/d/i/1/robot")
    unfinished = _publish(_command("miIO.ota", UPDATE))[:-5]
    assert _pass_on(proxy, monkeypatch, b"", unfinished) == unfinished


def test_bytes_that_are_not_mqtt_end_the_connection(tmp_path, monkeypatch) -> None:
    proxy = _proxy(tmp_path, lambda: True)
    assert _pass_on(proxy, monkeypatch, b"", b"\x30\xff\xff\xff\xff\xff", b"more") == b""


def test_the_command_is_what_the_server_itself_sends_to_install() -> None:
    message = create_mqtt_decoder(KEY)(_command("miIO.ota", UPDATE))[0]
    assert MqttTlsProxy._is_update_command(message.payload)
    assert not MqttTlsProxy._is_update_command(b"[]") and not MqttTlsProxy._is_update_command(None)
