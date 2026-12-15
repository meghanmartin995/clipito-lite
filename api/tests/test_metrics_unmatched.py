"""Las rutas que no existen comparten una etiqueta en `/metrics` (#90)."""

from fastapi.testclient import TestClient

from api.main import create_app
from api.metrics import UNMATCHED_PATH


def test_unknown_paths_share_one_label():
    client = TestClient(create_app())
    for n in range(5):
        assert client.get(f"/no-existe-{n}").status_code == 404
    text = client.get("/metrics").text
    assert f'path="{UNMATCHED_PATH}"' in text
    assert "/no-existe-" not in text


def test_known_routes_keep_their_template():
    client = TestClient(create_app())
    client.get("/healthz")
    assert 'path="/healthz"' in client.get("/metrics").text
