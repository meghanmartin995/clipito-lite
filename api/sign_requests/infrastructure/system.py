"""Reloj y tokens del sistema."""

from __future__ import annotations

import secrets
from datetime import UTC, datetime


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


class SecretTokens:
    def new(self) -> str:
        return secrets.token_urlsafe(32)
