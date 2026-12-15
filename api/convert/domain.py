"""Reglas de la conversión a PDF: tipos admitidos, tamaño, límite diario, comando y errores."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Protocol

MAX_FILE_BYTES = 20 * 1024 * 1024
DAILY_LIMIT_PER_CLIENT = 20
DAILY_LIMIT_PER_IP = 20
DOCUMENT_EXTENSIONS = frozenset(
    {
        "doc",
        "docx",
        "odt",
        "rtf",
        "txt",
        "pages",
        "xls",
        "xlsx",
        "ods",
        "csv",
        "ppt",
        "pptx",
        "odp",
        "key",
        "numbers",
    }
)

FILE_TOO_LARGE_MESSAGE = "El archivo pasa de 20 MB"
UNSUPPORTED_TYPE_MESSAGE = "Este tipo de archivo no se puede convertir"
EMPTY_FILE_MESSAGE = "No hay ningún archivo que convertir"
CONVERSION_FAILED_MESSAGE = "Este archivo no se puede convertir"
LIMIT_MESSAGE = "Límite de hoy alcanzado"


class ConvertError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def file_too_large() -> ConvertError:
    return ConvertError("FILE_TOO_LARGE", "VALIDATION", FILE_TOO_LARGE_MESSAGE)


def unsupported_type() -> ConvertError:
    return ConvertError("UNSUPPORTED_TYPE", "VALIDATION", UNSUPPORTED_TYPE_MESSAGE)


def empty_file() -> ConvertError:
    return ConvertError("EMPTY_FILE", "VALIDATION", EMPTY_FILE_MESSAGE)


def conversion_failed() -> ConvertError:
    return ConvertError("CONVERSION_FAILED", "VALIDATION", CONVERSION_FAILED_MESSAGE)


def limit_reached() -> ConvertError:
    return ConvertError("LIMIT_REACHED", "RATE_LIMITED", LIMIT_MESSAGE)


def extension_of(filename: str) -> str:
    """Extensión del nombre en minúsculas y sin punto; vacía si no tiene."""
    name = filename.strip()
    if "." not in name:
        return ""
    return name.rsplit(".", 1)[1].strip().lower()


@dataclass(frozen=True)
class ConvertCommand:
    content: bytes
    extension: str
    client_id: str
    ip: str

    @classmethod
    def create(
        cls, filename: str, content: bytes, client_id: str, ip: str
    ) -> ConvertCommand:
        if not filename or not filename.strip() or not content:
            raise empty_file()
        if len(content) > MAX_FILE_BYTES:
            raise file_too_large()
        extension = extension_of(filename)
        if extension not in DOCUMENT_EXTENSIONS:
            raise unsupported_type()
        return cls(content, extension, client_id, ip)


@dataclass(frozen=True)
class DailyUsage:
    """Conversiones contadas hoy para una persona y una IP."""

    client: int
    ip: int


@dataclass(frozen=True)
class DailyLimits:
    """Conversiones diarias permitidas por persona y por IP."""

    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP


def allows(usage: DailyUsage, limits: DailyLimits) -> bool:
    """Dice si todavía caben más conversiones hoy."""
    return usage.client < limits.client and usage.ip < limits.ip


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def try_acquire(
        self, day: date, client_id: str, ip: str, limits: DailyLimits
    ) -> bool:
        """Cuenta una conversión si cabe, en una sola operación; dice si la contó."""
        ...

    def release(self, day: date, client_id: str, ip: str) -> None:
        """Devuelve una conversión contada ese día por `try_acquire`."""
        ...
