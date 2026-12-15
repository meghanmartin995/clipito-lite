"""Comprueba que `monitor.yml` termina en fallo con una caída, después de la issue."""

from __future__ import annotations

from pathlib import Path

WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "monitor.yml"


def test_last_step_fails_when_down():
    text = WORKFLOW.read_text(encoding="utf-8")
    update = text.index("name: Actualizar la issue Caída")
    fail = text.index("name: Fallar si hay una caída")
    assert update < fail
    last = text[fail:]
    assert "steps.check.outputs.down" in last
    assert '"$DOWN" = "true"' in last
    assert "::error::" in last and "exit 1" in last
    assert "name:" not in last.split("\n", 1)[1]


def _final_script():
    text = WORKFLOW.read_text(encoding="utf-8")
    block = text.split("name: Fallar si hay una caída", 1)[1]
    run_part = block.split("run: |\n", 1)[1]
    return "\n".join(line[10:] for line in run_part.splitlines())


def test_monitor_fails_after_updating_the_issue():
    import subprocess

    script = _final_script()
    down = subprocess.run(
        ["bash", "-c", script],
        env={"DOWN": "true"},
        capture_output=True,
        check=False,
        text=True,
    )
    assert down.returncode == 1 and "::error::" in down.stdout
    for value in ("false", ""):
        ok = subprocess.run(
            ["bash", "-c", script],
            env={"DOWN": value},
            capture_output=True,
            check=False,
            text=True,
        )
        assert ok.returncode == 0


def test_readme_shows_the_monitor_badge():
    readme = (WORKFLOW.parents[2] / "README.md").read_text(encoding="utf-8")
    head = "\n".join(readme.splitlines()[:5])
    base = (
        "https://github.com/meghanmartin995/clipito-lite/actions/workflows/monitor.yml"
    )
    assert f"[![Monitor]({base}/badge.svg?branch=main)]({base})" in head
