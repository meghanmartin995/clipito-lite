"""Adaptador del puerto `Timestamper`: sella con la autoridad de `api.timestamp`."""

from __future__ import annotations

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout

from api.sign_requests.application import Stamp
from api.timestamp import SealedDigest, TimestampUnavailable, seal_digest

DEADLINE_SECONDS = 10.0

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="stamp")


class TimestampSeal:
    """Una sola espera de `DEADLINE_SECONDS` como mucho, sumadas todas las fases de la petición."""

    def __init__(
        self,
        seal: Callable[[bytes], SealedDigest] = seal_digest,
        deadline: float = DEADLINE_SECONDS,
    ) -> None:
        self._seal = seal
        self._deadline = deadline

    def seal(self, digest: bytes) -> Stamp:
        pending = _executor.submit(self._seal, digest)
        try:
            sealed = pending.result(timeout=self._deadline)
        except FutureTimeout as error:
            pending.cancel()
            raise TimestampUnavailable("La autoridad tardó demasiado") from error
        return Stamp(sealed.token, sealed.time, sealed.authority)
