"""Reglas del código para firmar: quien envía pide que la persona confirme con un código de 6 cifras
que llega a su móvil (SMS) o a su correo. Puro: sin red, sin base de datos y sin frameworks."""

from __future__ import annotations

import hashlib
import hmac
import re
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from types import MappingProxyType

from api.sign_requests.domain import SignRequestError

CODE_LENGTH = 6
CODE_TTL = timedelta(minutes=10)
MAX_ATTEMPTS = 5  # por código; uno nuevo empieza de cero
MAX_SENDS = 5  # códigos por envío a firmar: como mucho 25 intentos en total
RESEND_AFTER = timedelta(seconds=30)
_HASH_ROUNDS = 100_000

SMS = "sms"
EMAIL = "email"
CHANNELS = (SMS, EMAIL)

CODE_SENT = "code_sent"
CODE_VERIFIED = "code_verified"

# Lo personal del código solo existe sellado (cifrado) en el almacén.
CODE_SEALED_FIELDS = ("destination", "masked", "events")

# Prefijos a los que se mandan SMS: España, la UE y el EEE, Reino Unido y Suiza (como en Clipito para Mac).
SMS_COUNTRIES = ["34", "351", "33", "49", "39", "44", "353", "31", "32", "352", "41", "43", "45", "46", "47", "48", "30", "420", "421", "36", "40", "359", "385", "386", "372", "371", "370", "356", "357", "358", "354", "423"]

_EMAIL = re.compile(r"^[^\s@<>,;\"']{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$")


def code_required() -> SignRequestError:
    return SignRequestError("CODE_REQUIRED", "FORBIDDEN", "Falta el código")


def wrong_code(left: int) -> SignRequestError:
    error = SignRequestError("WRONG_CODE", "VALIDATION", "El código no es correcto")
    error.extra = {"left": left}  # type: ignore[attr-defined]
    return error


def code_expired() -> SignRequestError:
    return SignRequestError("CODE_EXPIRED", "VALIDATION", "El código ha caducado")


def code_locked() -> SignRequestError:
    return SignRequestError("CODE_LOCKED", "RATE_LIMITED", "Demasiados intentos")


def too_soon(seconds: int) -> SignRequestError:
    error = SignRequestError("TOO_SOON", "RATE_LIMITED", "Espera un poco para pedir otro código")
    error.extra = {"resend_in": seconds}  # type: ignore[attr-defined]
    return error


def no_more_codes() -> SignRequestError:
    return SignRequestError("NO_MORE_CODES", "RATE_LIMITED", "Ya se han enviado todos los códigos")


def bad_destination(message: str = "Revisa el número o el correo") -> SignRequestError:
    return SignRequestError("BAD_DESTINATION", "VALIDATION", message)


def channel_off() -> SignRequestError:
    return SignRequestError("CHANNEL_OFF", "VALIDATION", "Ese canal no está disponible")


def code_exists() -> SignRequestError:
    return SignRequestError("CODE_EXISTS", "CONFLICT", "Este envío ya pide un código")


def code_not_sent() -> SignRequestError:
    return SignRequestError("CODE_NOT_SENT", "UNAVAILABLE", "No se ha podido enviar el código")


# ---------------------------------------------------------------- destinos


def phone_e164(raw: str) -> str | None:
    """Un móvil en E.164 («+34612345678»). Los españoles pueden venir sin +34. `None` si no lo es o no recibe SMS."""
    text = re.sub(r"[\s().\-/]", "", str(raw or "").strip())
    if text.startswith("00"):
        text = f"+{text[2:]}"
    if re.fullmatch(r"[67]\d{8}", text):
        text = f"+34{text}"
    elif re.fullmatch(r"34[67]\d{8}", text):
        text = f"+{text}"
    if not re.fullmatch(r"\+[1-9]\d{6,14}", text):
        return None
    if not any(text.startswith(f"+{prefix}") for prefix in SMS_COUNTRIES):
        return None
    if text.startswith("+34") and not re.fullmatch(r"\+34(6\d|7[1-4])\d{7}", text):
        return None  # un fijo español no recibe SMS
    return text


def clean_email(raw: str) -> str | None:
    text = str(raw or "").strip()
    if len(text) > 254 or not _EMAIL.fullmatch(text):
        return None
    local, domain = text.rsplit("@", 1)
    return f"{local}@{domain.lower()}"


def clean_destination(channel: str, raw: str) -> str:
    """El destino listo para enviar, o `bad_destination`."""
    if channel == SMS:
        value = phone_e164(raw)
    elif channel == EMAIL:
        value = clean_email(raw)
    else:
        raise channel_off()
    if value is None:
        raise bad_destination()
    return value


def mask(channel: str, destination: str) -> str:
    """«···123» para un móvil; «l···@gmail.com» para un correo."""
    if channel == SMS:
        return f"···{destination[-3:]}"
    local, domain = destination.rsplit("@", 1)
    return f"{local[:1]}···@{domain}"


# ---------------------------------------------------------------- códigos


def hash_code(code: str, salt: str) -> str:
    """El código guardado: PBKDF2-SHA256 con la huella del envío como sal; nunca el código."""
    derived = hashlib.pbkdf2_hmac("sha256", code.encode("ascii"), f"clipito-code:{salt}".encode(), _HASH_ROUNDS)
    return derived.hex()


def is_code(text: str) -> bool:
    return bool(re.fullmatch(rf"\d{{{CODE_LENGTH}}}", text or ""))


def same_code(code: str, salt: str, code_hash: str) -> bool:
    return bool(code_hash) and is_code(code) and hmac.compare_digest(hash_code(code, salt), code_hash)


@dataclass(frozen=True)
class CodeEvent:
    """Una línea del registro: se envió o se confirmó un código, cuándo (UTC), por dónde y a qué destino enmascarado."""

    type: str
    at: datetime
    channel: str
    to: str


@dataclass(frozen=True)
class CodeCheck:
    """Lo que pide un envío a firmar con código. Inmutable: cada paso devuelve otro.

    `sealed` lleva cifrados el destino, el destino enmascarado y el registro de eventos.
    """

    signer_hash: str
    client_hash: str
    channel: str
    created_at: datetime
    delete_after: datetime
    code_hash: str = ""
    code_expires_at: datetime | None = None
    attempts: int = 0
    sends: int = 0
    last_sent_at: datetime | None = None
    verified_at: datetime | None = None
    sealed: Mapping[str, bytes] = field(default_factory=dict)

    def __post_init__(self) -> None:
        object.__setattr__(self, "sealed", MappingProxyType(dict(self.sealed)))

    @property
    def verified(self) -> bool:
        return self.verified_at is not None

    def is_gone(self, now: datetime) -> bool:
        return now >= self.delete_after

    def has_live_code(self, now: datetime) -> bool:
        return bool(self.code_hash) and self.code_expires_at is not None and now < self.code_expires_at

    def is_locked(self) -> bool:
        return self.attempts >= MAX_ATTEMPTS

    def resend_in(self, now: datetime) -> int:
        """Segundos que faltan para poder pedir otro código (0 si ya se puede)."""
        if self.last_sent_at is None:
            return 0
        left = (self.last_sent_at + RESEND_AFTER - now).total_seconds()
        return max(0, int(left + 0.999))

    def check_can_send(self, now: datetime) -> None:
        wait = self.resend_in(now)
        if wait:
            raise too_soon(wait)
        if self.sends >= MAX_SENDS:
            raise no_more_codes()

    def with_code(self, code_hash: str, now: datetime, sealed: Mapping[str, bytes]) -> CodeCheck:
        return replace(
            self,
            code_hash=code_hash,
            code_expires_at=now + CODE_TTL,
            attempts=0,
            sends=self.sends + 1,
            last_sent_at=now,
            sealed={**self.sealed, **sealed},
        )

    def confirmed(self, now: datetime, sealed: Mapping[str, bytes]) -> CodeCheck:
        return replace(self, verified_at=now, code_hash="", code_expires_at=None, sealed={**self.sealed, **sealed})
