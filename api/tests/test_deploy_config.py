"""Configuración de despliegue: el CMD del Dockerfile y el Blueprint de Render."""

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_api_cmd_trusts_proxy_headers():
    lines = (ROOT / "api" / "Dockerfile").read_text().splitlines()
    cmds = [line for line in lines if line.startswith("CMD ")]
    assert len(cmds) == 1
    cmd = json.loads(cmds[0].removeprefix("CMD "))
    assert cmd[0] == "uvicorn"
    assert "--proxy-headers" in cmd
    assert "--forwarded-allow-ips=*" in cmd


def test_blueprint_declares_only_the_api():
    text = (ROOT / "render.yaml").read_text()
    code = "\n".join(
        line for line in text.splitlines() if not line.lstrip().startswith("#")
    )
    names = re.findall(r"^\s*(?:-\s+)?name:\s*(\S+)\s*$", code, re.MULTILINE)
    assert names == ["clipito-lite-api"]
    assert "gotenberg/gotenberg" not in code
    assert "GOTENBERG_API_BASIC_AUTH" not in code
    # Las variables del cliente del conversor siguen en la API, como secretos.
    for key in ("GOTENBERG_URL", "GOTENBERG_USERNAME", "GOTENBERG_PASSWORD"):
        assert re.search(rf"- key: {key}\n\s+sync: false", code), (
            f"{key} sin sync: false"
        )
