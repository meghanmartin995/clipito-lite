"""La comprobación de `monitor.yml` tras la noche: espera a la API y no da una caída si no llega."""

from __future__ import annotations

import os
import stat
import subprocess
from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "monitor.yml"
API = "https://api.example/healthz"
WEB = "https://web.example"
APP = "https://web.example/app/"


def _check_script() -> str:
    """El `run` del paso `id: check`, sin la sangría del YAML (10 espacios)."""
    text = WORKFLOW.read_text(encoding="utf-8")
    block = text.split("id: check", 1)[1].split("run: |\n", 1)[1]
    block = block.split("\n      - name:", 1)[0]
    return "\n".join(line[10:] for line in block.splitlines())


def _stub(folder: Path, name: str, body: str) -> None:
    path = folder / name
    path.write_text(f"#!/bin/bash\n{body}\n", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


def run_check(tmp_path: Path, hhmm: str, api_up: bool, event: str = "schedule") -> tuple[dict, str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    # curl: escribe el cuerpo, devuelve el código y apunta su --max-time.
    _stub(
        bin_dir,
        "curl",
        f"""
out=""; url=""; max=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2;;
    -w) shift 2;;
    --max-time) max="$2"; shift 2;;
    -*) shift;;
    *) url="$1"; shift;;
  esac
done
echo "$url $max" >> "{tmp_path}/calls.txt"
if [ "$url" = "{API}" ] && [ "{str(api_up).lower()}" != "true" ]; then
  echo "timeout" >&2; exit 28
fi
echo '{{"status":"ok"}}' > "$out"
printf 200
""",
    )
    _stub(bin_dir, "sleep", "exit 0")
    _stub(bin_dir, "date", f'if [ "$*" = "-u +%H%M" ]; then echo {hhmm}; else /bin/date "$@"; fi')
    output = tmp_path / "output.txt"
    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "RUNNER_TEMP": str(tmp_path),
        "GITHUB_OUTPUT": str(output),
        "GITHUB_EVENT_NAME": event,
        "API_URL": API,
        "WEB_URL": WEB,
        "APP_URL": APP,
    }
    subprocess.run(["bash", "-c", _check_script()], env=env, check=True, capture_output=True)
    outputs = dict(line.split("=", 1) for line in output.read_text().split())
    return outputs, (tmp_path / "table.md").read_text()


def test_first_check_after_the_night_waits_longer_and_does_not_open_an_issue(tmp_path):
    outputs, table = run_check(tmp_path, "0502", api_up=False)
    assert outputs["down"] == "false"
    assert "despertando" in table
    calls = (tmp_path / "calls.txt").read_text().splitlines()
    assert calls.count(f"{API} 120") == 2
    assert f"{WEB} 60" in calls


def test_a_failure_later_in_the_day_is_an_outage(tmp_path):
    outputs, table = run_check(tmp_path, "0530", api_up=False)
    assert outputs["down"] == "true"
    assert "caída" in table
    assert f"{API} 60" in (tmp_path / "calls.txt").read_text()


def test_a_manual_run_at_five_is_not_the_wake_up(tmp_path):
    outputs, _ = run_check(tmp_path, "0502", api_up=False, event="workflow_dispatch")
    assert outputs["down"] == "true"


def test_an_api_that_answers_is_fine_at_any_time(tmp_path):
    outputs, table = run_check(tmp_path, "0501", api_up=True)
    assert outputs["down"] == "false"
    assert table.count("| bien |") == 3
