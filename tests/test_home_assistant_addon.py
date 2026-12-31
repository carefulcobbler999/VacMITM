"""The Home Assistant app in home_assistant_addon. Home Assistant itself isn't needed for these."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import re
import tomllib

import pytest

from roborock_local_server.admin_setup import known_vacuums
from roborock_local_server.config import load_config
from roborock_local_server.security import verify_password

ADDON = Path("home_assistant_addon")
_spec = importlib.util.spec_from_file_location("vacmitm_start", ADDON / "start.py")
assert _spec and _spec.loader
start = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(start)

OPTIONS = {
    "vacuum": "Not in the list", "name_from": "DuckDNS", "name": "api-rr", "token": "a-token", "certificate": "Best for my vacuum",
    "email": "me@home.example", "password": "a good password", "app_email": "vacuum@home.example", "app_pin": "123456",
}


def _block(text: str, name: str) -> dict[str, str]:
    """One indented part of config.yaml or translations/en.yaml. The two only use the simplest kind of YAML."""
    part = re.search(rf"^{name}:\n((?:(?:  .*|)\n)+)", text, re.M)
    assert part, name
    return dict(re.findall(r"^  ([\w/]+):[ ]?(.*)$", part.group(1), re.M))


def _choices(key: str) -> list[str]:
    schema = _block((ADDON / "config.yaml").read_text(encoding="utf-8"), "schema")
    return schema[key].strip('"').removeprefix("list(").removesuffix(")").split("|")


def test_home_assistant_finds_only_this_app() -> None:
    # Home Assistant takes every config.yaml, config.yml and config.json in a repository for an app.
    found = [path for kind in ("yaml", "yml", "json") for path in Path().glob(f"**/config.{kind}") if not {"node_modules", ".git"} & set(path.parts)]
    assert found == [ADDON / "config.yaml"]
    assert "name: VacMITM\n" in Path("repository.yaml").read_text(encoding="utf-8")


def test_menus_match_what_the_server_knows() -> None:
    assert _choices("vacuum") == [start.UNLISTED, *(item["name"] for item in known_vacuums())]
    assert _choices("name_from") == list(start.WAYS)
    assert _choices("certificate") == [start.BEST, *start.MAKERS]


def test_every_setting_has_a_name_and_help() -> None:
    config, words = ((ADDON / name).read_text(encoding="utf-8") for name in ("config.yaml", "translations/en.yaml"))
    assert list(_block(words, "configuration")) == list(_block(config, "schema"))
    assert list(_block(words, "network")) == list(_block(config, "ports")) == [f"{start.HTTPS_PORT}/tcp", f"{start.MQTT_PORT}/tcp"]
    assert set(_block(config, "options")) <= set(_block(config, "schema"))


def test_dockerfile_keeps_up_with_the_two_for_windows() -> None:
    own, server, page = (Path(name).read_text(encoding="utf-8") for name in ("home_assistant_addon/Dockerfile", "Dockerfile", "map_page/Dockerfile"))
    assert re.search(r"^ARG VACMITM_COMMIT=[0-9a-f]{40}$", own, re.M)
    acme = re.search(r"acme\.sh/archive/refs/tags/[\d.]+\.tar\.gz", server)
    assert acme and acme.group() in own
    node = re.search(r"^FROM node:(\d+)", page, re.M)
    assert node and f"FROM node:{node.group(1)}-" in own
    python = re.search(r"^FROM (python:\S+)", server, re.M)
    assert python and f"FROM {python.group(1)}\n" in own


@pytest.mark.parametrize(("name_from", "name", "expected"), [
    ("DuckDNS", "api-rr", "api-rr.duckdns.org"),
    ("DuckDNS", " https://API-rr.duckdns.org:555/admin ", "api-rr.duckdns.org"),
    ("dynv6", "api-r.k7wq.v6.army", "api-r.k7wq.v6.army"),
    ("Cloudflare", "api-vac.example.com.", "api-vac.example.com"),
])
def test_server_name(name_from: str, name: str, expected: str) -> None:
    assert start.read_answers({**OPTIONS, "name_from": name_from, "name": name})["name"] == expected


@pytest.mark.parametrize(("change", "says"), [
    ({"name": None}, "Fill in the server name"),
    ({"name": "vac.duckdns.org"}, "has to start with api-"),
    ({"name": "api-vac.example.com"}, "the one you added at DuckDNS"),
    ({"name": "api-" + "a" * 16}, "too long for a vacuum"),
    ({"token": ""}, "Fill in the token from DuckDNS"),
    ({"email": ""}, "Fill in your email address"),
    ({"password": "short"}, "at least 8 characters"),
    ({"password": " a good password"}, "can't start or end with a space"),
    ({"app_pin": "12345"}, "exactly 6 digits"),
    ({"app_email": "vacuum"}, "has to look like an email address"),
    ({"vacuum": "S6"}, "only accepted a certificate from Actalis"),
    ({"vacuum": "Q7 L5, L5+"}, "can't be used with this yet"),
    ({"name_from": "My own certificate", "name": "api-vac.example.com", "certificate_file": "not-there.pem"}, "There's no "),
])
def test_wrong_settings_say_what_to_do(change: dict[str, str | None], says: str) -> None:
    with pytest.raises(start.Problem, match=re.escape(says)):
        start.read_answers({**OPTIONS, **change})


def test_the_longest_name_still_fits_a_vacuum() -> None:
    assert start.read_answers({**OPTIONS, "name": "api-" + "a" * 15})["name"]
    assert start.read_answers({**OPTIONS, "name": "api-" + "a" * 19}, https_port=443)["name"]


@pytest.mark.parametrize(("vacuum", "maker"), [("S7 MaxV, Plus and Ultra", "letsencrypt"), ("S5 Max", "actalis"), ("S6 MaxV", "zerossl"), (None, "zerossl")])
def test_best_certificate_for_a_vacuum(vacuum: str | None, maker: str) -> None:
    assert start.best_maker(next((item for item in known_vacuums() if item["name"] == vacuum), None)) == maker


def test_lets_encrypt_needs_no_email() -> None:
    assert start.read_answers({**OPTIONS, "email": "", "certificate": "Let's Encrypt"})["maker"] == "letsencrypt"


def _write(tmp_path: Path, options: dict[str, str], ports: tuple[int, int] = (555, 8881)) -> Path:
    file, state = tmp_path / "config.toml", tmp_path / "state"
    answers = start.read_answers(options, ports[0])
    kept = start.kept_settings(file)
    start.save_secrets(answers, state)
    start.save_private(file, start.config_text(answers, kept, ports, state))
    return file


def test_the_server_reads_the_settings_back(tmp_path: Path) -> None:
    config = load_config(_write(tmp_path, {**OPTIONS, "password": 'quote " and \\ and ü', "vacuum": "S5 Max", "actalis_kid": "the-kid", "actalis_hmac": "the-key"}, (8443, 9443)))
    assert (config.network.stack_fqdn, config.network.https_port, config.network.mqtt_tls_port) == ("api-rr.duckdns.org", 555, 8881)
    assert (config.network.advertised_https_port, config.network.advertised_mqtt_tls_port) == (8443, 9443)
    assert (config.tls.mode, config.tls.acme_server) == ("duckdns_acme", "actalis")
    assert verify_password('quote " and \\ and ü', config.admin.password_hash)
    for name, text in (("duckdns_token", "a-token"), ("acme_eab_kid", "the-kid"), ("acme_eab_hmac_key", "the-key")):
        assert (tmp_path / "state" / name).read_text(encoding="utf-8") == text


def test_a_restart_keeps_sign_ins_and_switches_but_no_old_token(tmp_path: Path) -> None:
    file = _write(tmp_path, OPTIONS)
    secret = tomllib.loads(file.read_text(encoding="utf-8"))["admin"]["session_secret"]
    file.write_text(file.read_text(encoding="utf-8").replace("new_connections_enabled = true", "new_connections_enabled = false").replace("enable_install = false", "enable_install = true"), encoding="utf-8")
    after = tomllib.loads(_write(tmp_path, {**OPTIONS, "name_from": "Cloudflare", "name": "api-vac.example.com"}).read_text(encoding="utf-8"))
    assert after["admin"]["session_secret"] == secret
    assert after["admin"]["new_connections_enabled"] is False and after["ota"]["enable_install"] is True
    assert not (tmp_path / "state" / "duckdns_token").exists() and (tmp_path / "state" / "cloudflare_token").exists()


@pytest.mark.parametrize(("mode", "name", "answer", "says"), [
    ("duckdns_acme", "api-rr.duckdns.org", (200, "KO"), "DuckDNS says no"),
    ("duckdns_acme", "api-rr.duckdns.org", (0, ""), "didn't answer"),
    ("dynv6_acme", "api-r.k7wq.v6.army", (401, ""), "doesn't accept this token"),
    ("dynv6_acme", "api-r.k7wq.v6.army", (200, '[{"name": "other.v6.army"}]'), "such as api-r.other.v6.army"),
    ("cloudflare_acme", "api-vac.example.com", (403, ""), "doesn't accept this token"),
    ("cloudflare_acme", "api-vac.example.com", (200, '{"result": []}'), "can't find the domain"),
])
def test_a_wrong_token_is_noticed_and_never_shown(monkeypatch: pytest.MonkeyPatch, mode: str, name: str, answer: tuple[int, str], says: str) -> None:
    monkeypatch.setattr(start, "ask", lambda *_args, **_more: answer)
    with pytest.raises(start.Problem, match=re.escape(says)) as problem:
        start.check_token({"mode": mode, "name": name, "token": "very-secret"})
    assert "very-secret" not in str(problem.value)


def test_cloudflare_tells_the_domain(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(start, "ask", lambda _method, url, _token: (200, json.dumps({"result": [{"name": "example.com"}] if url.endswith("=example.com") else []})))
    answers = {"mode": "cloudflare_acme", "name": "api-vac.example.com", "token": "t"}
    start.check_token(answers)
    assert answers["base_domain"] == "example.com"


def test_ports_and_address_from_home_assistant() -> None:
    assert start.outside_ports({"555/tcp": 443, "8881/tcp": 9443}) == (443, 9443)
    assert start.outside_ports(None) == (555, 8881)
    with pytest.raises(start.Problem, match="Both ports"):
        start.outside_ports({"555/tcp": None, "8881/tcp": 8881})
    assert start.home_address({"interfaces": [{"primary": False, "ipv4": {"address": ["10.0.0.2/24"]}}, {"primary": True, "ipv4": {"address": ["192.168.1.50/24"]}}]}) == "192.168.1.50"
    assert start.home_address({}) == ""
