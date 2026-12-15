"""IP del cliente detrás del proxy de Render: `api/proxy.py` (#90)."""

import uuid

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from api import main, proxy
from api.convert.domain import DAILY_LIMIT_PER_IP
from api.convert.tests.conftest import Setup
from api.proxy import RenderProxyHeaders, client_ip

RENDER_PEER = "10.204.3.17"
CLOUDFLARE_EDGE = "172.70.42.10"  # 172.64.0.0/13
CLIENT = "203.0.113.7"


def test_spoofed_first_hop_is_ignored():
    # El cliente escribe la primera entrada; el proxy de Render añade la real al final.
    assert client_ip(RENDER_PEER, f"1.2.3.4, {CLIENT}") == CLIENT
    assert client_ip(RENDER_PEER, f"10.0.0.9, 8.8.8.8, {CLIENT}") == CLIENT


def test_cloudflare_hop_uses_the_address_cloudflare_added():
    assert client_ip(RENDER_PEER, f"{CLIENT}, {CLOUDFLARE_EDGE}") == CLIENT
    spoofed = f"9.9.9.9, {CLIENT}, {CLOUDFLARE_EDGE}"
    assert client_ip(RENDER_PEER, spoofed) == CLIENT
    ipv6_edge = "2606:4700:10::6816:1"
    assert client_ip(RENDER_PEER, f"2001:db8::1, {ipv6_edge}") == "2001:db8::1"


def test_public_peer_keeps_its_address():
    assert client_ip("8.8.4.4", f"1.2.3.4, {CLIENT}") is None
    assert client_ip("testclient", f"1.2.3.4, {CLIENT}") is None
    assert client_ip("", CLIENT) is None


@pytest.mark.parametrize(
    "forwarded_for", [None, "", " , ", "no-es-una-ip", "1.2.3.4, x"]
)
def test_missing_or_broken_header_keeps_the_connection(forwarded_for):
    assert client_ip(RENDER_PEER, forwarded_for) is None


def test_single_cloudflare_hop_or_broken_previous_hop():
    assert client_ip(RENDER_PEER, CLOUDFLARE_EDGE) == CLOUDFLARE_EDGE
    assert client_ip(RENDER_PEER, f"x, {CLOUDFLARE_EDGE}") == CLOUDFLARE_EDGE


def _echo_app() -> FastAPI:
    app = FastAPI()

    @app.get("/echo")
    def echo(request: Request) -> dict[str, str]:
        return {"ip": request.client.host, "scheme": request.url.scheme}

    return app


def test_middleware_sets_client_and_scheme_behind_render():
    client = TestClient(RenderProxyHeaders(_echo_app()), client=(RENDER_PEER, 4321))
    response = client.get(
        "/echo",
        headers={
            "X-Forwarded-For": f"1.2.3.4, {CLIENT}, {CLOUDFLARE_EDGE}",
            "X-Forwarded-Proto": "https",
        },
    )
    assert response.json() == {"ip": CLIENT, "scheme": "https"}


def test_middleware_leaves_direct_connections_alone():
    client = TestClient(RenderProxyHeaders(_echo_app()), client=("8.8.4.4", 1))
    response = client.get(
        "/echo",
        headers={"X-Forwarded-For": CLIENT, "X-Forwarded-Proto": "https"},
    )
    assert response.json() == {"ip": "8.8.4.4", "scheme": "http"}


def test_spoofed_hops_do_not_dodge_the_ip_limit():
    s = Setup()
    behind_render = TestClient(RenderProxyHeaders(s.app), client=(RENDER_PEER, 4321))

    def post():
        # Id y primer salto nuevos en cada petición: lo que antes esquivaba el límite.
        spoofed = f"10.0.{uuid.uuid4().int % 250}.{uuid.uuid4().int % 250}"
        return behind_render.post(
            "/api/convert",
            files={"file": ("carta.docx", b"contenido")},
            headers={
                "X-Client-Id": str(uuid.uuid4()),
                "X-Forwarded-For": f"{spoofed}, {CLIENT}, {CLOUDFLARE_EDGE}",
            },
        )

    for _ in range(DAILY_LIMIT_PER_IP):
        assert post().status_code == 200
    blocked = post()
    assert blocked.status_code == 429
    assert blocked.json()["error"] == "limit_reached"


def test_production_app_wraps_the_main_app():
    assert isinstance(proxy.app, RenderProxyHeaders)
    assert proxy.app.app is main.app
