"""Entrada de producción: la app con la IP del cliente que dan los proxies conocidos.

Render pone su proxy delante de la API, y Cloudflare delante de Render. Cada uno
añade a `X-Forwarded-For` la dirección que le abrió la conexión; lo que va antes lo
escribe el cliente. Por eso solo se toma el último salto, el que añade Render, y si
ese salto es de Cloudflare, el anterior, que añade Cloudflare.
"""

from __future__ import annotations

from ipaddress import IPv4Network, IPv6Network, ip_address, ip_network

from api.main import app as _app

# Rangos publicados en https://www.cloudflare.com/ips/ (diciembre de 2026).
CLOUDFLARE_NETWORKS: tuple[IPv4Network | IPv6Network, ...] = tuple(
    ip_network(cidr)
    for cidr in (
        "173.245.48.0/20",
        "103.21.244.0/22",
        "103.22.200.0/22",
        "103.31.4.0/22",
        "141.101.64.0/18",
        "108.162.192.0/18",
        "190.93.240.0/20",
        "188.114.96.0/20",
        "197.234.240.0/22",
        "198.41.128.0/17",
        "162.158.0.0/15",
        "104.16.0.0/13",
        "104.24.0.0/14",
        "172.64.0.0/13",
        "131.0.72.0/22",
        "2400:cb00::/32",
        "2606:4700::/32",
        "2803:f800::/32",
        "2405:b500::/32",
        "2405:8100::/32",
        "2a06:98c0::/29",
        "2c0f:f248::/32",
    )
)
# Redes privadas desde las que abre la conexión el proxy de Render (hoy, 10.0.0.0/8).
# Ninguna llega desde internet, así que nadie de fuera puede hacerse pasar por él.
PROXY_NETWORKS: tuple[IPv4Network | IPv6Network, ...] = tuple(
    ip_network(cidr)
    for cidr in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "fc00::/7",
        "::1/128",
    )
)
_SCHEMES = {"http", "https"}


def _address(value: str):
    try:
        return ip_address(value.strip())
    except ValueError:
        return None


def _within(value: str, networks) -> bool:
    address = _address(value)
    return address is not None and any(address in net for net in networks)


def _from_render_proxy(peer: str) -> bool:
    """El proxy de Render abre la conexión desde su red privada."""
    return _within(peer, PROXY_NETWORKS)


def _is_cloudflare(value: str) -> bool:
    return _within(value, CLOUDFLARE_NETWORKS)


def client_ip(peer: str, forwarded_for: str | None) -> str | None:
    """IP de la persona, o `None` si hay que quedarse con la de la conexión."""
    if not forwarded_for or not _from_render_proxy(peer):
        return None
    hops = [hop.strip() for hop in forwarded_for.split(",") if hop.strip()]
    if not hops or _address(hops[-1]) is None:
        return None
    chosen = hops[-1]
    if _is_cloudflare(chosen) and len(hops) >= 2 and _address(hops[-2]) is not None:
        chosen = hops[-2]
    return str(_address(chosen))


def _header(scope, name: bytes) -> str:
    """Todas las líneas de una cabecera, unidas por comas en el orden en que llegan."""
    values = [v.decode("latin-1") for k, v in scope.get("headers") or [] if k == name]
    return ",".join(values)


class RenderProxyHeaders:
    """Middleware ASGI: cambia la IP y el esquema solo si la conexión viene del proxy."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http":
            client = scope.get("client")
            ip = client_ip(
                client[0] if client else "", _header(scope, b"x-forwarded-for")
            )
            if ip is not None:
                scope = dict(scope, client=(ip, 0))
                proto = _header(scope, b"x-forwarded-proto").split(",")[-1].strip()
                if proto.lower() in _SCHEMES:
                    scope["scheme"] = proto.lower()
        await self.app(scope, receive, send)


app = RenderProxyHeaders(_app)
