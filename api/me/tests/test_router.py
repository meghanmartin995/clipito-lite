import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.me.langfuse import LangfuseError, get_langfuse_client
from api.me.router import router


class FakeLangfuse:
    """Langfuse en memoria: trazas con `userId`, paginadas de dos en dos."""

    def __init__(self, traces: dict[str, str], page_size: int = 2) -> None:
        self.traces = dict(traces)
        self.page_size = page_size
        self.deleted_batches: list[list[str]] = []
        self.fail = False

    def list_trace_ids(self, user_id: str) -> list[str]:
        if self.fail:
            raise LangfuseError("Langfuse respondió 500")
        matching = [trace_id for trace_id, owner in self.traces.items() if owner == user_id]
        pages = [matching[i : i + self.page_size] for i in range(0, len(matching), self.page_size)]
        return [trace_id for page in pages for trace_id in page]

    def delete_traces(self, trace_ids: list[str]) -> None:
        if self.fail:
            raise LangfuseError("Langfuse respondió 500")
        self.deleted_batches.append(list(trace_ids))
        for trace_id in trace_ids:
            self.traces.pop(trace_id, None)


def make_client(fake):
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_langfuse_client] = lambda: fake
    return TestClient(app)


def test_deletes_traces_of_client():
    fake = FakeLangfuse({"t1": "abc", "t2": "abc", "t3": "abc", "t4": "other"})
    response = make_client(fake).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 3}
    assert fake.traces == {"t4": "other"}


def test_only_traces_of_the_id_are_deleted():
    fake = FakeLangfuse({"t1": "abc", "t2": "other", "t3": "other2"})
    make_client(fake).delete("/api/me", headers={"X-Client-Id": "abc"})
    deleted = [trace_id for batch in fake.deleted_batches for trace_id in batch]
    assert deleted == ["t1"]


def test_client_id_is_trimmed():
    fake = FakeLangfuse({"t1": "abc"})
    response = make_client(fake).delete("/api/me", headers={"X-Client-Id": "  abc "})
    assert response.json() == {"deleted": 1}


def test_no_traces_returns_zero():
    fake = FakeLangfuse({"t1": "other"})
    response = make_client(fake).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 0}
    assert fake.traces == {"t1": "other"}


@pytest.mark.parametrize("headers", [{}, {"X-Client-Id": ""}, {"X-Client-Id": "   "}])
def test_missing_client_id_is_400(headers):
    fake = FakeLangfuse({"t1": "abc"})
    response = make_client(fake).delete("/api/me", headers=headers)
    assert response.status_code == 400
    assert fake.deleted_batches == []


def test_unconfigured_langfuse_returns_zero():
    response = make_client(None).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 0}


def test_dependency_is_none_without_keys(monkeypatch):
    assert get_langfuse_client() is None
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-test")
    assert get_langfuse_client() is None


def test_unconfigured_via_real_dependency():
    app = FastAPI()
    app.include_router(router)
    response = TestClient(app).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.json() == {"deleted": 0}


def test_langfuse_error_is_502():
    fake = FakeLangfuse({"t1": "abc"})
    fake.fail = True
    response = make_client(fake).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 502
    assert "500" not in response.text


def test_delete_sent_files_is_called_and_returns_zero(monkeypatch):
    from api.me import router as module

    calls = []
    monkeypatch.setattr(module, "delete_sent_files", lambda client_id: calls.append(client_id) or 0)
    make_client(None).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert calls == ["abc"]


def test_delete_sent_files_finds_nothing_to_delete_without_sends():
    from api.me.router import delete_sent_files

    assert delete_sent_files("abc") == 0


def test_main_app_includes_the_router_by_itself():
    from api.main import app

    app.dependency_overrides[get_langfuse_client] = lambda: None
    response = TestClient(app).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 200
    assert response.json() == {"deleted": 0}
    assert TestClient(app).delete("/api/me").status_code == 400


def test_unavailable_sign_store_is_502(monkeypatch):
    from api.me import router as module
    from api.sign_requests import SignStoreUnavailable

    def fail(client_id):
        raise SignStoreUnavailable("secreto interno")

    monkeypatch.setattr(module, "delete_sent_files", fail)
    response = make_client(None).delete("/api/me", headers={"X-Client-Id": "abc"})
    assert response.status_code == 502
    assert "secreto" not in response.text
