"""Raíz de composición del código para firmar: canales con claves, almacén y límites.

Usa el almacén de envíos y la clave de `wiring.get_use_cases()`; los códigos van en su propia tabla
(`sign_codes`) con Postgres, o en memoria sin `DATABASE_URL`.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Mapping
from dataclasses import dataclass

from api.counters import counters_from_env
from api.sign_requests import wiring
from api.sign_requests.application import Cipher, Clock, SignRequestStore
from api.sign_requests.code_application import (
    CodeBudget,
    CodeChannel,
    CodeGate,
    CodeRecord,
    CodeSource,
    CodeStore,
    FindCode,
    ForgetCodes,
    RequireCode,
    SendCode,
    VerifyCode,
)
from api.sign_requests.infrastructure.code_budget import (
    CounterCodeBudget,
    app_limits_from_env,
)
from api.sign_requests.infrastructure.code_memory_store import MemoryCodeStore
from api.sign_requests.infrastructure.code_postgres_store import PostgresCodeStore
from api.sign_requests.infrastructure.code_senders import channels_from_env
from api.sign_requests.infrastructure.code_source import RandomCodes
from api.sign_requests.infrastructure.postgres_store import PostgresStore
from api.sign_requests.infrastructure.system import SystemClock
from api.sign_requests.wiring import UseCases


@dataclass(frozen=True)
class CodeCases:
    require: RequireCode
    find: FindCode
    send: SendCode
    verify: VerifyCode
    gate: CodeGate
    record: CodeRecord
    forget: ForgetCodes


def build_code_cases(
    requests: SignRequestStore,
    codes: CodeStore,
    clock: Clock,
    cipher: Cipher,
    channels: Mapping[str, CodeChannel],
    source: CodeSource,
    budget: CodeBudget,
) -> CodeCases:
    args = (requests, codes, clock, cipher)
    return CodeCases(
        require=RequireCode(*args, channels),
        find=FindCode(*args),
        send=SendCode(*args, channels, source, budget),
        verify=VerifyCode(*args),
        gate=CodeGate(*args),
        record=CodeRecord(*args),
        forget=ForgetCodes(*args),
    )


def code_store_from_env(requests: SignRequestStore, environ: Mapping[str, str]) -> CodeStore:
    url = (environ.get("DATABASE_URL") or "").strip()
    if isinstance(requests, PostgresStore) and url:
        return PostgresCodeStore(url)
    # En memoria, o un almacén que no responde: entonces nunca se llega aquí, porque antes falla buscar el envío.
    return MemoryCodeStore()


def code_cases_for(use_cases: UseCases, environ: Mapping[str, str]) -> CodeCases:
    if use_cases.store is None or use_cases.cipher is None:
        raise RuntimeError("Los casos de uso no traen almacén ni clave")
    return build_code_cases(
        use_cases.store,
        code_store_from_env(use_cases.store, environ),
        SystemClock(),
        use_cases.cipher,
        channels_from_env(environ),
        RandomCodes(),
        CounterCodeBudget(counters_from_env(environ), app_limits_from_env(environ)),
    )


_lock = threading.Lock()
_built: tuple[UseCases, CodeCases] | None = None


def get_code_cases() -> CodeCases:
    """Los del almacén de `get_use_cases()`: si esos cambian (un test limpia su caché), estos también."""
    global _built
    use_cases = wiring.get_use_cases()
    with _lock:
        if _built is None or _built[0] is not use_cases:
            _built = (use_cases, code_cases_for(use_cases, os.environ))
        return _built[1]
