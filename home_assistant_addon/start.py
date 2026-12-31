"""Starts VacMITM inside Home Assistant.

It reads what someone filled in on the app's Configuration tab, writes the server's config.toml from it and gets the
certificate. Then it runs the two halves of VacMITM and starts them again when one stops: the server, and the page with the map.
On Windows, the installer and Docker Compose do all this.
"""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
import time
import tomllib
from typing import Any
from urllib import error, parse, request
from zoneinfo import ZoneInfo

from roborock_local_server.admin_setup import known_vacuums, load_progress, save_progress
from roborock_local_server.certs import CertificateManager
from roborock_local_server.config import load_config, resolve_paths
from roborock_local_server.configure import hash_password

DATA = Path("/data")
HTTPS_PORT, MQTT_PORT = 555, 8881  # inside the container. Which ports they have outside is up to the Network part of the settings
MAP_PORT = 8080  # only this container can reach it
MAP_USER = 1000  # the page with the map needs no rights
WAYS = {"DuckDNS": "duckdns_acme", "dynv6": "dynv6_acme", "Cloudflare": "cloudflare_acme", "My own certificate": "provided"}
MAKERS = {"Let's Encrypt": "letsencrypt", "ZeroSSL": "zerossl", "Actalis": "actalis"}
BEST = "Best for my vacuum"
UNLISTED = "Not in the list"
_NAME = re.compile(r"api-[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+")
_EMAIL = re.compile(r"[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


class Problem(Exception):
    """Something only the owner can fix. Its text is all they get to see, so it says what to do."""


def say(text: str) -> None:
    print(f"VacMITM: {text}", flush=True)


# ---- What someone filled in ----


def best_maker(vacuum: dict[str, Any] | None) -> str:
    """Whose certificate to get for a vacuum, by what people reported. More vacuums take the one from ZeroSSL, so that's for the rest."""
    said = vacuum or {}
    if said.get("tailscale") == "yes":  # Tailscale gives certificates from Let's Encrypt
        return "letsencrypt"
    return "actalis" if said.get("actalis") == "yes" and said.get("zerossl") not in ("yes", "mixed") else "zerossl"


def read_answers(options: dict[str, Any], https_port: int = HTTPS_PORT) -> dict[str, str]:
    """The settings, checked and in the server's words. Raises Problem with what to change."""
    given = {key: str(value or "").strip() for key, value in options.items()}
    get = lambda key: given.get(key, "")  # noqa: E731
    vacuum = next((item for item in known_vacuums() if item["name"] == get("vacuum")), None)
    if vacuum and vacuum.get("stop"):
        raise Problem(f"The {vacuum['name'].split(',')[0]} can't be used with this yet. {vacuum['stop']} To go on anyway, choose \"{UNLISTED}\" as your vacuum.")

    way = WAYS.get(get("name_from"), "duckdns_acme")
    name = get("name").lower().removeprefix("https://").split("/")[0].split(":")[0].strip(".")
    if way == "duckdns_acme" and name and "." not in name:
        name += ".duckdns.org"
    if not name:
        raise Problem("Fill in the server name.")
    if not name.startswith("api-"):
        raise Problem("The server name has to start with api-, because vacuums only look for names like that.")
    if not _NAME.fullmatch(name):
        raise Problem(f"{name} can't work as the server name. Use only letters, digits and hyphens, with dots between the parts.")
    if way == "duckdns_acme" and (not name.endswith(".duckdns.org") or name.count(".") != 2):
        raise Problem("The server name has to be the one you added at DuckDNS, such as api-rr.duckdns.org.")
    # Vacuums accept at most 32 characters for "name:port/", and they leave out the "api-".
    room = 32 - len("/" if https_port == 443 else f":{https_port}/")
    if len(name) - len("api-") > room:
        raise Problem(f"{name} is too long for a vacuum. Use at most {room} characters after api-.")

    answers = {"mode": way, "name": name, "vacuum": vacuum["name"] if vacuum else ""}
    if way == "provided":
        answers["cert_file"] = str(Path("/ssl") / (get("certificate_file") or "fullchain.pem"))
        answers["key_file"] = str(Path("/ssl") / (get("key_file") or "privkey.pem"))
        for file in (answers["cert_file"], answers["key_file"]):
            if not Path(file).is_file():
                raise Problem(f"There's no {file}. Put your certificate files in Home Assistant's ssl folder, or type in their names there.")
    else:
        answers["token"] = get("token")
        if not answers["token"] or re.search(r"\s", answers["token"]):
            raise Problem(f"Fill in the token from {get('name_from') or 'DuckDNS'}. It can't have spaces in it.")
        maker = answers["maker"] = MAKERS.get(get("certificate")) or best_maker(vacuum)
        answers["email"] = get("email")
        if maker != "letsencrypt" and not _EMAIL.fullmatch(answers["email"]):
            raise Problem("Fill in your email address. ZeroSSL and Actalis don't give a certificate without one. Only Let's Encrypt does.")
        if maker == "actalis":
            answers["kid"], answers["hmac"] = get("actalis_kid"), get("actalis_hmac")
            if not (answers["kid"] and answers["hmac"]):
                why = "" if get("certificate") == "Actalis" else f"The {vacuum['name'].split(',')[0]} only accepted a certificate from Actalis so far. " if vacuum else ""
                raise Problem(f"{why}Make a free account at actalis.com and fill in its two codes. Or choose another maker of the certificate.")

    if len(get("password")) < 8:
        raise Problem("Use at least 8 characters for the dashboard password.")
    if get("password") != str(options["password"]):
        raise Problem("The dashboard password can't start or end with a space.")
    if not _EMAIL.fullmatch(get("app_email")):
        raise Problem("The app sign-in name has to look like an email address. It can be made up.")
    if not re.fullmatch(r"[0-9]{6}", get("app_pin")):
        raise Problem("The app PIN has to be exactly 6 digits.")
    return {**answers, "password": get("password"), "app_email": get("app_email"), "app_pin": get("app_pin")}


# ---- The server's own settings file ----


def kept_settings(file: Path) -> dict[str, Any]:
    """What has to survive a new config.toml: the key behind every sign-in, and the switches that are in the dashboard."""
    try:
        old = tomllib.loads(file.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError):
        old = {}
    admin, ota, tls = (old.get(part) if isinstance(old.get(part), dict) else {} for part in ("admin", "ota", "tls"))
    secret = str(admin.get("session_secret") or "")
    return {
        "session_secret": secret if len(secret) >= 24 else secrets.token_urlsafe(32),
        "new_connections_enabled": admin.get("new_connections_enabled") is not False,
        "enable_install": ota.get("enable_install") is True,
        "base_domain": str(tls.get("base_domain") or ""),
    }


def own_time_zone() -> str:
    """Home Assistant tells every app its time zone."""
    zone = os.environ.get("TZ", "").strip()
    try:
        return ZoneInfo(zone).key if zone else ""
    except (OSError, ValueError, KeyError):  # an unknown one is a KeyError
        return ""


def config_text(answers: dict[str, str], kept: dict[str, Any], ports: tuple[int, int], state: Path) -> str:
    provided, actalis = answers["mode"] == "provided", answers.get("maker") == "actalis"
    sections = {
        "network": {
            "stack_fqdn": answers["name"], "bind_host": "0.0.0.0", "https_port": HTTPS_PORT, "mqtt_tls_port": MQTT_PORT,
            "advertised_https_port": ports[0], "advertised_mqtt_tls_port": ports[1], "region": "us", "timezone": own_time_zone(),
        },
        "broker": {"mode": "embedded", "host": "127.0.0.1", "port": 18830, "mosquitto_binary": "mosquitto", "enable_topic_bridge": True},
        "storage": {"data_dir": str(state.parent)},
        "tls": {
            "mode": answers["mode"], "base_domain": answers.get("base_domain", ""), "email": answers.get("email", ""),
            "cloudflare_token_file": str(state / "cloudflare_token"), "duckdns_token_file": str(state / "duckdns_token"), "dynv6_token_file": str(state / "dynv6_token"),
            "renew_days_before": 30, "renew_check_seconds": 43200, "acme_server": answers.get("maker", "zerossl"),
            "acme_eab_kid_file": str(state / "acme_eab_kid") if actalis else "", "acme_eab_hmac_key_file": str(state / "acme_eab_hmac_key") if actalis else "",
            **({"cert_file": answers["cert_file"], "key_file": answers["key_file"]} if provided else {}),
        },
        "admin": {
            "password_hash": hash_password(answers["password"]), "session_secret": kept["session_secret"], "session_ttl_seconds": 86400,
            "protocol_auth_enabled": True, "new_connections_enabled": kept["new_connections_enabled"],
            "protocol_login_email": answers["app_email"], "protocol_login_pin_hash": hash_password(answers["app_pin"]),
        },
        "ota": {"enable_install": kept["enable_install"]},
    }
    # TOML writes text, numbers, true and false the way JSON does.
    lines = ["# Written on every start from the app's Configuration tab. Change things there."]
    for section, values in sections.items():
        lines += ["", f"[{section}]", *(f"{key} = {json.dumps(value, ensure_ascii=False)}" for key, value in values.items())]
    return "\n".join(lines) + "\n"


def save_private(file: Path, text: str) -> None:
    file.parent.mkdir(parents=True, exist_ok=True)
    file.unlink(missing_ok=True)
    with open(os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as out:
        out.write(text)


def save_secrets(answers: dict[str, str], state: Path) -> None:
    """The server reads tokens and codes from files of their own. Those of another choice go away."""
    own = {f"{answers['mode'].removesuffix('_acme')}_token": answers.get("token", ""), "acme_eab_kid": answers.get("kid", ""), "acme_eab_hmac_key": answers.get("hmac", "")}
    for name in ("cloudflare_token", "duckdns_token", "dynv6_token", "acme_eab_kid", "acme_eab_hmac_key"):
        if own.get(name):
            save_private(state / name, own[name])
        else:
            (state / name).unlink(missing_ok=True)


# ---- The token, before anything is asked of the certificate's maker ----


def ask(method: str, url: str, token: str = "", body: dict[str, Any] | None = None) -> tuple[int, str]:
    """Asks a website something. 0 means that it didn't answer. The address can hold a token, so it's never shown."""
    headers = {**({"Authorization": f"Bearer {token}"} if token else {}), **({"Content-Type": "application/json"} if body else {})}
    try:
        with request.urlopen(request.Request(url, json.dumps(body).encode() if body else None, headers, method=method), timeout=20) as answer:
            return answer.status, answer.read().decode("utf-8", "replace")
    except error.HTTPError as exc:
        return exc.code, ""
    except (OSError, ValueError):
        return 0, ""


def check_token(answers: dict[str, str]) -> None:
    """A wrong token would only show after minutes, in words nobody understands. Also finds the domain's name at Cloudflare."""
    name, token, mode = answers["name"], answers["token"], answers["mode"]
    offline = "{} didn't answer. Check that Home Assistant has internet, then start VacMITM again."
    if mode == "duckdns_acme":
        own = name.removesuffix(".duckdns.org")
        # Clears the name's text record. That's the one a certificate needs, and nothing else changes.
        said = ask("GET", f"https://www.duckdns.org/update?domains={own}&token={parse.quote(token, safe='')}&txt=vacmitm&clear=true")[1].strip()
        if said != "OK":
            raise Problem(f"DuckDNS says no. Check that {own} is in your list on duckdns.org, and copy the token again." if said == "KO" else offline.format("DuckDNS"))
    elif mode == "dynv6_acme":
        code, text = ask("GET", "https://dynv6.com/api/v2/zones", token)
        if code == 0 or code >= 500:
            raise Problem(offline.format("dynv6") + " If it does, copy the token again. It's the HTTP token on the page Keys at dynv6.com.")
        zones = [zone["name"] for zone in json.loads(text)] if code == 200 else None
        if zones is None:
            raise Problem("dynv6 doesn't accept this token. Copy it again. It's the HTTP token on the page Keys at dynv6.com.")
        if not any(name.endswith(f".{zone}") for zone in zones):
            raise Problem(f"The server name has to be api-, a letter or more, a dot and then a name you added at dynv6, such as api-r.{zones[0] if zones else 'example.v6.army'}.")
    elif mode == "cloudflare_acme":
        parts = name.split(".")
        for at in range(len(parts) - 1):
            code, text = ask("GET", f"https://api.cloudflare.com/client/v4/zones?name={'.'.join(parts[at:])}", token)
            if code == 0 or code >= 500:
                raise Problem(offline.format("Cloudflare"))
            if code != 200:
                raise Problem("Cloudflare doesn't accept this token. Copy it again, or make a new one.")
            if found := json.loads(text).get("result"):
                answers["base_domain"] = found[0]["name"]
                return
        raise Problem(f"This token can't find the domain of {name} at Cloudflare. Check the name, and check that the token is for that domain.")


def first_certificate(file: Path) -> None:
    """Gets a certificate when there's none for this name yet. After that, the server renews it by itself while it runs."""
    config = load_config(file)
    manager = CertificateManager(config=config, paths=resolve_paths(file, config))
    try:
        if config.tls.mode != "provided":
            say("Getting the certificate. This can take a few minutes.")
            manager.ensure_certificate()
        manager.check_certificate()
    except (OSError, RuntimeError) as exc:
        raise Problem(f"The certificate didn't work: {str(exc).splitlines()[-1]}") from exc


def has_certificate(file: Path) -> bool:
    """Whether there's one for this name, even one that ended: with that, the server still starts and says what's wrong."""
    try:
        config = load_config(file)
        CertificateManager(config=config, paths=resolve_paths(file, config)).check_certificate()
    except RuntimeError as exc:
        return str(exc).startswith("The certificate ended")
    except (OSError, ValueError):
        return False
    return True


# ---- What Home Assistant knows ----


def home_assistant(what: str) -> dict[str, Any]:
    """Asks Home Assistant's Supervisor. Everything it's asked for is nice to have, so no answer is fine too."""
    token = os.environ.get("SUPERVISOR_TOKEN", "")
    if not token:
        return {}
    try:
        data = json.loads(ask("GET", f"http://supervisor/{what}", token)[1])["data"]
        return data if isinstance(data, dict) else {}
    except (ValueError, KeyError, TypeError):
        return {}


def outside_ports(network: Any) -> tuple[int, int]:
    """The ports someone chose in the Network part of the settings. Phones and vacuums have to be told those."""
    if not isinstance(network, dict) or not network:
        return HTTPS_PORT, MQTT_PORT
    ports = [network.get(f"{port}/tcp") for port in (HTTPS_PORT, MQTT_PORT)]
    if not all(isinstance(port, int) for port in ports):
        raise Problem("Both ports have to have a number in the Network part of the Configuration tab.")
    return ports[0], ports[1]


def home_address(network: dict[str, Any]) -> str:
    """This device's address at home, which the guide needs for the router."""
    cards = [card for card in network.get("interfaces") or [] if isinstance(card, dict) and card.get("primary")]
    for address in ((cards[0].get("ipv4") or {}).get("address") or []) if cards else []:
        return str(address).split("/")[0]
    return ""


def fill_in_guide(file: Path, vacuum: str, address: str) -> None:
    """The guide asks for these two. What someone already typed in there stays."""
    saved = load_progress(file)
    new = {"guide": {"vacuum": vacuum} if vacuum and saved["guide"].get("vacuum") != vacuum else {}, "router": {"pc": address} if address and not saved["router"].get("pc") else {}}
    if new := {section: fields for section, fields in new.items() if fields}:
        save_progress(file, new)


# ---- Running it ----


class Half:
    """One of the two programs. It gets started again when it stops, but not forever when it can't even start."""

    def __init__(self, name: str, command: list[str], **how: Any) -> None:
        self.name, self.command, self.how = name, command, how
        self.program: subprocess.Popen[bytes] | None = None
        self.started = self.next_start = 0.0
        self.quick_ends = 0

    def look(self) -> bool:
        """Called every second. False once it's hopeless."""
        now = time.monotonic()
        if self.program is None:
            if now >= self.next_start:
                self.program, self.started = subprocess.Popen(self.command, **self.how), now
        elif (code := self.program.poll()) is not None:
            self.program = None
            self.quick_ends = self.quick_ends + 1 if now - self.started < 60 else 0
            if self.quick_ends >= 3:
                return False
            say(f"{self.name} stopped (code {code}). Starting it again.")
            self.next_start = now + 5
        return True

    def ask_to_stop(self) -> None:
        if self.program is not None and self.program.poll() is None:
            self.program.terminate()

    def wait(self, until: float) -> None:
        if self.program is not None:
            try:
                self.program.wait(max(0.1, until - time.monotonic()))
            except subprocess.TimeoutExpired:
                self.program.kill()


def run(config: Path, map_folder: Path) -> int:
    server = Half("The server", ["roborock-local-server", "serve", "--config", str(config)])
    key = map_folder / "key"
    page: Half | None = None
    stopping: list[int] = []
    for number in (signal.SIGTERM, signal.SIGINT):
        signal.signal(number, lambda got, _frame: stopping.append(got))
    result = 0
    while not stopping:
        if not server.look():
            say("The server can't start. The lines above say why.")
            result = 1
            break
        if page is None and key.is_file() and key.stat().st_size:  # the server writes it on its first start
            for path in (map_folder, *map_folder.rglob("*")):
                os.chown(path, MAP_USER, MAP_USER)
            env = {**os.environ, "NODE_ENV": "production", "HOST": "127.0.0.1", "PORT": str(MAP_PORT), "LOCALROCK_DATA_DIR": str(map_folder), "LOCALROCK_PASSWORD": key.read_text(encoding="ascii").strip(), "HOME": "/tmp"}
            env.pop("SUPERVISOR_TOKEN", None)
            env.pop("HASSIO_TOKEN", None)
            page = Half("The page with the map", ["node", "dist/server/server/index.js"], cwd="/app/map", env=env, user=MAP_USER, group=MAP_USER, extra_groups=[])
        if page is not None and not page.look():
            page.quick_ends, page.next_start = 0, time.monotonic() + 60  # the vacuum works without it, so the server goes on
            say("The page with the map doesn't start. Trying again in a minute.")
        time.sleep(1)
    until = time.monotonic() + 15
    halves = [half for half in (server, page) if half is not None]
    for half in halves:
        half.ask_to_stop()
    for half in halves:
        half.wait(until)
    return result


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    state, config = DATA / "state", DATA / "config.toml"
    try:
        ports = outside_ports(home_assistant("addons/self/info").get("network"))
        answers = read_answers(json.loads((DATA / "options.json").read_text(encoding="utf-8")), ports[0])
        kept = kept_settings(config)
        answers["base_domain"] = kept["base_domain"] if f".{answers['name']}".endswith(f".{kept['base_domain'] or '-'}") else ""
        save_secrets(answers, state)
        save_private(config, config_text(answers, kept, ports, state))
        if not has_certificate(config):
            if answers["mode"] != "provided":
                check_token(answers)
                save_private(config, config_text(answers, kept, ports, state))  # now with the domain from Cloudflare
            first_certificate(config)
        fill_in_guide(state / "dashboard_progress.json", answers["vacuum"], home_address(home_assistant("network/info")))
    except Problem as exc:
        say(f"Not started. {exc}")
        return 1
    say(f"Your dashboard is https://{answers['name']}{'' if ports[0] == 443 else f':{ports[0]}'}/admin")
    return run(config, DATA / "map")


if __name__ == "__main__":
    sys.exit(main())
