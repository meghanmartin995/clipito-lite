"""Inicio opcional de Sentry: solo con DSN y sin datos personales."""

import sentry_sdk
from sentry_sdk.integrations.fastapi import FastApiIntegration


def init_sentry(dsn: str | None) -> bool:
    if not dsn:
        return False
    sentry_sdk.init(
        dsn=dsn,
        integrations=[FastApiIntegration()],
        send_default_pii=False,
        include_local_variables=False,
        max_request_body_size="never",
    )
    return True
