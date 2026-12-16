"""Reglas de los envíos a firmar y de las firmas por móvil: estados, plazos, límites y errores."""

from __future__ import annotations

import hashlib
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from types import MappingProxyType

MAX_DOCUMENT_BYTES = 10 * 1024 * 1024
MAX_SIGNED_BYTES = 12 * 1024 * 1024
MAX_SIGNATURE_BYTES = 300 * 1024
MAX_BLANKS = 20
DAILY_CREATION_LIMIT = 20

UNANSWERED_TTL = timedelta(days=30)
ANSWERED_TTL = timedelta(days=7)
PHONE_TTL = timedelta(minutes=15)
SHARE_TTL = timedelta(days=7)

KIND_DOCUMENT = "document"
KIND_SIGNATURE = "signature"
KIND_SHARE = "share"
WAITING = "waiting"
SHARED = "shared"
SIGNED = "signed"
DECLINED = "declined"

# Campos personales que solo existen sellados (cifrados) en el almacén.
SEALED_FIELDS = (
    "document",
    "signed",
    "signer_name",
    "sender_name",
    "document_name",
    "spot",
    "blanks",
    "reason",
    "png",
    "stamp",
    "events",
)

# El historial de un envío a firmar: qué pasó, cuándo y desde qué IP y navegador.
EVENT_SENT = "sent"
EVENT_OPENED = "opened"
EVENT_CONSENT = "consent"
EVENT_SIGNED = "signed"
EVENT_DECLINED = "declined"
MAX_USER_AGENT = 300
MAX_IP = 64

_TTL_BY_KIND = {KIND_SIGNATURE: PHONE_TTL, KIND_SHARE: SHARE_TTL}

_PDF_MAGIC = b"%PDF-"
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


class SignRequestError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def not_found() -> SignRequestError:
    return SignRequestError("NOT_FOUND", "NOT_FOUND", "El enlace no existe o ha caducado")


def already_answered() -> SignRequestError:
    return SignRequestError("ALREADY_ANSWERED", "CONFLICT", "Ya está respondido")


def not_signed() -> SignRequestError:
    return SignRequestError("NOT_SIGNED", "CONFLICT", "Aún no está firmado")


def bad_document(message: str = "El archivo no es válido") -> SignRequestError:
    return SignRequestError("BAD_DOCUMENT", "VALIDATION", message)


def too_large(message: str = "El archivo es demasiado grande") -> SignRequestError:
    return SignRequestError("TOO_LARGE", "VALIDATION", message)


def consent_required() -> SignRequestError:
    return SignRequestError(
        "CONSENT_REQUIRED", "VALIDATION", "Hace falta aceptar la firma electrónica"
    )


def rate_limited() -> SignRequestError:
    return SignRequestError("RATE_LIMITED", "RATE_LIMITED", "Límite de hoy alcanzado")


def digest(text: str) -> str:
    """SHA-256 en hexadecimal de un texto (tokens e ids de cliente)."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def digest_bytes(content: bytes) -> str:
    """SHA-256 en hexadecimal de un documento."""
    return hashlib.sha256(content).hexdigest()


def check_pdf(content: bytes, limit: int) -> None:
    if len(content) > limit:
        raise too_large()
    if not content.startswith(_PDF_MAGIC):
        raise bad_document("El archivo no es un PDF")


def check_png(content: bytes) -> None:
    if len(content) > MAX_SIGNATURE_BYTES:
        raise too_large()
    if not content.startswith(_PNG_MAGIC):
        raise bad_document("La firma no es una imagen PNG")


@dataclass(frozen=True)
class SignRequest:
    """Un envío a firmar (`document`), una firma por móvil (`signature`) o un envío solo para ver (`share`).

    Inmutable: responder devuelve otro. Lo personal vive en `sealed`, ya cifrado.
    """

    kind: str
    status: str
    signer_hash: str
    sender_hash: str
    client_hash: str
    created_at: datetime
    delete_after: datetime
    answered_at: datetime | None = None
    document_sha256: str = ""
    signed_sha256: str = ""
    sealed: Mapping[str, bytes] = field(default_factory=dict)

    def __post_init__(self) -> None:
        object.__setattr__(self, "sealed", MappingProxyType(dict(self.sealed)))

    @classmethod
    def start(
        cls,
        kind: str,
        signer_hash: str,
        sender_hash: str,
        client_hash: str,
        now: datetime,
        document_sha256: str = "",
        sealed: Mapping[str, bytes] | None = None,
    ) -> SignRequest:
        ttl = _TTL_BY_KIND.get(kind, UNANSWERED_TTL)
        return cls(
            kind=kind,
            # Un envío solo para ver no espera respuesta: nace `shared` y nunca se responde.
            status=SHARED if kind == KIND_SHARE else WAITING,
            signer_hash=signer_hash,
            sender_hash=sender_hash,
            client_hash=client_hash,
            created_at=now,
            delete_after=now + ttl,
            document_sha256=document_sha256,
            sealed=sealed or {},
        )

    def is_gone(self, now: datetime) -> bool:
        return now >= self.delete_after

    def is_waiting(self) -> bool:
        return self.status == WAITING

    def answer_with_signature(
        self, now: datetime, sealed: Mapping[str, bytes], signed_sha256: str = ""
    ) -> SignRequest:
        self._require_waiting()
        return replace(
            self,
            status=SIGNED,
            answered_at=now,
            delete_after=self._after_answer(now),
            signed_sha256=signed_sha256,
            sealed={**self.sealed, **sealed},
        )

    def note(self, sealed: Mapping[str, bytes]) -> SignRequest:
        """El mismo envío, aún esperando, con otros campos sellados (el historial tras abrirlo)."""
        self._require_waiting()
        return replace(self, sealed={**self.sealed, **sealed})

    def decline(self, now: datetime, sealed: Mapping[str, bytes]) -> SignRequest:
        self._require_waiting()
        return replace(
            self,
            status=DECLINED,
            answered_at=now,
            delete_after=self._after_answer(now),
            sealed={**self.sealed, **sealed},
        )

    def _after_answer(self, now: datetime) -> datetime:
        if self.kind == KIND_SIGNATURE:
            return self.delete_after
        return now + ANSWERED_TTL

    def _require_waiting(self) -> None:
        if self.status != WAITING:
            raise already_answered()
