"""Datos de una imagen: la persona adjunta una foto, una captura o un PDF escaneado en vez de
escribir sus datos, y el modelo los lee.

La web reduce cada imagen a 1568 px de lado como mucho y la manda en JPEG; un PDF escaneado,
sus 3 primeras páginas. Nada de la imagen se guarda ni va a las trazas.
"""

from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from api.ask.domain import invalid_request
from api.ask.fields_domain import IMAGE_TYPES, MAX_VALUE_CHARS, FieldImage, value_fits

DETAIL_KEYS = ("name", "dni", "address", "email", "phone", "iban")
# Como mucho 3 imágenes (las 3 primeras páginas de un PDF) y 2 MB de cuerpo en total.
MAX_DETAIL_IMAGES = 3
MAX_DETAIL_IMAGE_BYTES = 1_400_000
MAX_DETAILS_BODY_BYTES = 2 * 1024 * 1024
MAX_DETAILS_TEXT_CHARS = 600

_MAGIC = {"image/jpeg": b"\xff\xd8\xff", "image/png": b"\x89PNG"}
_MARKER = re.compile(r"\{\{[^{}]*\}\}")
_IBAN = re.compile(r"^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$")
_ID = re.compile(r"^[XYZ]?\d{7,8}[A-Z]$")


def _valid_image(image: FieldImage) -> bool:
    try:
        raw = base64.b64decode(image.data, validate=True)
    except (binascii.Error, ValueError):
        return False
    magic = _MAGIC.get(image.media_type)
    return bool(magic) and raw.startswith(magic) and len(raw) <= MAX_DETAIL_IMAGE_BYTES


@dataclass(frozen=True)
class ReadCommand:
    client_id: str
    ip: str
    images: tuple[FieldImage, ...]

    @classmethod
    def create(
        cls, client_id: str, ip: str, images: Sequence[FieldImage]
    ) -> ReadCommand:
        if not images or len(images) > MAX_DETAIL_IMAGES:
            raise invalid_request("Hace falta de una a tres imágenes")
        if not all(
            image.media_type in IMAGE_TYPES and _valid_image(image) for image in images
        ):
            raise invalid_request("Imagen no válida")
        return cls(client_id, ip, tuple(images))


def _one_line(value: str) -> str:
    return " ".join(value.split())


def clean_details(raw: Any) -> tuple[dict[str, str], str]:
    """Los datos que tienen la forma de su tipo y el texto leído, recortado. Lo que no la tiene
    se descarta: nunca va a un hueco un valor de otro tipo."""
    if not isinstance(raw, dict):
        return {}, ""
    details: dict[str, str] = {}
    for key in DETAIL_KEYS:
        value = raw.get(key)
        if not isinstance(value, str):
            continue
        text = _one_line(value)
        if not text or len(text) > MAX_VALUE_CHARS or _MARKER.search(text):
            continue
        if key == "dni":
            text = text.upper().replace(" ", "").replace("-", "")
            if not _ID.match(text):
                continue
        elif key == "iban":
            text = text.upper().replace(" ", "")
            if not _IBAN.match(text):
                continue
        elif key in ("email", "phone") and not value_fits(key, text):
            continue
        details[key] = text
    note = raw.get("text")
    lines = (
        [_one_line(line) for line in note.splitlines()] if isinstance(note, str) else []
    )
    text = "\n".join(line for line in lines if line)[:MAX_DETAILS_TEXT_CHARS]
    return details, text
