"""Casos de uso de los envíos a firmar y de las firmas por móvil, y los puertos que necesitan."""

from __future__ import annotations

import base64
import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Protocol

from api.sign_requests.domain import (
    DECLINED,
    EVENT_CONSENT,
    EVENT_DECLINED,
    EVENT_OPENED,
    EVENT_SENT,
    EVENT_SIGNED,
    KIND_DOCUMENT,
    KIND_SHARE,
    KIND_SIGNATURE,
    MAX_DOCUMENT_BYTES,
    MAX_IP,
    MAX_SIGNED_BYTES,
    MAX_USER_AGENT,
    SIGNED,
    SignRequest,
    SignRequestError,
    already_answered,
    check_pdf,
    check_png,
    consent_required,
    digest,
    digest_bytes,
    not_found,
    not_signed,
    rate_limited,
)

__all__ = [
    "Cipher",
    "Clock",
    "CollectPhoneSignature",
    "Created",
    "CreationLimit",
    "DeclineToSign",
    "Event",
    "FindForSender",
    "FindForSigner",
    "FindShared",
    "ForgetSent",
    "GivePhoneSignature",
    "RequestPhoneSignature",
    "SendCommand",
    "SendForSignature",
    "SenderView",
    "ShareCommand",
    "ShareDocument",
    "SharedView",
    "SignDocument",
    "SignNotConfigured",
    "SignRequestError",
    "SignRequestStore",
    "SignStoreUnavailable",
    "Signed",
    "SignerView",
    "Stamp",
    "Timestamper",
    "TokenSource",
    "Visit",
]

logger = logging.getLogger(__name__)


class SignStoreUnavailable(Exception):
    """Error técnico: el almacén no responde o no hay clave de cifrado válida."""


class SignNotConfigured(Exception):
    """Error técnico: en producción falta `DATABASE_URL`; no hay dónde guardar los envíos."""


class SignRequestStore(Protocol):
    def add(self, request: SignRequest) -> None: ...

    def find_by_signer(self, signer_hash: str) -> SignRequest | None: ...

    def find_by_sender(self, sender_hash: str) -> SignRequest | None: ...

    def replace(self, request: SignRequest) -> bool:
        """Sustituye el guardado si sigue esperando; `False` si ya no está o ya se respondió."""
        ...

    def remove(self, sender_hash: str) -> bool: ...

    def remove_gone(self, now: datetime) -> int: ...

    def remove_by_client(self, client_hash: str) -> int: ...


class Clock(Protocol):
    def now(self) -> datetime: ...


class Timestamper(Protocol):
    def seal(self, digest: bytes) -> Stamp:
        """Sella la huella SHA-256 con una autoridad de tiempo; lanza si no puede."""
        ...


class TokenSource(Protocol):
    def new(self) -> str: ...


class Cipher(Protocol):
    def seal(self, content: bytes) -> bytes: ...

    def open(self, sealed: bytes) -> bytes: ...


class CreationLimit(Protocol):
    def allow(self, day: date, client_hash: str, ip: str) -> bool:
        """Cuenta una creación y dice si cabe en el límite del día."""
        ...


@dataclass(frozen=True)
class SendCommand:
    client_id: str
    ip: str
    document: bytes
    document_name: str
    signer_name: str
    sender_name: str
    spot: Mapping[str, Any] | None
    blanks: tuple[Mapping[str, Any], ...]


@dataclass(frozen=True)
class ShareCommand:
    """Un envío solo para ver y descargar: el documento, su nombre y quién lo envía. No guarda a quién."""

    client_id: str
    ip: str
    document: bytes
    document_name: str
    sender_name: str


@dataclass(frozen=True)
class Created:
    signer_token: str
    sender_token: str
    expires_at: datetime


@dataclass(frozen=True)
class SignerView:
    kind: str
    status: str
    document_name: str
    signer_name: str
    sender_name: str
    spot: Mapping[str, Any] | None
    blanks: list[Any]
    expires_at: datetime


@dataclass(frozen=True)
class SharedView:
    document_name: str
    sender_name: str
    expires_at: datetime


@dataclass(frozen=True)
class Stamp:
    """Sello de tiempo RFC 3161 de la huella del documento firmado."""

    token: bytes
    time: datetime
    authority: str


@dataclass(frozen=True)
class Signed:
    signed_at: datetime
    document_sha256: str
    signed_sha256: str
    stamp: Stamp | None = None


@dataclass(frozen=True)
class Visit:
    """Desde dónde actúa quien firma: la IP y el navegador (User-Agent), como prueba de la firma."""

    ip: str = ""
    user_agent: str = ""


NO_VISIT = Visit()


@dataclass(frozen=True)
class Event:
    """Un paso del historial: `sent`, `opened`, `consent`, `signed` o `declined`, con hora UTC, IP y navegador."""

    type: str
    at: datetime
    ip: str = ""
    user_agent: str = ""


@dataclass(frozen=True)
class SignRecord:
    signer_name: str
    signed_at: datetime
    document_sha256: str
    signed_sha256: str
    stamp: Stamp | None = None
    events: tuple[Event, ...] = ()


@dataclass(frozen=True)
class SenderView:
    kind: str
    status: str
    signer_name: str
    sent_at: datetime
    answered_at: datetime | None
    reason: str
    record: SignRecord | None
    expires_at: datetime


def _text(value: str) -> bytes:
    return value.encode("utf-8")


def _stamp_to_text(stamp: Stamp) -> str:
    return json.dumps(
        {
            "token": base64.b64encode(stamp.token).decode("ascii"),
            "time": stamp.time.isoformat(),
            "authority": stamp.authority,
        }
    )


def _stamp_from_text(text: str) -> Stamp | None:
    if not text:
        return None
    data = json.loads(text)
    return Stamp(
        base64.b64decode(data["token"]),
        datetime.fromisoformat(data["time"]),
        data["authority"],
    )


def _event(type_: str, at: datetime, visit: Visit) -> Event:
    """Un paso del historial, con la IP y el navegador recortados a lo razonable."""
    return Event(type_, at, visit.ip[:MAX_IP], visit.user_agent[:MAX_USER_AGENT])


def _events_to_text(events: tuple[Event, ...]) -> str:
    return json.dumps(
        [
            {"type": e.type, "at": e.at.isoformat(), "ip": e.ip, "user_agent": e.user_agent}
            for e in events
        ]
    )


def _events_from_text(text: str) -> tuple[Event, ...]:
    if not text:
        return ()
    return tuple(
        Event(e["type"], datetime.fromisoformat(e["at"]), e.get("ip", ""), e.get("user_agent", ""))
        for e in json.loads(text)
    )


def _alive(request: SignRequest | None, now: datetime, kind: str | None) -> SignRequest:
    """El envío si existe, no ha vencido y es del tipo pedido; si no, `not_found`."""
    if request is None or request.is_gone(now) or (kind and request.kind != kind):
        raise not_found()
    return request


class _Base:
    def __init__(self, store: SignRequestStore, clock: Clock, cipher: Cipher) -> None:
        self._store = store
        self._clock = clock
        self._cipher = cipher

    def _now(self) -> datetime:
        """Hora actual, tras borrar lo vencido."""
        now = self._clock.now()
        self._store.remove_gone(now)
        return now

    def _text_of(self, request: SignRequest, name: str) -> str:
        sealed = request.sealed.get(name)
        return self._cipher.open(sealed).decode("utf-8") if sealed else ""

    def _bytes_of(self, request: SignRequest, name: str) -> bytes:
        sealed = request.sealed.get(name)
        return self._cipher.open(sealed) if sealed else b""

    def _of_signer(self, token: str, now: datetime, kind: str | None = None) -> SignRequest:
        request = self._store.find_by_signer(digest(token)) if token else None
        return _alive(request, now, kind)

    def _of_sender(self, token: str, now: datetime, kind: str | None = None) -> SignRequest:
        request = self._store.find_by_sender(digest(token)) if token else None
        return _alive(request, now, kind)

    def _events_of(self, request: SignRequest) -> tuple[Event, ...]:
        return _events_from_text(self._text_of(request, "events"))

    def _sealed_events(self, request: SignRequest, *added: Event) -> dict[str, bytes]:
        """El campo sellado `events` con los pasos añadidos al final."""
        events = (*self._events_of(request), *added)
        return {"events": self._cipher.seal(_text(_events_to_text(events)))}

    def _answer(self, answered: SignRequest) -> None:
        if not self._store.replace(answered):
            raise already_answered()


class _Creator(_Base):
    def __init__(
        self,
        store: SignRequestStore,
        clock: Clock,
        cipher: Cipher,
        tokens: TokenSource,
        limit: CreationLimit,
    ) -> None:
        super().__init__(store, clock, cipher)
        self._tokens = tokens
        self._limit = limit

    def _create(
        self,
        kind: str,
        client_id: str,
        ip: str,
        now: datetime,
        document_sha256: str = "",
        sealed: Mapping[str, bytes] | None = None,
    ) -> Created:
        client_hash = digest(client_id)
        if not self._limit.allow(now.date(), client_hash, ip):
            raise rate_limited()
        signer_token = self._tokens.new()
        sender_token = self._tokens.new()
        request = SignRequest.start(
            kind,
            digest(signer_token),
            digest(sender_token),
            client_hash,
            now,
            document_sha256=document_sha256,
            sealed=sealed,
        )
        self._store.add(request)
        return Created(signer_token, sender_token, request.delete_after)


class SendForSignature(_Creator):
    def send(self, command: SendCommand) -> Created:
        now = self._now()
        check_pdf(command.document, MAX_DOCUMENT_BYTES)
        sealed = {
            "document": self._cipher.seal(command.document),
            "document_name": self._cipher.seal(_text(command.document_name)),
            "signer_name": self._cipher.seal(_text(command.signer_name)),
            "sender_name": self._cipher.seal(_text(command.sender_name)),
            "spot": self._cipher.seal(_text(json.dumps(command.spot))),
            "blanks": self._cipher.seal(_text(json.dumps(list(command.blanks)))),
            # Solo la hora: la IP de quien envía no hace falta como prueba de la firma.
            "events": self._cipher.seal(_text(_events_to_text((Event(EVENT_SENT, now),)))),
        }
        return self._create(
            KIND_DOCUMENT,
            command.client_id,
            command.ip,
            now,
            document_sha256=digest_bytes(command.document),
            sealed=sealed,
        )


class ShareDocument(_Creator):
    """Guarda el documento cifrado para verlo y descargarlo con un enlace durante `SHARE_TTL`.

    Cuenta en el mismo límite diario que los envíos a firmar.
    """

    def share(self, command: ShareCommand) -> Created:
        now = self._now()
        check_pdf(command.document, MAX_DOCUMENT_BYTES)
        sealed = {
            "document": self._cipher.seal(command.document),
            "document_name": self._cipher.seal(_text(command.document_name)),
            "sender_name": self._cipher.seal(_text(command.sender_name)),
        }
        return self._create(
            KIND_SHARE,
            command.client_id,
            command.ip,
            now,
            document_sha256=digest_bytes(command.document),
            sealed=sealed,
        )


class RequestPhoneSignature(_Creator):
    def request(self, client_id: str, ip: str) -> Created:
        return self._create(KIND_SIGNATURE, client_id, ip, self._now())


class FindForSigner(_Base):
    def find(self, token: str, visit: Visit = NO_VISIT) -> SignerView:
        now = self._now()
        request = self._of_signer(token, now)
        if request.kind == KIND_SHARE:  # un enlace para ver no es un enlace para firmar
            raise not_found()
        self._note_opened(request, now, visit)
        spot = self._text_of(request, "spot")
        blanks = self._text_of(request, "blanks")
        return SignerView(
            kind=request.kind,
            status=request.status,
            document_name=self._text_of(request, "document_name"),
            signer_name=self._text_of(request, "signer_name"),
            sender_name=self._text_of(request, "sender_name"),
            spot=json.loads(spot) if spot else None,
            blanks=json.loads(blanks) if blanks else [],
            expires_at=request.delete_after,
        )

    def find_document(self, token: str) -> bytes:
        now = self._now()
        return self._bytes_of(self._of_signer(token, now, KIND_DOCUMENT), "document")

    def _note_opened(self, request: SignRequest, now: datetime, visit: Visit) -> None:
        """La primera vez que quien firma abre un envío a firmar que espera, al historial. Las demás, nada."""
        if request.kind != KIND_DOCUMENT or not request.is_waiting():
            return
        if any(e.type == EVENT_OPENED for e in self._events_of(request)):
            return
        # Si a la vez se respondió, `replace` no escribe: la respuesta ya lleva su historial.
        self._store.replace(
            request.note(self._sealed_events(request, _event(EVENT_OPENED, now, visit)))
        )


class FindShared(_Base):
    """Quien abre el enlace para ver: el nombre del documento, quién lo envía y el PDF."""

    def find(self, token: str) -> SharedView:
        now = self._now()
        request = self._of_signer(token, now, KIND_SHARE)
        return SharedView(
            document_name=self._text_of(request, "document_name"),
            sender_name=self._text_of(request, "sender_name"),
            expires_at=request.delete_after,
        )

    def find_document(self, token: str) -> bytes:
        now = self._now()
        return self._bytes_of(self._of_signer(token, now, KIND_SHARE), "document")


class SignDocument(_Base):
    def __init__(
        self,
        store: SignRequestStore,
        clock: Clock,
        cipher: Cipher,
        timestamper: Timestamper | None = None,
    ) -> None:
        super().__init__(store, clock, cipher)
        self._timestamper = timestamper

    def sign(
        self, token: str, document: bytes, *, consent: bool, visit: Visit = NO_VISIT
    ) -> Signed:
        """Guarda el documento firmado. Sin `consent` (aceptar firmar de forma electrónica) no firma."""
        now = self._now()
        request = self._of_signer(token, now, KIND_DOCUMENT)
        if not request.is_waiting():
            raise already_answered()
        check_pdf(document, MAX_SIGNED_BYTES)
        if not consent:
            raise consent_required()
        signed_sha256 = digest_bytes(document)
        stamp = self._stamp(signed_sha256)
        sealed = {
            "signed": self._cipher.seal(document),
            **self._sealed_events(
                request, _event(EVENT_CONSENT, now, visit), _event(EVENT_SIGNED, now, visit)
            ),
        }
        if stamp:
            sealed["stamp"] = self._cipher.seal(_text(_stamp_to_text(stamp)))
        self._answer(request.answer_with_signature(now, sealed, signed_sha256))
        return Signed(now, request.document_sha256, signed_sha256, stamp)

    def _stamp(self, signed_sha256: str) -> Stamp | None:
        """Sello de la huella, o `None` si no hay sellador o la autoridad falla (la firma sale igual)."""
        if self._timestamper is None:
            return None
        try:
            return self._timestamper.seal(bytes.fromhex(signed_sha256))
        except Exception as error:  # noqa: BLE001 - la firma no depende del sello
            # Solo el tipo: el detalle podría repetir datos de la autoridad.
            logger.warning("Firma sin sello de tiempo (%s)", type(error).__name__)
            return None


class GivePhoneSignature(_Base):
    def give(self, token: str, png: bytes) -> datetime:
        now = self._now()
        request = self._of_signer(token, now, KIND_SIGNATURE)
        if not request.is_waiting():
            raise already_answered()
        check_png(png)
        self._answer(request.answer_with_signature(now, {"png": self._cipher.seal(png)}))
        return now


class DeclineToSign(_Base):
    def decline(self, token: str, reason: str, visit: Visit = NO_VISIT) -> datetime:
        now = self._now()
        request = self._of_signer(token, now, KIND_DOCUMENT)
        if not request.is_waiting():
            raise already_answered()
        sealed = {
            "reason": self._cipher.seal(_text(reason)),
            **self._sealed_events(request, _event(EVENT_DECLINED, now, visit)),
        }
        self._answer(request.decline(now, sealed))
        return now


class FindForSender(_Base):
    def find(self, token: str) -> SenderView:
        now = self._now()
        request = self._of_sender(token, now)
        signer_name = self._text_of(request, "signer_name")
        record = None
        if request.kind == KIND_DOCUMENT and request.status == SIGNED and request.answered_at:
            record = SignRecord(
                signer_name,
                request.answered_at,
                request.document_sha256,
                request.signed_sha256,
                _stamp_from_text(self._text_of(request, "stamp")),
                self._events_of(request),
            )
        return SenderView(
            kind=request.kind,
            status=request.status,
            signer_name=signer_name,
            sent_at=request.created_at,
            answered_at=request.answered_at,
            reason=self._text_of(request, "reason") if request.status == DECLINED else "",
            record=record,
            expires_at=request.delete_after,
        )

    def find_signed_document(self, token: str) -> bytes:
        now = self._now()
        request = self._of_sender(token, now, KIND_DOCUMENT)
        if request.status != SIGNED:
            raise not_signed()
        return self._bytes_of(request, "signed")


class CollectPhoneSignature(_Base):
    def collect(self, token: str) -> bytes:
        now = self._now()
        request = self._of_sender(token, now, KIND_SIGNATURE)
        if request.status != SIGNED:
            raise not_signed()
        png = self._bytes_of(request, "png")
        if not self._store.remove(request.sender_hash):
            raise not_found()
        return png


class ForgetSent(_Base):
    def forget(self, client_id: str) -> int:
        self._now()
        return self._store.remove_by_client(digest(client_id))

    def forget_expired(self) -> int:
        """Borra los envíos vencidos y devuelve cuántos."""
        return self._store.remove_gone(self._clock.now())
