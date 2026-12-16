"""Raíz de composición del módulo: elige el almacén y la clave y conecta los casos de uso."""

from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache

from api.counters import counters_from_env
from api.sentry import report_error
from api.sign_requests.application import (
    Cipher,
    CollectPhoneSignature,
    DeclineToSign,
    FindForSender,
    FindForSigner,
    FindShared,
    ForgetSent,
    GivePhoneSignature,
    RequestPhoneSignature,
    SendForSignature,
    ShareDocument,
    SignDocument,
    SignRequestStore,
)
from api.sign_requests.cleanup import ExpiredCleanup
from api.sign_requests.domain import DAILY_CREATION_LIMIT
from api.sign_requests.infrastructure.counter_limit import CounterCreationLimit
from api.sign_requests.infrastructure.fernet_cipher import FernetCipher
from api.sign_requests.infrastructure.memory_store import MemoryStore
from api.sign_requests.infrastructure.not_configured_store import NotConfiguredStore
from api.sign_requests.infrastructure.postgres_store import PostgresStore
from api.sign_requests.infrastructure.system import SecretTokens, SystemClock
from api.sign_requests.infrastructure.timestamp_seal import TimestampSeal
from api.sign_requests.infrastructure.unavailable_store import UnavailableStore

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class UseCases:
    send: SendForSignature
    request_phone: RequestPhoneSignature
    find_for_signer: FindForSigner
    sign: SignDocument
    give_phone: GivePhoneSignature
    decline: DeclineToSign
    find_for_sender: FindForSender
    collect_phone: CollectPhoneSignature
    forget: ForgetSent
    share: ShareDocument
    find_shared: FindShared
    # El almacén y la clave, para los códigos para firmar (`code_wiring`), que guardan aparte con la misma clave.
    store: SignRequestStore | None = None
    cipher: Cipher | None = None


def creation_limit_from_env(environ: Mapping[str, str]) -> int:
    raw = (environ.get("SIGN_LIMIT_PER_CLIENT") or "").strip()
    if not raw:
        return DAILY_CREATION_LIMIT
    try:
        value = int(raw)
    except ValueError:
        value = 0
    if value < 1:
        logger.warning(
            "SIGN_LIMIT_PER_CLIENT no es un entero mayor que 0: se usa %d",
            DAILY_CREATION_LIMIT,
        )
        return DAILY_CREATION_LIMIT
    return value


def is_production(environ: Mapping[str, str]) -> bool:
    """En producción si existe `RENDER` (la pone Render) o `APP_ENV=production`."""
    return "RENDER" in environ or (environ.get("APP_ENV") or "").strip().lower() == "production"


def store_and_cipher_from_env(environ: Mapping[str, str]) -> tuple[SignRequestStore, Cipher]:
    """Con `DATABASE_URL`, Postgres y la clave de `SIGN_STORE_KEY`; sin ella, memoria.

    En producción y sin `DATABASE_URL`, un almacén que responde 503 `not_configured`: se registra
    el error y se avisa a Sentry, pero la API arranca.

    Con base de datos y sin clave (falta o está vacía), un almacén que responde 502 y no guarda nada.
    """
    url = (environ.get("DATABASE_URL") or "").strip()
    if not url:
        if is_production(environ):
            message = "DATABASE_URL falta en producción: /api/sign-requests responde 503 not_configured"
            logger.error(message)
            report_error(message)
            return NotConfiguredStore(), FernetCipher(FernetCipher.generate_key())
        return MemoryStore(), FernetCipher(FernetCipher.generate_key())
    try:
        cipher = FernetCipher((environ.get("SIGN_STORE_KEY") or "").strip())
    except ValueError:
        # Sin el valor de la clave: solo se dice que falta o no es válida.
        logger.warning("SIGN_STORE_KEY falta o está vacía: no se guarda nada")
        return UnavailableStore(), FernetCipher(FernetCipher.generate_key())
    return PostgresStore(url), cipher


def build_use_cases(environ: Mapping[str, str]) -> UseCases:
    store, cipher = store_and_cipher_from_env(environ)
    clock = SystemClock()
    tokens = SecretTokens()
    limit = CounterCreationLimit(counters_from_env(environ), creation_limit_from_env(environ))
    return UseCases(
        send=SendForSignature(store, clock, cipher, tokens, limit),
        request_phone=RequestPhoneSignature(store, clock, cipher, tokens, limit),
        find_for_signer=FindForSigner(store, clock, cipher),
        sign=SignDocument(store, clock, cipher, TimestampSeal()),
        give_phone=GivePhoneSignature(store, clock, cipher),
        decline=DeclineToSign(store, clock, cipher),
        find_for_sender=FindForSender(store, clock, cipher),
        collect_phone=CollectPhoneSignature(store, clock, cipher),
        forget=ForgetSent(store, clock, cipher),
        share=ShareDocument(store, clock, cipher, tokens, limit),
        find_shared=FindShared(store, clock, cipher),
        store=store,
        cipher=cipher,
    )


@lru_cache(maxsize=1)
def get_use_cases() -> UseCases:
    return build_use_cases(os.environ)


@lru_cache(maxsize=1)
def get_cleanup() -> ExpiredCleanup:
    """Limpieza de lo vencido, con el almacén y el reloj de los casos de uso."""
    return ExpiredCleanup(get_use_cases().forget.forget_expired, SystemClock().now)
