"""Inicio opcional de Sentry: solo con DSN y sin datos personales."""

from typing import Any

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration


def drop_sign_token(event: dict[str, Any], hint: object = None) -> dict[str, Any]:
    """Quita `X-Sign-Token` de las cabeceras del evento: el token no sale de la API."""
    headers = (event.get("request") or {}).get("headers")
    if isinstance(headers, dict):
        for name in [name for name in headers if name.lower() == "x-sign-token"]:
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
