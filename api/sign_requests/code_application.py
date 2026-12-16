"""Casos de uso del código para firmar y los puertos que necesitan.

Quien envía pide un código (`RequireCode`) con el móvil o el correo de quien firma; quien firma lo recibe
(`SendCode`), lo escribe (`VerifyCode`) y solo entonces ve, firma o rechaza el documento (`CodeGate`).
El registro guarda cuándo se envió y cuándo se confirmó, por dónde y a qué destino enmascarado (`CodeRecord`).
"""

from __future__ import annotations

import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol

from api.sign_requests.application import Cipher, Clock, SignRequestStore
from api.sign_requests.codes import (
    CHANNELS,
    CODE_SENT,
    CODE_VERIFIED,
    MAX_ATTEMPTS,
    CodeCheck,
    CodeEvent,
    channel_off,
    clean_destination,
    code_exists,
    code_expired,
    code_locked,
    code_not_sent,
    code_required,
    hash_code,
    is_code,
    mask,
    same_code,
    wrong_code,
)
from api.sign_requests.domain import (
    KIND_DOCUMENT,
    SignRequest,
    already_answered,
    digest,
    not_found,
    rate_limited,
)

__all__ = [
    "CodeBudget",
    "CodeChannel",
    "CodeGate",
    "CodeRecord",
    "CodeSource",
    "CodeStatus",
    "CodeStore",
    "CodeUnsent",
    "FindCode",
    "ForgetCodes",
    "RequireCode",
    "SendCode",
    "VerifyCode",
]

logger = logging.getLogger(__name__)


class CodeUnsent(Exception):
    """Error técnico: el proveedor de SMS o de correo no ha aceptado el mensaje."""


class CodeStore(Protocol):
    def add(self, check: CodeCheck) -> bool:
        """Guarda uno nuevo; `False` si ese envío ya tenía código."""
        ...

    def find(self, signer_hash: str) -> CodeCheck | None: ...

    def save(self, check: CodeCheck) -> None: ...

    def count_attempt(self, signer_hash: str) -> int:
        """Suma un intento al código vigente y devuelve cuántos lleva, en una sola operación."""
        ...

    def remove_gone(self, now: datetime) -> int: ...

    def remove_by_client(self, client_hash: str) -> int: ...


class CodeChannel(Protocol):
    def send(self, destination: str, code: str, title: str, lang: str) -> None:
        """Manda el código; lanza `CodeUnsent` si el proveedor no lo acepta."""
        ...


class CodeSource(Protocol):
    def new(self) -> str:
        """Seis cifras al azar."""
        ...


class CodeBudget(Protocol):
    def allow(self, day: date, channel: str, destination_hash: str) -> bool:
        """Cuenta un envío y dice si cabe en los límites del día (de la app y de ese destino)."""
        ...


@dataclass(frozen=True)
class CodeStatus:
    """Lo que ve quien firma: si hace falta código, si ya está confirmado y a dónde se mandó."""

    needed: bool
    verified: bool = False
    channel: str = ""
    to: str = ""
    sent: bool = False
    resend_in: int = 0
    left: int = MAX_ATTEMPTS


def _events_from(text: str) -> list[CodeEvent]:
    if not text:
        return []
    return [
        CodeEvent(item["type"], datetime.fromisoformat(item["at"]), item["channel"], item["to"])
        for item in json.loads(text)
    ]


def _events_to(events: list[CodeEvent]) -> str:
    return json.dumps(
        [{"type": e.type, "at": e.at.isoformat(), "channel": e.channel, "to": e.to} for e in events]
    )


class _CodeBase:
    def __init__(self, requests: SignRequestStore, codes: CodeStore, clock: Clock, cipher: Cipher) -> None:
        self._requests = requests
        self._codes = codes
        self._clock = clock
        self._cipher = cipher

    def _now(self) -> datetime:
        now = self._clock.now()
        self._codes.remove_gone(now)
        return now

    def _open(self, check: CodeCheck, name: str) -> str:
        sealed = check.sealed.get(name)
        return self._cipher.open(sealed).decode("utf-8") if sealed else ""

    def _seal(self, text: str) -> bytes:
        return self._cipher.seal(text.encode("utf-8"))

    def _events(self, check: CodeCheck) -> list[CodeEvent]:
        return _events_from(self._open(check, "events"))

    def _with_event(self, check: CodeCheck, kind: str, now: datetime) -> bytes:
        event = CodeEvent(kind, now, check.channel, self._open(check, "masked"))
        return self._seal(_events_to([*self._events(check), event]))

    def _signer_request(self, token: str, now: datetime) -> SignRequest:
        """El envío a firmar del enlace de quien firma: vivo, de documento y esperando respuesta."""
        request = self._requests.find_by_signer(digest(token)) if token else None
        if request is None or request.is_gone(now) or request.kind != KIND_DOCUMENT:
            raise not_found()
        if not request.is_waiting():
            raise already_answered()
        return request

    def _sender_request(self, token: str, now: datetime) -> SignRequest:
        request = self._requests.find_by_sender(digest(token)) if token else None
        if request is None or request.is_gone(now) or request.kind != KIND_DOCUMENT:
            raise not_found()
        return request

    def _status(self, check: CodeCheck | None, now: datetime) -> CodeStatus:
        if check is None:
            return CodeStatus(needed=False)
        return CodeStatus(
            needed=True,
            verified=check.verified,
            channel=check.channel,
            to=self._open(check, "masked"),
            sent=check.has_live_code(now) and not check.is_locked(),
            resend_in=check.resend_in(now),
            left=max(0, MAX_ATTEMPTS - check.attempts),
        )


class RequireCode(_CodeBase):
    """Quien envía, con su token: este envío pide un código al móvil o al correo de quien firma."""

    def __init__(
        self,
        requests: SignRequestStore,
        codes: CodeStore,
        clock: Clock,
        cipher: Cipher,
        channels: Mapping[str, CodeChannel],
    ) -> None:
        super().__init__(requests, codes, clock, cipher)
        self._channels = channels

    def available(self) -> list[str]:
        """Los canales con proveedor configurado, en orden fijo."""
        return [name for name in CHANNELS if name in self._channels]

    def require(self, sender_token: str, channel: str, raw_destination: str) -> str:
        now = self._now()
        if channel not in self._channels:
            raise channel_off()
        destination = clean_destination(channel, raw_destination)
        request = self._sender_request(sender_token, now)
        if not request.is_waiting():
            raise already_answered()
        masked = mask(channel, destination)
        check = CodeCheck(
            signer_hash=request.signer_hash,
            client_hash=request.client_hash,
            channel=channel,
            created_at=now,
            delete_after=request.delete_after,
            sealed={
                "destination": self._seal(destination),
                "masked": self._seal(masked),
                "events": self._seal("[]"),
            },
        )
        if not self._codes.add(check):
            raise code_exists()
        return masked


class FindCode(_CodeBase):
    """Quien firma: si su enlace pide código y en qué punto está."""

    def find(self, signer_token: str) -> CodeStatus:
        now = self._now()
        request = self._signer_request(signer_token, now)
        return self._status(self._codes.find(request.signer_hash), now)


class SendCode(_CodeBase):
    """Quien firma pide el código (al abrir el enlace o con Reenviar): uno nuevo, válido 10 minutos."""

    def __init__(
        self,
        requests: SignRequestStore,
        codes: CodeStore,
        clock: Clock,
        cipher: Cipher,
        channels: Mapping[str, CodeChannel],
        source: CodeSource,
        budget: CodeBudget,
    ) -> None:
        super().__init__(requests, codes, clock, cipher)
        self._channels = channels
        self._source = source
        self._budget = budget

    def send(self, signer_token: str, lang: str = "es") -> CodeStatus:
        now = self._now()
        request = self._signer_request(signer_token, now)
        check = self._codes.find(request.signer_hash)
        if check is None:
            raise not_found()
        if check.verified:
            return self._status(check, now)
        check.check_can_send(now)
        channel = self._channels.get(check.channel)
        if channel is None:
            raise channel_off()
        destination = self._open(check, "destination")
        if not self._budget.allow(now.date(), check.channel, digest(f"code:{destination}")):
            raise rate_limited()
        code = self._source.new()
        title_sealed = request.sealed.get("document_name")
        title = self._cipher.open(title_sealed).decode("utf-8") if title_sealed else ""
        try:
            channel.send(destination, code, title, lang)
        except CodeUnsent as error:
            # Ni el destino ni el código: solo el canal y el tipo del fallo.
            logger.warning("Código sin enviar por %s (%s)", check.channel, type(error.__cause__ or error).__name__)
            raise code_not_sent() from error
        sent = check.with_code(
            hash_code(code, check.signer_hash),
            now,
            {"events": self._with_event(check, CODE_SENT, now)},
        )
        self._codes.save(sent)
        return self._status(sent, now)


class VerifyCode(_CodeBase):
    """Quien firma escribe el código: 5 intentos por código; uno bueno abre el documento."""

    def verify(self, signer_token: str, code: str) -> CodeStatus:
        now = self._now()
        request = self._signer_request(signer_token, now)
        check = self._codes.find(request.signer_hash)
        if check is None or check.verified:
            return self._status(check, now)
        if check.is_locked():
            raise code_locked()
        if not check.has_live_code(now):
            raise code_expired()
        # El intento se cuenta antes de comparar: muchos a la vez no pasan del límite.
        attempts = self._codes.count_attempt(check.signer_hash)
        if attempts > MAX_ATTEMPTS:
            raise code_locked()
        if not (is_code(code) and same_code(code, check.signer_hash, check.code_hash)):
            if attempts >= MAX_ATTEMPTS:
                raise code_locked()
            raise wrong_code(MAX_ATTEMPTS - attempts)
        confirmed = check.confirmed(now, {"events": self._with_event(check, CODE_VERIFIED, now)})
        self._codes.save(confirmed)
        return self._status(confirmed, now)


class CodeGate(_CodeBase):
    """Antes de ver, firmar o rechazar el documento: si el envío pide código, tiene que estar confirmado."""

    def require_open(self, signer_token: str) -> None:
        if not signer_token:
            return  # sin token, el caso de uso responde not_found
        now = self._clock.now()
        request = self._requests.find_by_signer(digest(signer_token))
        if request is None or request.kind != KIND_DOCUMENT:
            return
        check = self._codes.find(request.signer_hash)
        if check is not None and not check.verified and not check.is_gone(now):
            raise code_required()


@dataclass(frozen=True)
class CodeLog:
    channel: str
    to: str
    events: list[CodeEvent]


class CodeRecord(_CodeBase):
    """Quien envía: el canal, el destino enmascarado y los eventos del código para el registro de firma."""

    def find(self, sender_token: str) -> CodeLog | None:
        now = self._now()
        request = self._sender_request(sender_token, now)
        check = self._codes.find(request.signer_hash)
        if check is None:
            return None
        return CodeLog(check.channel, self._open(check, "masked"), self._events(check))


class ForgetCodes(_CodeBase):
    def forget(self, client_id: str) -> int:
        return self._codes.remove_by_client(digest(client_id))

    def forget_expired(self) -> int:
        return self._codes.remove_gone(self._clock.now())
