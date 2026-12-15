"""Topes de tamaño de `/api/ask` y `/api/guard`: 422 por campo y 413 por cuerpo (#90)."""

import json

import pytest
from fastapi.testclient import TestClient

from api.ask import router as ask_router
from api.ask.application import AskAnswer
from api.ask.wiring import get_answer_ask
from api.guards import router as guard_router
from api.main import create_app

HEADERS = {"X-Client-Id": "client-1"}


class FakeAnswerAsk:
    def __init__(self) -> None:
        self.commands = []

    def answer(self, command):
        self.commands.append(command)
        return AskAnswer(blocked=False, message=None, tool_calls=[])


@pytest.fixture
def ask():
    fake = FakeAnswerAsk()
    app = create_app()
    app.dependency_overrides[get_answer_ask] = lambda: fake
    return TestClient(app), fake


def body(**extra):
    return {"request": "rellénalo", "page_count": 1, **extra}


def test_ask_accepts_fields_at_their_limit(ask):
    client, fake = ask
    text = "x" * ask_router.MAX_TEXT_CHARS
    response = client.post("/api/ask", json=body(page_text=text), headers=HEADERS)
    assert response.status_code == 200
    count = ask_router.MAX_PAGES
    pages = [{"page": n, "text": "x"} for n in range(1, count + 1)]
    response = client.post(
        "/api/ask",
        json={**body(pages=pages, current_page=1), "page_count": count},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert len(fake.commands) == 2


@pytest.mark.parametrize(
    "extra",
    [
        {"page_text": "x" * (ask_router.MAX_TEXT_CHARS + 1)},
        {"pages": [{"page": 1, "text": "x" * (ask_router.MAX_TEXT_CHARS + 1)}]},
        {"pages": [{"page": 1, "text": ""}] * (ask_router.MAX_PAGES + 1)},
    ],
    ids=["page_text", "pages-text", "pages"],
)
def test_ask_rejects_oversized_fields(ask, extra):
    client, fake = ask
    response = client.post("/api/ask", json=body(**extra), headers=HEADERS)
    assert response.status_code == 422
    assert fake.commands == []


def test_guard_rejects_long_request():
    client = TestClient(create_app())
    too_long = "x" * (guard_router.MAX_REQUEST_CHARS + 1)
    assert client.post("/api/guard", json={"request": too_long}).status_code == 422


def _oversized(limit: int) -> bytes:
    return json.dumps(body(page_text="x" * limit)).encode()


@pytest.mark.parametrize(
    ("path", "limit"),
    [
        ("/api/ask", ask_router.MAX_BODY_BYTES),
        ("/api/guard", guard_router.MAX_BODY_BYTES),
    ],
)
def test_declared_body_over_limit_is_413(ask, path, limit):
    client, fake = ask
    content = _oversized(limit)
    assert len(content) > limit
    response = client.post(
        path,
        content=content,
        headers={**HEADERS, "Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert fake.commands == []


def test_declared_length_alone_is_413(ask):
    # Decide por Content-Length, antes de leer: el cuerpo real es diminuto.
    client, fake = ask

    def chunks():
        yield b"{}"

    response = client.post(
        "/api/ask",
        content=chunks(),
        headers={
            **HEADERS,
            "Content-Type": "application/json",
            "Content-Length": str(ask_router.MAX_BODY_BYTES + 1),
        },
    )
    assert response.status_code == 413
    assert fake.commands == []


def test_streamed_body_over_limit_is_413(ask):
    client, fake = ask
    content = _oversized(ask_router.MAX_BODY_BYTES)

    def chunks():
        for start in range(0, len(content), 16 * 1024):
            yield content[start : start + 16 * 1024]

    # Por trozos y sin Content-Length: se cuenta lo leído.
    response = client.post(
        "/api/ask",
        content=chunks(),
        headers={**HEADERS, "Content-Type": "application/json"},
    )
    assert response.status_code == 413
    assert fake.commands == []
