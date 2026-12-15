"""Inicio opcional de Sentry: solo con DSN y sin datos personales."""

from typing import Any

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration

_PRIVATE_HEADERS = {"x-sign-token", "x-client-id"}


def drop_sign_token(event: dict[str, Any], hint: object = None) -> dict[str, Any]:
    """Quita `X-Sign-Token` y `X-Client-Id` de las cabeceras del evento: ni el token ni el id salen de la API."""
    headers = (event.get("request") or {}).get("headers")
    if isinstance(headers, dict):
        for name in [name for name in headers if name.lower() in _PRIVATE_HEADERS]:
            del headers[name]
    return event


def init_sentry(dsn: str | None) -> bool:
    if not dsn:
        return False
    sentry_sdk.init(
        dsn=dsn,
        integrations=[FastApiIntegration()],
        send_default_pii=False,
        include_local_variables=False,
        max_request_body_size="never",
        before_send=drop_sign_token,
    )
    return True
