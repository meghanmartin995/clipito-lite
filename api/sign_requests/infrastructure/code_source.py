"""Códigos de 6 cifras con `secrets`."""

from __future__ import annotations

import secrets

from api.sign_requests.codes import CODE_LENGTH


class RandomCodes:
    def new(self) -> str:
        return f"{secrets.randbelow(10**CODE_LENGTH):0{CODE_LENGTH}d}"
