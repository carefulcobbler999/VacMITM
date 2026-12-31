from datetime import datetime, timedelta, timezone
from pathlib import Path
import logging
import subprocess

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.x509.oid import NameOID
import pytest
from roborock_local_server.__main__ import main
from roborock_local_server.certs import CertificateManager
from roborock_local_server.config import load_config, resolve_paths
from roborock_local_server.server import ReleaseSupervisor
from roborock_local_server.standalone_admin import _certificate_from


def _write_certificate(
    cert_path: Path,
    *,
    common_name: str,
    san_names: list[str],
    days: float = 30,
    key_path: Path | None = None,
    key: ec.EllipticCurvePrivateKey | None = None,
) -> None:
    private_key = key or rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(timezone.utc)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)]))
        .issuer_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, common_name)]))
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName(name) for name in san_names]), critical=False)
        .sign(private_key=private_key, algorithm=hashes.SHA256())
    )
    cert_path.write_bytes(certificate.public_bytes(encoding=serialization.Encoding.PEM))
    if key_path is not None:
        key_path.write_bytes(private_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))


def test_certificate_manager_passes_actalis_eab_to_register_account(tmp_path: Path) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "actalis"
acme_eab_kid_file = "secrets/acme_eab_kid"
acme_eab_hmac_key_file = "secrets/acme_eab_hmac_key"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cloudflare_token_file.parent.mkdir(parents=True, exist_ok=True)
    paths.cloudflare_token_file.write_text("cloudflare-token", encoding="utf-8")
    paths.acme_eab_kid_file.parent.mkdir(parents=True, exist_ok=True)
    paths.acme_eab_kid_file.write_text("kid-123", encoding="utf-8")
    paths.acme_eab_hmac_key_file.write_text("hmac-456", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)
    calls: list[list[str]] = []

    def fake_run_acme(args: list[str]) -> None:
        calls.append(list(args))
        if "--install-cert" in args:
            paths.cert_file.parent.mkdir(parents=True, exist_ok=True)
            paths.key_file.parent.mkdir(parents=True, exist_ok=True)
            paths.cert_file.write_text("cert", encoding="utf-8")
            paths.key_file.write_text("key", encoding="utf-8")

    manager._run_acme = fake_run_acme  # type: ignore[method-assign]
    manager._provision_or_renew()

    assert calls[0] == [
        "--register-account",
        "-m",
        "acme@example.com",
        "--eab-kid",
        "kid-123",
        "--eab-hmac-key",
        "hmac-456",
    ]
    assert calls[1] == [
        "--issue",
        "--dns",
        "dns_cf",
        "-d",
        "api-roborock.example.com",
        "--keylength",
        "2048",
    ]
    assert calls[2][:3] == ["--install-cert", "-d", "api-roborock.example.com"]


def test_certificate_manager_rejects_missing_actalis_eab_files(tmp_path: Path) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "actalis"
acme_eab_kid_file = "secrets/acme_eab_kid"
acme_eab_hmac_key_file = "secrets/acme_eab_hmac_key"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cloudflare_token_file.parent.mkdir(parents=True, exist_ok=True)
    paths.cloudflare_token_file.write_text("cloudflare-token", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)

    try:
        manager._provision_or_renew()
    except RuntimeError as exc:
        assert "Actalis ACME requires EAB credentials" in str(exc)
    else:
        raise AssertionError("Expected RuntimeError for missing Actalis EAB files")


def test_zerossl_certificate_has_the_two_names_devices_use_and_no_wildcard(tmp_path: Path) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "zerossl"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cloudflare_token_file.parent.mkdir(parents=True, exist_ok=True)
    paths.cloudflare_token_file.write_text("cloudflare-token", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)
    calls: list[list[str]] = []

    def fake_run_acme(args: list[str]) -> None:
        calls.append(list(args))
        if "--install-cert" in args:
            paths.cert_file.parent.mkdir(parents=True, exist_ok=True)
            paths.key_file.parent.mkdir(parents=True, exist_ok=True)
            paths.cert_file.write_text("cert", encoding="utf-8")
            paths.key_file.write_text("key", encoding="utf-8")

    manager._run_acme = fake_run_acme  # type: ignore[method-assign]
    manager._provision_or_renew()

    assert calls[1] == [
        "--issue",
        "--dns",
        "dns_cf",
        "-d",
        "api-roborock.example.com",
        "-d",
        "roborock.example.com",
        "--keylength",
        "2048",
    ]
    assert calls[2][:3] == ["--install-cert", "-d", "api-roborock.example.com"]


def test_run_acme_redacts_eab_credentials_in_logs_and_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "actalis"
acme_eab_kid = "kid-123"
acme_eab_hmac_key = "hmac-456"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cloudflare_token_file.parent.mkdir(parents=True, exist_ok=True)
    paths.cloudflare_token_file.write_text("cloudflare-token", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)

    def fake_run(*args: object, **kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(
            args=args[0],
            returncode=1,
            stdout="failed with kid-123 hmac-456 and cloudflare-token",
        )

    monkeypatch.setattr("roborock_local_server.certs.ACME_SH_PATH", tmp_path / "acme.sh")
    (tmp_path / "acme.sh").write_text("#!/bin/sh\n", encoding="utf-8")
    monkeypatch.setattr("roborock_local_server.certs.subprocess.run", fake_run)

    with caplog.at_level(logging.INFO, logger="roborock_local_server.certs"):
        with pytest.raises(RuntimeError) as excinfo:
            manager._run_acme(
                [
                    "--register-account",
                    "-m",
                    "acme@example.com",
                    "--eab-kid",
                    "kid-123",
                    "--eab-hmac-key",
                    "hmac-456",
                ]
            )

    combined_logs = "\n".join(caplog.messages)
    assert "kid-123" not in combined_logs
    assert "hmac-456" not in combined_logs
    assert "cloudflare-token" not in combined_logs
    assert "<redacted>" in combined_logs
    assert "kid-123" not in str(excinfo.value)
    assert "hmac-456" not in str(excinfo.value)


def test_run_acme_treats_renew_skip_as_success(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "zerossl"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cloudflare_token_file.parent.mkdir(parents=True, exist_ok=True)
    paths.cloudflare_token_file.write_text("cloudflare-token", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)

    def fake_run(*args: object, **kwargs: object) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(
            args=args[0],
            returncode=2,
            stdout="Skipping. Next renewal time is: 2026-08-13T08:35:28Z",
        )

    monkeypatch.setattr("roborock_local_server.certs.ACME_SH_PATH", tmp_path / "acme.sh")
    (tmp_path / "acme.sh").write_text("#!/bin/sh\n", encoding="utf-8")
    monkeypatch.setattr("roborock_local_server.certs.subprocess.run", fake_run)

    with caplog.at_level(logging.INFO, logger="roborock_local_server.certs"):
        manager._run_acme(["--issue", "-d", "example.com"])

    assert "ACME command skipped because certificate renewal is not due" in caplog.text


def test_certificate_manager_refreshes_when_cert_domains_do_not_match_config(tmp_path: Path) -> None:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        """
[network]
stack_fqdn = "api-roborock.example.com"

[broker]
mode = "embedded"

[storage]
data_dir = "data"

[tls]
mode = "cloudflare_acme"
base_domain = "example.com"
email = "acme@example.com"
cloudflare_token_file = "secrets/cloudflare_token"
acme_server = "actalis"
acme_eab_kid = "kid-123"
acme_eab_hmac_key = "hmac-456"

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
        """.strip(),
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.cert_file.parent.mkdir(parents=True, exist_ok=True)
    paths.key_file.parent.mkdir(parents=True, exist_ok=True)
    _write_certificate(paths.cert_file, common_name="example.com", san_names=["example.com", "*.example.com"])
    paths.key_file.write_text("key", encoding="utf-8")
    manager = CertificateManager(config=config, paths=paths)
    called = {"value": False}

    def fake_provision() -> None:
        called["value"] = True

    manager._provision_or_renew = fake_provision  # type: ignore[method-assign]

    assert manager.ensure_certificate() is True
    assert called["value"] is True


def _manager(tmp_path: Path, tls: str, name: str = "api-home.duckdns.org") -> CertificateManager:
    config_file = tmp_path / "config.toml"
    config_file.write_text(
        f"""
[network]
stack_fqdn = "{name}"

[storage]
data_dir = "data"

[tls]
{tls}

[admin]
password_hash = "pbkdf2_sha256$600000$abc$def"
session_secret = "abcdefghijklmnopqrstuvwxyz123456"
protocol_login_email = "user@example.com"
protocol_login_pin_hash = "pbkdf2_sha256$600000$ghi$jkl"
""",
        encoding="utf-8",
    )
    config = load_config(config_file)
    paths = resolve_paths(config_file, config)
    paths.certs_dir.mkdir(parents=True)
    for token_file in (paths.duckdns_token_file, paths.dynv6_token_file, paths.cloudflare_token_file):
        token_file.parent.mkdir(parents=True, exist_ok=True)
        token_file.write_text("dns-token\n", encoding="utf-8")
    return CertificateManager(config=config, paths=paths)


DUCKDNS = 'mode = "duckdns_acme"\nemail = "me@example.com"\nduckdns_token_file = "secrets/duckdns_token"'
DYNV6 = 'mode = "dynv6_acme"\nemail = "me@example.com"\ndynv6_token_file = "secrets/dynv6_token"'
ACTALIS = '\nacme_server = "actalis"\nacme_eab_kid = "kid-123"\nacme_eab_hmac_key = "hmac-456"'


def test_duckdns_asks_for_the_servers_name_with_its_own_token(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    manager = _manager(tmp_path, DUCKDNS)
    calls: list[tuple[list[str], dict[str, str]]] = []

    def fake_run(command: list[str], *, env: dict[str, str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        calls.append((command, env))
        if "--install-cert" in command:
            manager.paths.cert_file.write_text("cert", encoding="utf-8")
            manager.paths.key_file.write_text("key", encoding="utf-8")
        return subprocess.CompletedProcess(args=command, returncode=0, stdout="used dns-token")

    monkeypatch.delenv("CF_Token", raising=False)
    monkeypatch.setattr("roborock_local_server.certs.ACME_SH_PATH", tmp_path / "acme.sh")
    (tmp_path / "acme.sh").write_text("#!/bin/sh\n", encoding="utf-8")
    monkeypatch.setattr("roborock_local_server.certs.subprocess.run", fake_run)
    with caplog.at_level(logging.INFO, logger="roborock_local_server.certs"):
        assert manager.ensure_certificate() is True

    issue, env = calls[1]
    assert issue[1:8] == ["--issue", "--dns", "dns_duckdns", "-d", "api-home.duckdns.org", "--keylength", "2048"]
    assert "--force" not in issue
    assert env["DuckDNS_Token"] == "dns-token" and "CF_Token" not in env
    assert "dns-token" not in caplog.text


def test_dynv6_certificate_also_has_the_name_the_camera_looks_for(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture) -> None:
    manager = _manager(tmp_path, DYNV6, "api-r.k7wq.v6.army")
    calls: list[tuple[list[str], dict[str, str]]] = []

    def fake_run(command: list[str], *, env: dict[str, str], **_kwargs: object) -> subprocess.CompletedProcess[str]:
        calls.append((command, env))
        if "--install-cert" in command:
            _write_certificate(manager.paths.cert_file, common_name="x", san_names=["api-r.k7wq.v6.army", "r.k7wq.v6.army"], days=80, key_path=manager.paths.key_file)
        return subprocess.CompletedProcess(args=command, returncode=0, stdout="used dns-token")

    monkeypatch.setattr("roborock_local_server.certs.ACME_SH_PATH", tmp_path)
    monkeypatch.setattr("roborock_local_server.certs.subprocess.run", fake_run)
    with caplog.at_level(logging.INFO, logger="roborock_local_server.certs"):
        assert manager.ensure_certificate() is True
        assert manager.ensure_certificate() is False

    issue, env = calls[1]
    assert issue[1:10] == ["--issue", "--dns", "dns_dynv6", "-d", "api-r.k7wq.v6.army", "-d", "r.k7wq.v6.army", "--keylength", "2048"]
    assert env["DYNV6_TOKEN"] == "dns-token"
    assert "dns-token" not in caplog.text
    (tmp_path / "older").mkdir()
    manager = _manager(tmp_path / "older", DYNV6 + ACTALIS, "api-r.k7wq.v6.army")
    assert manager._certificate_domains()[1] == ["api-r.k7wq.v6.army"]  # Actalis gives one name


def test_acme_failure_says_why_without_the_token(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = _manager(tmp_path, DUCKDNS)
    output = "[Fri Dec 25 06:00:00 UTC 2026] Error adding TXT record, response=KO dns-token\n[Fri Dec 25 06:00:00 UTC 2026] Please add '--debug' or '--log' to see more information.\n[Fri Dec 25 06:00:00 UTC 2026] See: https://example.com/help"
    monkeypatch.setattr("roborock_local_server.certs.ACME_SH_PATH", tmp_path)
    monkeypatch.setattr("roborock_local_server.certs.subprocess.run", lambda command, **_kwargs: subprocess.CompletedProcess(args=command, returncode=1, stdout=output))
    with pytest.raises(RuntimeError) as failure:
        manager.ensure_certificate()
    assert str(failure.value).splitlines()[-1] == "Error adding TXT record, response=KO <redacted>"

    output = '[Wed Dec 30 19:44:50 UTC 2026] Account registration error: {\n   "type": "urn:ietf:params:acme:error:unauthorized",\n   "detail": "the key is not known",\n   "status": 403\n}'
    with pytest.raises(RuntimeError) as failure:
        manager.ensure_certificate()
    assert str(failure.value).splitlines()[-1] == "the key is not known"


def test_switching_to_another_certificate_maker_renews_at_once(tmp_path: Path) -> None:
    manager = _manager(tmp_path, DUCKDNS + ACTALIS)
    # Valid and for the right name, but not from Actalis.
    _write_certificate(manager.paths.cert_file, common_name="ZeroSSL", san_names=["api-home.duckdns.org"], days=80)
    manager.paths.key_file.write_text("key", encoding="utf-8")
    calls: list[list[str]] = []
    manager._run_acme = lambda args: calls.append(list(args))  # type: ignore[method-assign]
    assert manager.ensure_certificate() is True
    assert calls[1][-1] == "--force"

    # Once it is from Actalis, it stays until it's due.
    _write_certificate(manager.paths.cert_file, common_name="Actalis Domain Validated", san_names=["api-home.duckdns.org"], days=80)
    assert manager.ensure_certificate() is False


def test_lets_encrypt_needs_no_email_and_replaces_another_makers_certificate(tmp_path: Path) -> None:
    manager = _manager(tmp_path, DYNV6.replace("me@example.com", "") + '\nacme_server = "letsencrypt"', "api-r.k7wq.v6.army")
    names = ["api-r.k7wq.v6.army", "r.k7wq.v6.army"]
    assert manager._certificate_domains()[1] == names
    _write_certificate(manager.paths.cert_file, common_name="ZeroSSL", san_names=names, days=80)
    manager.paths.key_file.write_text("key", encoding="utf-8")
    calls: list[list[str]] = []
    manager._run_acme = lambda args: calls.append(list(args))  # type: ignore[method-assign]
    assert manager.ensure_certificate() is True
    assert calls[0] == ["--register-account"] and calls[1][-1] == "--force"
    _write_certificate(manager.paths.cert_file, common_name="Let's Encrypt", san_names=names, days=80)
    assert manager.ensure_certificate() is False
    with pytest.raises(ValueError, match="email"):
        _manager(tmp_path, DUCKDNS.replace("me@example.com", ""))


def test_check_certificate_says_what_is_wrong_in_plain_words(tmp_path: Path) -> None:
    provided = 'mode = "provided"\ncert_file = "data/certs/fullchain.pem"\nkey_file = "data/certs/privkey.pem"'
    manager = _manager(tmp_path, provided, "api-rr.example.com")
    cert, key = manager.paths.cert_file, manager.paths.key_file
    with pytest.raises(RuntimeError, match="missing or can't be read"):
        manager.check_certificate()
    _write_certificate(cert, common_name="x", san_names=["*.example.com"], key_path=key)
    assert manager.check_certificate() > datetime.now(timezone.utc)
    _write_certificate(cert, common_name="x", san_names=["example.com"], key_path=key)
    with pytest.raises(RuntimeError, match="isn't for api-rr.example.com"):
        manager.check_certificate()
    _write_certificate(cert, common_name="x", san_names=["api-rr.example.com"], days=-0.5, key_path=key)
    with pytest.raises(RuntimeError, match="ended on"):
        manager.check_certificate()
    _write_certificate(cert, common_name="x", san_names=["api-rr.example.com"])  # the key is still the previous one's
    with pytest.raises(RuntimeError, match="private key doesn't belong"):
        manager.check_certificate()


def test_certificate_command_checks_and_stops(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    manager = _manager(tmp_path, 'mode = "provided"\ncert_file = "data/certs/fullchain.pem"\nkey_file = "data/certs/privkey.pem"')
    monkeypatch.setattr("sys.argv", ["roborock-local-server", "certificate", "--config", str(tmp_path / "config.toml")])
    with pytest.raises(SystemExit, match="^FAILED: "):
        main()
    _write_certificate(manager.paths.cert_file, common_name="x", san_names=["api-home.duckdns.org"], key_path=manager.paths.key_file)
    assert main() == 0
    assert "OK. Valid until " in capsys.readouterr().out


def test_server_starts_with_the_old_certificate_when_renewal_fails(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = _manager(tmp_path, DUCKDNS)
    supervisor = ReleaseSupervisor.__new__(ReleaseSupervisor)
    supervisor.config, supervisor.certificate_manager, supervisor.root_logger = manager.config, manager, logging.getLogger("test")

    def fail() -> None:
        raise RuntimeError("DuckDNS is down")

    monkeypatch.setattr(manager, "_provision_or_renew", fail)
    with pytest.raises(RuntimeError, match="DuckDNS is down"):  # nothing to start with
        supervisor._first_certificate()
    _write_certificate(manager.paths.cert_file, common_name="x", san_names=["api-home.duckdns.org"], days=5, key_path=manager.paths.key_file)
    supervisor._first_certificate()


@pytest.mark.parametrize(
    ("tls", "name", "source"),
    [
        (DUCKDNS, "api-home.duckdns.org", "duckdns"),
        (DYNV6, "api-r.k7wq.v6.army", "dynv6"),
        ('mode = "cloudflare_acme"\nbase_domain = "example.com"\nemail = "me@example.com"\ncloudflare_token_file = "secrets/cloudflare_token"', "api-rr.example.com", "cloudflare"),
        ('mode = "provided"\ncert_file = "data/certs/fullchain.pem"\nkey_file = "data/certs/privkey.pem"', "api-rr.tail123.ts.net", "tailscale"),
        ('mode = "provided"\ncert_file = "data/certs/fullchain.pem"\nkey_file = "data/certs/privkey.pem"', "api-rr.example.com", "files"),
        ('mode = "provided"\ncert_file = "/ssl/fullchain.pem"\nkey_file = "/ssl/privkey.pem"', "api-rr.example.com", "other"),
    ],
)
def test_dashboard_learns_where_the_certificate_comes_from(tmp_path: Path, tls: str, name: str, source: str) -> None:
    manager = _manager(tmp_path, tls, name)
    assert _certificate_from(manager.config, manager.paths) == source


def test_duckdns_needs_a_duckdns_name_and_a_token_file(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="ends in .duckdns.org"):
        _manager(tmp_path, DUCKDNS, "api-rr.example.com")
    with pytest.raises(ValueError, match="tls.duckdns_token_file is required"):
        _manager(tmp_path, 'mode = "duckdns_acme"\nemail = "me@example.com"')
