"""Configuración de despliegue: el CMD del Dockerfile y el Blueprint de Render."""

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


def test_api_cmd_trusts_only_render_proxy():
    lines = (ROOT / "api" / "Dockerfile").read_text().splitlines()
    cmds = [line for line in lines if line.startswith("CMD ")]
    assert len(cmds) == 1
    cmd = json.loads(cmds[0].removeprefix("CMD "))
    assert cmd[0] == "uvicorn"
    # La app de producción va envuelta por el middleware del proxy de Render.
    assert cmd[1] == "api.proxy:app"
    assert "--no-proxy-headers" in cmd
    assert "--proxy-headers" not in cmd
    assert not any(arg.startswith("--forwarded-allow-ips") for arg in cmd)


CONVERTER = "clipito-lite-gotenberg"
CONVERTER_URL = "https://clipito-lite-gotenberg.onrender.com"


def _blueprint_services() -> dict[str, str]:
    """Parte `render.yaml` sin comentarios en bloques por servicio."""
    text = (ROOT / "render.yaml").read_text()
    code = "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith("#")
    )
    chunks = re.split(r"^  - type:", code, flags=re.MULTILINE)[1:]
    services = {}
    for chunk in chunks:
        match = re.search(r"^\s+name:\s*(\S+)\s*$", chunk, re.MULTILINE)
        assert match, "servicio sin name"
        services[match.group(1)] = "  - type:" + chunk
    return services


def _env_vars(service: str) -> dict[str, str]:
    """Bloques por variable (desde cada `- key:`) del servicio."""
    body = _blueprint_services()[service]
    parts = re.split(r"^\s+- key:\s*", body, flags=re.MULTILINE)[1:]
    return {part.splitlines()[0].strip(): part for part in parts}


def _value(block: str) -> str:
    match = re.search(r"^\s+value:\s*\"?([^\"\n]+)\"?\s*$", block, re.MULTILINE)
    assert match, "variable sin value"
    return match.group(1).strip()


def test_blueprint_declares_api_and_converter():
    services = _blueprint_services()
    assert list(services) == ["clipito-lite-api", CONVERTER]
    body = services[CONVERTER]
    assert re.search(r"^\s+runtime:\s*image\s*$", body, re.MULTILINE)
    compose = (ROOT / "docker-compose.yml").read_text()
    tag = re.search(r"image:\s*gotenberg/gotenberg:(\S+)", compose)
    assert tag
    assert re.search(
        rf"^\s+url:\s*(?:docker\.io/)?gotenberg/gotenberg:{re.escape(tag.group(1))}\s*$",
        body,
        re.MULTILINE,
    )
    assert re.search(r"^\s+plan:\s*free\s*$", body, re.MULTILINE)
    assert re.search(r"^\s+region:\s*frankfurt\s*$", body, re.MULTILINE)
    assert re.search(r"^\s+healthCheckPath:\s*/health\s*$", body, re.MULTILINE)
    assert _value(_env_vars(CONVERTER)["PORT"]) == "3000"
    command = re.search(r"^\s+dockerCommand:\s*(.+)$", body, re.MULTILINE)
    assert command
    assert "--api-enable-basic-auth" in command.group(1).split()
    # La variante -libreoffice no trae Chromium: Gotenberg 9 rechaza sus opciones.
    assert tag.group(1).endswith("-libreoffice")
    assert not any(flag.startswith("--chromium") for flag in command.group(1).split())


def test_converter_needs_no_manual_secrets():
    converter = _env_vars(CONVERTER)
    api = _env_vars("clipito-lite-api")
    blocks = list(converter.values()) + [
        api[key] for key in ("GOTENBERG_URL", "GOTENBERG_USERNAME", "GOTENBERG_PASSWORD")
    ]
    assert len(blocks) == len(converter) + 3
    for block in blocks:
        assert "sync: false" not in block, block.splitlines()[0]


def test_converter_password_is_generated_and_shared():
    converter = _env_vars(CONVERTER)
    api = _env_vars("clipito-lite-api")
    password = converter["GOTENBERG_API_BASIC_AUTH_PASSWORD"]
    assert re.search(r"^\s+generateValue:\s*true\s*$", password, re.MULTILINE)
    copy = api["GOTENBERG_PASSWORD"]
    assert "fromService:" in copy
    assert re.search(r"^\s+type:\s*web\s*$", copy, re.MULTILINE)
    assert re.search(rf"^\s+name:\s*{CONVERTER}\s*$", copy, re.MULTILINE)
    assert re.search(
        r"^\s+envVarKey:\s*GOTENBERG_API_BASIC_AUTH_PASSWORD\s*$", copy, re.MULTILINE
    )
    assert _value(api["GOTENBERG_USERNAME"]) == _value(
        converter["GOTENBERG_API_BASIC_AUTH_USERNAME"]
    )
    assert _value(api["GOTENBERG_URL"]) == CONVERTER_URL


def _env_example() -> dict[str, str]:
    """Variables de `.env.example` con su valor (sin comentarios)."""
    pairs = {}
    for line in (ROOT / ".env.example").read_text().splitlines():
        if line and not line.startswith("#") and "=" in line:
            name, _, value = line.partition("=")
            pairs[name.strip()] = value.strip()
    return pairs


def test_convert_ip_limit_is_declared():
    api = _env_vars("clipito-lite-api")
    assert "CONVERT_LIMIT_PER_IP" in api
    assert int(_value(api["CONVERT_LIMIT_PER_IP"])) >= 1
    assert "sync: false" not in api["CONVERT_LIMIT_PER_IP"]
    assert "CONVERT_LIMIT_PER_IP" in _env_example()


def _expand_field(field: str, low: int, high: int) -> set[int]:
    values: set[int] = set()
    for part in field.split(","):
        base, _, step = part.partition("/")
        if base == "*":
            start, end = low, high
        elif "-" in base:
            start, end = (int(n) for n in base.split("-"))
        else:
            start = end = int(base)
        values.update(range(start, end + 1, int(step) if step else 1))
    return values


def _crons(name: str) -> list[str]:
    text = (ROOT / ".github" / "workflows" / name).read_text()
    code = "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith("#")
    )
    return re.findall(r"cron:\s*[\"']([^\"']+)[\"']", code)


def test_monitor_keeps_the_api_awake_22_hours_and_lets_it_sleep_at_night():
    frequent, monthly = _crons("monitor.yml")
    minutes, hours, *rest = frequent.split()
    assert minutes == "*/5"
    assert rest == ["*", "*", "*"]
    assert _expand_field(minutes, 0, 59) == set(range(0, 60, 5))
    # Duerme de 03:00 a 04:59 UTC: 22 horas de comprobaciones.
    assert _expand_field(hours, 0, 23) == set(range(24)) - {3, 4}
    # El día 1 de cada mes, las cuentas de horas.
    assert monthly == "30 6 1 * *"


def test_monitor_budget_fits_in_the_free_hours():
    # 05:00 a 02:55 UTC más 15 minutos hasta que Render la duerme: 22 h 10 min al día.
    awake_minutes = (24 - 2) * 60 + 10
    month = 31 * awake_minutes / 60
    assert month == pytest.approx(687.2, abs=0.1)
    assert 750 - month > 60


def test_db_expiry_warns_seven_days_before_the_free_database_expires():
    text = (ROOT / ".github" / "workflows" / "db-expiry.yml").read_text()
    assert _crons("db-expiry.yml") == ["15 7 * * *"]
    assert 'DB_CREATED_ON: "2026-12-15"' in text
    assert 'EXPIRES_AFTER_DAYS: "30"' in text
    assert 'GRACE_DAYS: "14"' in text
    assert 'WARN_DAYS: "7"' in text
    assert '--title "Caduca la base de datos"' in text
    assert 'select(.title == "Caduca la base de datos")' in text
    perms = re.search(r"^permissions:\n((?:[ \t]+\S.*\n)+)", text, re.MULTILINE).group(1)
    assert [line.strip() for line in perms.splitlines()] == ["issues: write"]
    assert "secrets." not in text


def test_prod_check_runs_weekly_and_by_hand_without_secrets():
    text = (ROOT / ".github" / "workflows" / "prod-check.yml").read_text()
    assert _crons("prod-check.yml") == ["30 7 * * 1"]
    assert "workflow_dispatch:" in text
    assert "python scripts/prod_check.py" in text
    assert "secrets." not in text

