from __future__ import annotations

import pytest


def test_gui_keep_waiting_preserves_session_and_does_not_resend(monkeypatch) -> None:
    import start_onboarding_gui as gui
    config = gui._build_config_from_payload({
        "server": "api-vac.cc:556", "admin_password": "secret",
        "ssid": "Vacuum IOT", "wifi_password": "secret",
    })
    class Api:
        deleted = []
        def start_session(self, **kw):
            return {"session_id": "same-session"}
        def get_session(self, **kw):
            return {"query_samples": 15, "has_public_key": True}
        def delete_session(self, **kw):
            self.deleted.append(kw["session_id"])
    commands = iter([("send_onboarding", {}), ("keep_waiting", {}), ("reselect", {})])
    monkeypatch.setattr(gui, "_wait_for_command", lambda *a, **kw: next(commands))
    monkeypatch.setattr(gui, "_wait_for_reachability", lambda *a, **kw: True)
    sends = []
    monkeypatch.setattr(gui, "onboard_once", lambda *a, **kw: sends.append(a) or True)
    polls = []
    outcomes = iter([("timeout", {}), ("connected", {"connected": True})])
    def poll(*args, **kw):
        polls.append((args[1], args[2], kw["baseline_has_public_key"]))
        return next(outcomes)
    monkeypatch.setattr(gui, "_poll_until_progress", poll)
    api = Api()
    gui._run_onboarding_for_device(api, config, {"duid": "vacuum", "name": "Vacuum"})
    assert len(sends) == 1
    assert polls == [("same-session", 15, True), ("same-session", 15, True)]
    assert api.deleted == ["same-session"]


def test_gui_edit_config_unwinds_wait_without_sending(monkeypatch) -> None:
    import start_onboarding_gui as gui
    monkeypatch.setattr(gui, "_state", gui._SharedState(pending_command="edit_config"))
    with pytest.raises(gui._EditConfigSignal):
        gui._wait_for_command({"send_onboarding", "quit"})


def test_gui_edit_config_is_discarded_at_initial_config_wait(monkeypatch):
    import start_onboarding_gui as gui
    monkeypatch.setattr(gui, "_state", gui._SharedState(pending_command="edit_config"))
    assert gui._wait_for_command({"submit_config", "quit"}, timeout=0.001) is None
    assert gui._state.pending_command is None


def test_gui_worker_survives_edit_config_after_fatal_device_error(monkeypatch):
    import start_onboarding_gui as gui
    payload = {"server": "api-vac.cc", "admin_password": "secret", "ssid": "IOT", "wifi_password": "secret"}
    calls = 0
    def command(expected):
        nonlocal calls
        calls += 1
        if calls == 1:
            return "submit_config", payload
        if calls == 2:
            raise gui._EditConfigSignal
        return None
    monkeypatch.setattr(gui, "_wait_for_command", command)
    monkeypatch.setattr(gui, "perform_onboarding_preflight", lambda **kw: None)
    def fail(*a):
        raise RuntimeError("temporary server error")
    monkeypatch.setattr(gui, "_run_device_loop", fail)
    monkeypatch.setattr(gui, "_state", gui._SharedState())
    gui._worker_loop()
    assert calls == 3
    assert gui._state.phase == "needs_config"

from start_onboarding_gui import (
    _IANA_TO_COUNTRY,
    _build_config_from_payload,
    _log,
    _poll_until_progress,
    country_from_iana,
    normalize_api_base_url,
    posix_tz_from_iana,
    sanitize_stack_server,
)




@pytest.mark.parametrize(
    ("server", "expected_api_base", "expected_stack_server"),
    [
        (
            "api-roborock.example.com",
            "https://api-roborock.example.com:555",
            "roborock.example.com:555/",
        ),
        (
            "api-roborock.example.com:8443",
            "https://api-roborock.example.com:8443",
            "roborock.example.com:8443/",
        ),
        (
            "https://roborock.example.com:8443/",
            "https://api-roborock.example.com:8443",
            "roborock.example.com:8443/",
        ),
    ],
)
def test_gui_server_normalization_supports_default_and_custom_ports(
    server: str,
    expected_api_base: str,
    expected_stack_server: str,
) -> None:
    assert normalize_api_base_url(server) == expected_api_base
    assert sanitize_stack_server(server) == expected_stack_server


def test_gui_server_normalization_rejects_non_numeric_port() -> None:
    with pytest.raises(ValueError, match="Server port must be numeric."):
        normalize_api_base_url("api-roborock.example.com:not-a-port")


def test_gui_server_normalization_enforces_32_char_limit() -> None:
    assert sanitize_stack_server("abcdefghijklmno.example.com:555") == "abcdefghijklmno.example.com:555/"
    with pytest.raises(ValueError, match="token.r must be at most 32 characters, got 33"):
        sanitize_stack_server("abcdefghijklmnop.example.com:555")


def test_gui_poll_final_cycle_waits_for_connection_when_public_key_already_ready(monkeypatch: pytest.MonkeyPatch) -> None:
    class FinalCycleApi:
        def __init__(self) -> None:
            self.calls = 0

        def get_session(self, *, session_id: str) -> dict:
            assert session_id == "sess-1"
            self.calls += 1
            if self.calls == 1:
                return {
                    "session_id": session_id,
                    "query_samples": 2,
                    "has_public_key": True,
                    "public_key_state": "ready",
                    "connected": False,
                }
            return {
                "session_id": session_id,
                "query_samples": 2,
                "has_public_key": True,
                "public_key_state": "ready",
                "connected": True,
            }

    waits: list[float] = []
    monkeypatch.setattr("start_onboarding_gui.POLL_TIMEOUT_SECONDS", 20.0)
    monkeypatch.setattr("start_onboarding_gui.POLL_INTERVAL_SECONDS", 5.0)

    class _ImmediateCond:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb) -> bool:
            return False

        def wait(self, timeout=None):
            waits.append(timeout)
            return None

    monkeypatch.setattr("start_onboarding_gui._state_cond", _ImmediateCond())

    outcome, latest = _poll_until_progress(
        FinalCycleApi(),
        "sess-1",
        2,
        baseline_has_public_key=True,
    )

    assert outcome == "connected"
    assert latest["connected"] is True
    assert waits == [5.0]


def test_gui_poll_returns_unsupported_without_waiting(monkeypatch: pytest.MonkeyPatch) -> None:
    class UnsupportedApi:
        def get_session(self, *, session_id: str) -> dict:
            assert session_id == "sess-1"
            return {
                "session_id": session_id,
                "query_samples": 0,
                "has_public_key": False,
                "connected": False,
                "unsupported": True,
                "unsupported_reason": "region_v2",
            }

    waits: list[float] = []
    monkeypatch.setattr("start_onboarding_gui.POLL_TIMEOUT_SECONDS", 20.0)
    monkeypatch.setattr("start_onboarding_gui.POLL_INTERVAL_SECONDS", 5.0)

    class _ImmediateCond:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb) -> bool:
            return False

        def wait(self, timeout=None):
            waits.append(timeout)
            return None

    monkeypatch.setattr("start_onboarding_gui._state_cond", _ImmediateCond())

    outcome, latest = _poll_until_progress(
        UnsupportedApi(),
        "sess-1",
        0,
        baseline_has_public_key=False,
    )

    assert outcome == "unsupported"
    assert latest["unsupported"] is True
    assert waits == []


def test_gui_poll_shows_key_calculation_until_public_key_ready(monkeypatch: pytest.MonkeyPatch) -> None:
    statuses = [
        {"query_samples": 3, "has_public_key": False, "public_key_state": "recovering", "connected": False},
        {"query_samples": 3, "has_public_key": True, "public_key_state": "ready", "connected": False},
    ]

    class RecoveringApi:
        def get_session(self, *, session_id: str) -> dict:
            assert session_id == "sess-1"
            return {"session_id": session_id, **statuses.pop(0)}

    waits: list[float] = []
    phases: list[tuple[str, dict]] = []
    monkeypatch.setattr("start_onboarding_gui.POLL_TIMEOUT_SECONDS", 20.0)
    monkeypatch.setattr("start_onboarding_gui.POLL_INTERVAL_SECONDS", 5.0)
    monkeypatch.setattr("start_onboarding_gui._set_phase", lambda phase, **fields: phases.append((phase, fields)))

    class _ImmediateCond:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb) -> bool:
            return False

        def wait(self, timeout=None):
            waits.append(timeout)
            return None

    monkeypatch.setattr("start_onboarding_gui._state_cond", _ImmediateCond())

    outcome, latest = _poll_until_progress(RecoveringApi(), "sess-1", 2, baseline_has_public_key=False)

    assert outcome == "public_key_ready"
    assert latest["has_public_key"] is True
    assert waits == [5.0]
    assert [phase for phase, _fields in phases] == ["recovering_key"]
    assert phases[0][1]["key_recovery_seconds"] == 0


@pytest.mark.parametrize(
    "tz",
    [
        "Europe/London",
        "Europe/Berlin",
        "Europe/Paris",
        "Europe/Amsterdam",
        "Europe/Vienna",
        "Europe/Rome",
        "Europe/Madrid",
        "Europe/Warsaw",
        "Europe/Stockholm",
        "Europe/Zurich",
        "Europe/Brussels",
    ],
)
def test_gui_country_from_iana_european_timezones_map_to_eu(tz: str) -> None:
    assert _IANA_TO_COUNTRY[tz] == "eu"
    assert country_from_iana(tz) == "eu"
    assert country_from_iana(f"  {tz}  ") == "eu"


def test_gui_country_from_iana_russian_timezones_map_to_ru() -> None:
    assert _IANA_TO_COUNTRY["Europe/Moscow"] == "ru"
    assert country_from_iana("Europe/Moscow") == "ru"
    assert country_from_iana("Europe/Kaliningrad") == "ru"


def test_gui_country_from_iana_unknown_or_fallback() -> None:
    assert country_from_iana("Europe/Dublin") == "eu"
    assert country_from_iana("Unknown/Region") == ""
    assert country_from_iana("") == ""


def test_gui_posix_tz_from_iana_supports_extended_timezones() -> None:
    assert posix_tz_from_iana("Europe/Vienna") == "CET-1CEST,M3.5.0,M10.5.0/3"
    assert posix_tz_from_iana("Europe/Moscow") == "MSK-3"


def test_build_config_from_payload_camera_domain_formats_and_validates() -> None:
    payload = {
        "server": "api-roborock.example.com",
        "admin_password": "pw",
        "ssid": "my-wifi",
        "wifi_password": "pw",
        "camera_domain": "myvac.cc",
    }
    cfg = _build_config_from_payload(payload)
    assert cfg.country_domain == "myvac.cc/"

    payload_too_long = {
        "server": "api-roborock.example.com",
        "admin_password": "pw",
        "ssid": "my-wifi",
        "wifi_password": "pw",
        "camera_domain": "way-too-long-domain.example.com",
    }
    with pytest.raises(ValueError, match="exceeds the 14-character limit"):
        _build_config_from_payload(payload_too_long)

    for invalid_val, expected_err in [
        ("https://myvac.cc", "Camera domain must be a hostname without a scheme"),
        ("myvac.cc:3478", "Camera domain must be a hostname without a port"),
        ("myvac.cc/path", "Camera domain must be a hostname without a path"),
        ("my vac.cc", "must be a valid hostname"),
    ]:
        payload_invalid = {
            "server": "api-roborock.example.com",
            "admin_password": "pw",
            "ssid": "my-wifi",
            "wifi_password": "pw",
            "camera_domain": invalid_val,
        }
        with pytest.raises(ValueError, match=expected_err):
            _build_config_from_payload(payload_invalid)


def _run_gui_session(monkeypatch, commands, sends=(True,), reachable=(True,), outcomes=("connected",)):
    """Runs one pairing session against a fake server; returns the screens shown and what was called.

    A command of None means nobody clicked anything before the tool looked for the vacuum again.
    """
    import start_onboarding_gui as gui
    config = gui._build_config_from_payload({
        "server": "api-vac.cc:556", "admin_password": "secret",
        "ssid": "Home", "wifi_password": "secret",
    })
    calls = {"get_session": 0, "sends": 0, "screens": []}
    class Api:
        def start_session(self, **kw):
            return {"session_id": "s1"}
        def get_session(self, **kw):
            calls["get_session"] += 1
            return {"query_samples": 0, "has_public_key": False}
        def delete_session(self, **kw):
            pass
    send_results, reach_results, script, results = iter(sends), iter(reachable), iter(commands), iter(outcomes)
    def send(*a, **kw):
        calls["sends"] += 1
        return next(send_results)
    def command(*a, **kw):
        calls["screens"].append((gui._state.phase, gui._state.round_number, gui._state.error_message))
        name = next(script)
        return None if name is None else (name, {})
    monkeypatch.setattr(gui, "_state", gui._SharedState())
    monkeypatch.setattr(gui, "_wait_for_command", command)
    monkeypatch.setattr(gui, "onboard_once", send)
    monkeypatch.setattr(gui, "_wait_for_reachability", lambda *a, **kw: next(reach_results))
    monkeypatch.setattr(gui, "_poll_until_progress", lambda *a, **kw: (next(results), {}))
    gui._run_onboarding_for_device(Api(), config, {"new_vacuum": True, "name": "New vacuum"})
    return calls


def test_gui_sends_by_itself_once_the_vacuum_answers(monkeypatch) -> None:
    calls = _run_gui_session(monkeypatch, [None, None, "reselect"], sends=(False, True))
    assert calls["sends"] == 2
    assert calls["screens"] == [
        ("awaiting_vacuum_wifi", 1, None),
        ("awaiting_vacuum_wifi", 1, None),
        ("done", 1, None),
    ]


def test_gui_starts_the_next_round_by_itself(monkeypatch) -> None:
    calls = _run_gui_session(
        monkeypatch, [None, None, None, "reselect"], sends=(True, True, True), reachable=(True, True, True),
        outcomes=("sample_increased", "public_key_ready", "connected"))
    assert calls["screens"] == [
        ("awaiting_vacuum_wifi", 1, None),
        ("awaiting_vacuum_wifi", 2, None),
        ("awaiting_vacuum_wifi", 3, None),
        ("done", 3, None),
    ]


def test_gui_failed_send_returns_to_steps_without_calling_server(monkeypatch) -> None:
    # The computer is still on the vacuum's Wi-Fi here, where the server can't be reached.
    calls = _run_gui_session(monkeypatch, ["send_onboarding", "send_onboarding", "reselect"], sends=(False, True))
    assert calls["get_session"] == 1
    assert calls["screens"][1] == ("awaiting_vacuum_wifi", 1, "The vacuum didn't answer.")


def test_gui_slow_return_to_home_wifi_does_not_need_another_send(monkeypatch) -> None:
    calls = _run_gui_session(monkeypatch, [None, "retry", "reselect"], reachable=(False, True))
    assert calls["sends"] == 1
    assert [screen[0] for screen in calls["screens"]] == ["awaiting_vacuum_wifi", "error", "done"]


def test_gui_counts_signed_messages_from_newer_vacuums() -> None:
    import start_onboarding_gui as gui
    assert gui.signed_samples({"query_samples": 0, "signed_samples": 1}) == 1
    assert gui.signed_samples({"query_samples": 2}) == 2
