from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.guards.router import router

app = FastAPI()
app.include_router(router)
client = TestClient(app)


def test_guard_endpoint(no_ollama):
    response = client.post("/api/guard", json={"request": "dame una receta de paella"})
    assert response.status_code == 200
    body = response.json()
    assert body["allowed"] is False
    assert body["source"] == "rules"


def test_guard_requires_request():
    assert client.post("/api/guard", json={}).status_code == 422
