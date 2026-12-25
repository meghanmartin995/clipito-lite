"""Tests de `scripts/publish.py`: un repositorio git de prueba y la web, la API y GitHub como dobles."""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import publish

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")


class History:
    """Un repositorio donde cada commit toca un fichero."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._git("init", "-q", "-b", "main")
        self.start = self.commit("README.md")

    def _git(self, *args: str) -> str:
        identity = ("-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false")
        return subprocess.run(["git", *identity, *args], cwd=self.path, capture_output=True, text=True, check=True).stdout.strip()

    def commit(self, name: str) -> str:
        file = self.path / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text((file.read_text() if file.exists() else "") + "x\n")
        self._git("add", "-A")
        self._git("commit", "-q", "-m", name)
        return self._git("rev-parse", "HEAD")

    def go_to(self, commit: str) -> None:
        self._git("checkout", "-q", commit)


@pytest.fixture
def history(tmp_path):
    return History(tmp_path)


def fake(live=None, api=None, states=None, csp=True):
    """`live` y `api`: el commit que dice cada uno, o una lista con uno por llamada."""
    asked = []

    def turn(value):
        return (value.pop(0) if len(value) > 1 else value[0]) if isinstance(value, list) else value

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/version.json"):
            commit = turn(live)
            return httpx.Response(200, json={"commit": commit}) if commit else httpx.Response(404)
        if url.endswith("/app/"):
            return httpx.Response(200, headers={"content-security-policy": "default-src 'self'"} if csp else {})
        if url.endswith("/healthz/details"):
            return httpx.Response(200, json={"commit": turn(api)})
        sha = re.search(r"/commits/([0-9a-f]{40})/status$", url).group(1)
        asked.append(sha)
        found = [{"context": "real-contracts", "state": states[sha]}] if states and sha in states else []
        return httpx.Response(200, json={"statuses": [{"context": "other", "state": "success"}, *found]})

    client = httpx.Client(transport=httpx.MockTransport(handler))
    client.asked = asked
    return client


def plan(history, **kwargs):
    return publish.plan(fake(**kwargs), publish.Repo(str(history.path)))


@pytest.mark.parametrize("name", ["docs/x.md", "api/main.py", "web/src/fill/a.test.js", "web/src/pdf/__fixtures__/a.pdf", "web/Dockerfile"])
def test_nothing_the_site_is_built_from_changed(history, name):
    history.commit(name)
    assert plan(history, live=history.start)[0] is False


@pytest.mark.parametrize("name", ["web/landing/landing.js", "web/public/a.png", "netlify.toml"])
def test_other_parts_of_the_site_are_published_without_the_contracts(history, name):
    history.commit(name)
    assert plan(history, live=history.start)[0] is True


@pytest.mark.parametrize("name", ["web/src/fill/a.js", "web/src/sign/a.js", "web/src/pdf/a.js", "web/src/prototype/app.js", "web/package-lock.json", "shared/tools.json"])
def test_filling_or_signing_needs_the_contracts(history, name):
    head = history.commit(name)
    with pytest.raises(publish.Refused, match="contratos reales"):
        plan(history, live=history.start)
    with pytest.raises(publish.Refused):
        plan(history, live=history.start, states={head: "failure"})
    assert plan(history, live=history.start, states={head: "success"})[0] is True


def test_the_contracts_of_an_earlier_commit_count_only_with_the_same_code(history):
    tested = history.commit("web/src/fill/a.js")
    history.commit("docs/x.md")
    assert plan(history, live=history.start, states={tested: "success"})[0] is True
    history.commit("web/src/sign/b.js")
    with pytest.raises(publish.Refused):
        plan(history, live=history.start, states={tested: "success"})


def test_the_latest_run_with_the_same_code_decides(history):
    first = history.commit("web/src/fill/a.js")
    second = history.commit("docs/x.md")
    with pytest.raises(publish.Refused):
        plan(history, live=history.start, states={first: "success", second: "failure"})


def test_a_site_without_a_version_or_with_an_unknown_one_needs_the_contracts(history):
    head = history.commit("web/landing/landing.js")
    for live in (None, "f" * 40):
        with pytest.raises(publish.Refused):
            plan(history, live=live)
        assert plan(history, live=live, states={head: "success"})[0] is True


def test_an_older_commit_never_replaces_a_newer_site(history):
    old = history.commit("web/landing/a.js")
    new = history.commit("web/landing/b.js")
    history.go_to(old)
    assert plan(history, live=new)[0] is False


def check(history, site=True, **kwargs):
    waits = []
    return publish.check(fake(**kwargs), publish.Repo(str(history.path)), site, seconds=30, sleep=waits.append), waits


def test_check_waits_for_the_site_and_the_api(history):
    head = history.commit("api/main.py")
    problems, waits = check(history, live=[history.start, head], api=[history.start, history.start, head])
    assert problems == []
    assert len(waits) == 3


def test_check_says_what_is_old(history):
    history.commit("api/main.py")
    problems, _ = check(history, live=history.start, api=history.start)
    assert [p.split(" sirve ")[0] for p in problems] == ["la web", "la API"]
    assert len(check(history, site=False, live=None, api=history.start)[0]) == 1


def test_check_accepts_an_api_with_the_same_code_or_a_newer_one(history):
    head = history.commit("web/landing/a.js")
    assert check(history, live=head, api=history.start)[0] == []
    newer = history.commit("api/main.py")
    history.go_to(head)
    assert check(history, live=head, api=newer)[0] == []


def test_check_wants_the_headers_and_a_commit(history):
    head = history.commit("web/landing/a.js")
    assert "netlify.toml" in check(history, live=head, api=head, csp=False)[0][0]
    assert "no dice su commit" in check(history, live=head, api="unknown")[0][0]


def test_only_main_publishes_after_every_job_and_the_key_reaches_one_step():
    job = WORKFLOW.split("\n  publish:\n", 1)[1]
    assert "if: github.event_name == 'push' && github.ref == 'refs/heads/main'" in job
    assert "needs: [web, api, docker, e2e]" in job
    assert "name: production" in job
    assert WORKFLOW.count("secrets.NETLIFY_AUTH_TOKEN") == 1
    step = next(s for s in job.split("      - name: ") if "secrets.NETLIFY_AUTH_TOKEN" in s)
    assert step.startswith("Publish\n")
    assert re.search(r"netlify-cli@\d+\.\d+\.\d+ ", step)
