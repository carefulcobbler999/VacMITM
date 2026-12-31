"""Saving logins, restarting after the broker dies, keeping logins out of the log and slowing down guessing."""

import asyncio
import json
from pathlib import Path

from fastapi.testclient import TestClient

from conftest import write_release_config
from roborock_local_server import server
from roborock_local_server.bundled_backend.shared import runtime_credentials
from roborock_local_server.config import load_config, resolve_paths
from roborock_local_server.security import LoginThrottle, hash_password
from roborock_local_server.server import ReleaseSupervisor


def _supervisor(tmp_path: Path) -> ReleaseSupervisor:
    config_file = write_release_config(tmp_path)
    config = load_config(config_file)
    return ReleaseSupervisor(config=config, paths=resolve_paths(config_file, config))


def test_vacuum_messages_do_not_rewrite_the_logins_each_time(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "runtime_credentials.json"
    store = runtime_credentials.RuntimeCredentialsStore(path)
    store.ensure_device(did="1001", duid="duid", device_mqtt_usr="user", device_mqtt_pass="old")
    saved = path.read_text(encoding="utf-8")
    for _ in range(5):
        store.record_mqtt_topic(topic="rr/d/o/1001/user")
    assert path.read_text(encoding="utf-8") == saved
    assert store.devices()[0]["last_mqtt_seen_at"]

    store.ensure_device(did="1001", device_mqtt_pass="new")
    device = json.loads(path.read_text(encoding="utf-8"))["devices"][0]
    assert device["device_mqtt_pass"] == "new" and device["last_mqtt_seen_at"]

    monkeypatch.setattr(runtime_credentials, "_LAST_SEEN_SAVE_SECONDS", 0.0)
    monkeypatch.setattr(runtime_credentials, "utcnow_iso", lambda: "2030-01-01T00:00:00Z")
    store.record_mqtt_topic(topic="rr/d/o/1001/user")
    assert json.loads(path.read_text(encoding="utf-8"))["devices"][0]["last_mqtt_seen_at"] == "2030-01-01T00:00:00Z"


def test_a_failed_save_keeps_the_old_logins(tmp_path: Path, monkeypatch) -> None:
    path = tmp_path / "runtime_credentials.json"
    store = runtime_credentials.RuntimeCredentialsStore(path)
    store.ensure_device(did="1001", duid="duid", device_mqtt_usr="user", device_mqtt_pass="old")

    def power_cut(*_args) -> None:
        raise OSError("power cut")

    monkeypatch.setattr("os.replace", power_cut)
    try:
        store.ensure_device(did="1001", device_mqtt_pass="new")
    except OSError:
        pass
    assert json.loads(path.read_text(encoding="utf-8"))["devices"][0]["device_mqtt_pass"] == "old"
    assert [item.name for item in tmp_path.iterdir()] == [path.name]


def test_the_server_stops_when_the_broker_dies(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(server, "BROKER_WATCH_SECONDS", 0.01)
    codes = iter([None, None, -9])

    class Broker:
        def exit_code(self) -> int | None:
            return next(codes)

    supervisor = _supervisor(tmp_path)
    asyncio.run(asyncio.wait_for(supervisor._watch_broker(Broker()), 5))
    assert supervisor._stop_event.is_set() and supervisor._exit_code == 1


def test_an_app_login_leaves_no_secrets_in_the_log(tmp_path: Path) -> None:
    supervisor = _supervisor(tmp_path)
    client = TestClient(supervisor.app, base_url="https://testserver")
    path = "/api/v4/auth/email/login/code"
    wrong = client.post(f"{path}?code=999999", data={"email": "user@example.com"})
    right = client.post(path, data={"email": "user@example.com", "code": "123456"})
    assert (wrong.status_code, right.status_code) == (401, 200)
    session = right.json()["data"]
    log = supervisor.context.http_jsonl.read_text(encoding="utf-8")
    for secret in ("999999", "123456", "user@example.com", session["token"], *map(str, (session["rriot"][key] for key in "ushk"))):
        assert secret not in log
    assert [json.loads(line)["body_redacted"] for line in log.splitlines()] == [True, True]


def test_wrong_tries_have_to_wait(monkeypatch) -> None:
    clock = [100.0]
    monkeypatch.setattr("roborock_local_server.security.time.monotonic", lambda: clock[0])
    stored = hash_password("right", iterations=1)
    throttle = LoginThrottle()
    check = lambda secret: asyncio.run(throttle.check(secret, stored))
    assert [check("wrong") for _ in range(6)] == [False] * 5 + [None]
    assert check("right") is None
    clock[0] += 1
    assert check("wrong") is False
    clock[0] += 1
    assert check("right") is None  # the wait doubled
    clock[0] += 1
    assert check("right") is True
    assert check("wrong") is False and check("right") is True


def test_too_many_wrong_dashboard_passwords_are_refused(tmp_path: Path) -> None:
    client = TestClient(_supervisor(tmp_path).app, base_url="https://testserver")
    answers = [client.post("/admin/api/login", json={"password": "wrong"}).status_code for _ in range(6)]
    assert answers == [401] * 5 + [429]
