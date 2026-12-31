"""What the dashboard needs from the server: the service check, saved progress, router steps, the name check and the pairing tool."""

from __future__ import annotations

import contextlib
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import threading
import time
from typing import Any
import zipfile

ROUTERS_FILE = Path(__file__).parent / "admin_ui" / "routers.json"
VACUUMS_FILE = ROUTERS_FILE.with_name("vacuums.json")
ROUTER_STEPS = ("reserve", "dns", "mac", "block")

# What someone has done. The phone and the computer both show the same guide, so this lives here and not in a browser.
_FIELDS = {
    # reserve and dns say how that job was finished: "told" or "checked".
    # block is "told" once someone says that the router blocks the vacuum's internet. The server can't check that one.
    "router": {"brand", "pc", "reserve", "dns", "block"},
    # cloud is the choice before pairing: "skip" the Roborock app, or add the vacuum to it "once".
    "add": {"tool", "cloud"},
    # app is how someone chose to control the vacuum: vacmitm, localrock, official or homeassistant.
    # expiry is "told" once someone says that Tailscale's key expiry is off.
    # vacuum is its name in vacuums.json, or "other".
    "guide": {"at", "hidden", "app", "expiry", "vacuum"},
    # pictures says how a vacuum looks, for models that come in two colors or with different docks. Its keys are vacuums, so any short name fits.
    "pictures": None,
}
_VACUUM_KEY = re.compile(r"[A-Za-z0-9_-]{1,64}")


def _known(section: str, name: Any) -> bool:
    fields = _FIELDS[section]
    return name in fields if fields is not None else isinstance(name, str) and bool(_VACUUM_KEY.fullmatch(name))
_lock = threading.Lock()


def router_guides() -> list[dict[str, Any]]:
    return json.loads(ROUTERS_FILE.read_text(encoding="utf-8"))


def known_vacuums() -> list[dict[str, Any]]:
    return json.loads(VACUUMS_FILE.read_text(encoding="utf-8"))["vacuums"]


def load_progress(path: Path) -> dict[str, dict[str, Any]]:
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    if not isinstance(saved, dict):
        saved = {}
    return {
        section: {key: value for key, value in saved[section].items() if _known(section, key)} if isinstance(saved.get(section), dict) else {}
        for section in _FIELDS
    }


def save_progress(path: Path, changes: Any) -> dict[str, dict[str, Any]]:
    """Merges {"router": {...}, "add": {...}, "guide": {...}, "pictures": {...}} into the saved progress. A null value removes a field."""
    if not isinstance(changes, dict) or not changes or not set(changes) <= set(_FIELDS):
        raise ValueError("progress must hold router, add, guide or pictures")
    for section, fields in changes.items():
        if not isinstance(fields, dict) or not all(_known(section, name) for name in fields):
            raise ValueError(f"unknown {section} progress")
        for value in fields.values():
            if not (value is None or isinstance(value, bool) or (isinstance(value, str) and len(value) <= 40)):
                raise ValueError("progress values must be short text, true, false or null")
    with _lock:
        progress = load_progress(path)
        for section, fields in changes.items():
            merged = {**progress[section], **fields}
            progress[section] = {key: value for key, value in merged.items() if value is not None}
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        part.write_text(json.dumps(progress), encoding="utf-8")
        part.replace(path)
    return progress


# Addresses home routers commonly have, for when the server's own address isn't known yet.
_USUAL_ROUTERS = tuple(
    f"192.168.{net}.1" for net in (0, 1, 2, 4, 8, 10, 31, 50, 68, 86, 88, 100, 178)
) + ("192.168.0.254", "192.168.1.254", "10.0.0.1", "10.0.0.138", "10.1.1.1", "172.16.0.1")
_LAN = tuple(ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


def _lan_address(text: str) -> ipaddress.IPv4Address | None:
    try:
        address = ipaddress.IPv4Address(text)
    except ValueError:
        return None
    return address if any(address in net for net in _LAN) else None


def _dns_address(reply: bytes, start: int) -> str | None:
    """The first IPv4 address in a DNS reply whose answers begin at start."""
    with contextlib.suppress(IndexError):
        for _ in range(int.from_bytes(reply[6:8], "big")):
            while reply[start] and reply[start] < 0xC0:
                start += reply[start] + 1
            start += 2 if reply[start] else 1
            kind, size = int.from_bytes(reply[start:start + 2], "big"), int.from_bytes(reply[start + 8:start + 10], "big")
            data = reply[start + 10:start + 10 + size]
            if kind == 1 and len(data) == 4:
                return socket.inet_ntoa(data)
            start += 10 + size
    return None


def _ask_routers(name: str, routers: set[str], port: int = 53, wait: float = 1.0) -> set[str]:
    """Asks every likely router at once which address the name has. Returns the home addresses they gave."""
    number = secrets.token_bytes(2)
    labels = b"".join(bytes([len(part)]) + part for part in name.encode("ascii").split(b"."))
    query = number + b"\1\0\0\1\0\0\0\0\0\0" + labels + b"\0\0\1\0\1"
    answers: set[str] = set()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        for router in routers:
            with contextlib.suppress(OSError):
                sock.sendto(query, (router, port))
        deadline = time.monotonic() + wait
        while (left := deadline - time.monotonic()) > 0:
            sock.settimeout(left)
            try:
                reply, (router, _) = sock.recvfrom(1500)
            except TimeoutError:
                break
            except OSError:  # one of the addresses refused, the others may still answer
                continue
            address = _dns_address(reply, len(query)) if router in routers and reply[:2] == number else None
            if address and _lan_address(address):
                answers.add(address)
    return answers


def _is_this_server(address: str, port: int, cert_file: Path) -> bool:
    """True when the program answering there holds this server's own certificate."""
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE  # it is compared with our own certificate instead
    try:
        own = cert_file.read_text(encoding="ascii")
        own = own[own.index("-----BEGIN CERTIFICATE-----"):own.index("-----END CERTIFICATE-----") + 25]
        with socket.create_connection((address, port), 2) as raw, context.wrap_socket(raw) as secure:
            return secure.getpeercert(True) == ssl.PEM_cert_to_DER_cert(own)
    except (OSError, ValueError):
        return False


def check_router_name(name: str, port: int, cert_file: Path, pc: str = "") -> dict[str, str]:
    """Whether the router sends devices that look for this server to the right place.

    "unknown" is not a no: some homes keep the name in another device, which can't be asked from here.
    """
    known = _lan_address(pc)
    near = {str(known).rsplit(".", 1)[0] + end for end in (".1", ".254")} if known else set()
    answers = sorted(_ask_routers(name, near | set(_USUAL_ROUTERS)))
    for address in answers:
        if _is_this_server(address, port, cert_file):
            return {"name": "ok", "address": address}
    if answers and pc not in answers:
        return {"name": "wrong", "address": answers[0]}
    return {"name": "unknown", "address": ""}


# An MQTT CONNECT with a name and no login, and the DISCONNECT that ends it.
_MQTT_HELLO = b"\x10\x1b\x00\x04MQTT\x04\x02\x00\x1e\x00\x0fdashboard-check"
_MQTT_BYE = b"\xe0\x00"


def _answers_mqtt(host: str, port: int, tls: bool) -> bool:
    """True when an MQTT service answers there. Refusing the hello is an answer too."""
    context = ssl.create_default_context()
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE  # only asks whether it answers; the certificate has its own check
    try:
        with (
            socket.create_connection((host, port), 2) as raw,
            context.wrap_socket(raw) if tls else contextlib.nullcontext(raw) as connection,
        ):
            connection.sendall(_MQTT_HELLO)
            answered = connection.recv(1) == b"\x20"
            with contextlib.suppress(OSError):
                connection.sendall(_MQTT_BYE)
            return answered
    except OSError:
        return False


class ServiceCheck:
    """Asks the message services whether they answer.

    The server only notes that they started, so one that stops later would still show as running.
    """

    def __init__(self, keep_seconds: float = 30) -> None:
        self._keep_seconds = keep_seconds  # each question leaves lines in the server's log, so a good answer is kept a while
        self._answered: dict[str, float] = {}

    def update(self, health: dict[str, Any], config: Any) -> None:
        """Marks services in the health report that don't answer as not running."""
        network, broker = config.network, config.broker
        own_host = "127.0.0.1" if network.bind_host in ("", "0.0.0.0", "::") else network.bind_host
        places = {
            "mqtt_backend_broker": (broker.host, broker.port, False),
            "mqtt_tls_proxy": (own_host, network.mqtt_tls_port, network.listener_mode == "local_tls"),
        }
        services = {service["name"]: service for service in health["services"]}
        for name, place in places.items():
            service = services.get(name)
            if not service or not service["running"] or time.monotonic() - self._answered.get(name, float("-inf")) < self._keep_seconds:
                continue
            if _answers_mqtt(*place):
                self._answered[name] = time.monotonic()
                continue
            self._answered.pop(name, None)
            service["running"] = False
            health["overall_ok"] = health["overall_ok"] and not service["required"]
            if name == "mqtt_backend_broker" and "mqtt_topic_bridge" in services:
                services["mqtt_topic_bridge"]["running"] = False  # it works through the broker


def _pairing_files() -> dict[str, Path] | None:
    """The pairing tool sits in /app in the container and at the top of the folder in a checkout."""
    root = Path(os.environ.get("ROBOROCK_SERVER_TOOL_DIR") or Path(__file__).resolve().parents[2])
    files = {
        "start_onboarding_gui.py": root / "start_onboarding_gui.py",
        "onboarding_shared.py": root / "onboarding_shared.py",
        "ui.html": root / "ui.html",
        "Start pairing.cmd": root / "pairing" / "Start pairing.cmd",
        "start-pairing.sh": root / "pairing" / "start-pairing.sh",
    }
    return files if all(path.is_file() for path in files.values()) else None


def pairing_kit_available() -> bool:
    return _pairing_files() is not None


def pairing_kit(address: str) -> bytes | None:
    """A zip of the pairing tool with this server's address filled in. It holds no password or key."""
    files = _pairing_files()
    if files is None:
        return None
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as kit:
        for name, path in files.items():
            text = path.read_text(encoding="utf-8").replace("\r\n", "\n")
            if name == "ui.html":
                text = text.replace('id="cfg-server"', f'id="cfg-server" value="{address}"', 1)
            if name.endswith(".cmd"):
                text = text.replace("\n", "\r\n")
            entry = zipfile.ZipInfo(f"Add a vacuum/{name}", date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3
            entry.external_attr = (0o755 if name.endswith(".sh") else 0o644) << 16
            kit.writestr(entry, text.encode("utf-8"))
    return buffer.getvalue()
