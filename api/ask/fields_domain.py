"""Mapa de huecos (#224): de quién es cada hueco vacío del documento y qué dato lleva.

Sin frameworks ni SDK. La web manda el texto de cada página con la altura de cada línea y la
lista de huecos vacíos (celdas, recuadros, bloques con título y huecos junto a una etiqueta);
el modelo dice, para cada uno, de quién es (`me`, `other_party`, `booking` o `skip`), qué tipo
de dato lleva y qué pregunta corta lo pide. Con la respuesta de la persona a una pregunta, el
modelo saca los valores de cada hueco.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from api.ask.domain import AskError, invalid_request

OWNERS = ("me", "other_party", "booking", "skip")
FIELD_TYPES = (
    "name",
    "dni",
    "address",
    "email",
    "phone",
    "iban",
    "date",
    "datetime",
    "checkin",
    "checkout",
    "nights",
    "price",
    "supplement",
    "total",
    "deposit",
    "count",
    "text",
)
FORMULAS = ("nights", "total")
SPOT_KINDS = ("cell", "box", "block", "gap", "field")

MAX_SPOTS = 150
MAX_FIELD_PAGES = 40
MAX_LINES_PER_PAGE = 200
MAX_LINE_CHARS = 300
MAX_LABEL_CHARS = 200
MAX_HEADING_CHARS = 120
MAX_QUESTION_CHARS = 120
MAX_ANSWER_CHARS = 600
MAX_VALUE_CHARS = 200
MAX_ROLE_CHARS = 40
MAX_FIELD_DOCUMENT_CHARS = 24_000
# Páginas en imagen de baja resolución que acompañan al texto: como mucho 3, de unos 100 KB cada una.
MAX_FIELD_IMAGES = 3
MAX_IMAGE_BYTES = 300_000
IMAGE_TYPES = ("image/jpeg", "image/png")
# Por debajo de esta confianza, la web pregunta en vez de rellenar.
LOW_CONFIDENCE = 0.6

_ID = re.compile(r"^[A-Za-z0-9:_.-]{1,80}$")
_MARKER = re.compile(r"\{\{[^{}]*\}\}")

# La pregunta por defecto de cada tipo, si el modelo no da una que valga.
DEFAULT_QUESTIONS = {
    "name": "¿Nombre y apellidos?",
    "dni": "¿DNI, NIE o pasaporte?",
    "address": "¿Domicilio?",
    "email": "¿Correo electrónico?",
    "phone": "¿Teléfono?",
    "iban": "¿IBAN?",
    "date": "¿Qué fecha?",
    "datetime": "¿Qué fecha y hora?",
    "checkin": "¿Fecha de entrada?",
    "checkout": "¿Fecha de salida?",
    "nights": "¿Cuántas noches?",
    "price": "¿Precio por noche?",
    "supplement": "¿Suplementos?",
    "total": "¿Importe total?",
    "deposit": "¿Depósito?",
    "count": "¿Cuántas personas?",
    "text": "¿Qué pongo aquí?",
}


@dataclass(frozen=True)
class FieldLine:
    y: float
    text: str


@dataclass(frozen=True)
class FieldPage:
    page: int
    lines: tuple[FieldLine, ...]


@dataclass(frozen=True)
class FieldSpot:
    id: str
    page: int
    kind: str
    label: str
    heading: str
    x: float
    y: float
    w: float
    h: float


@dataclass(frozen=True)
class FieldImage:
    page: int
    media_type: str
    data: str  # base64


_MAGIC = {"image/jpeg": b"\xff\xd8\xff", "image/png": b"\x89PNG"}


def valid_image(image: FieldImage) -> bool:
    """Dice si la imagen es un JPEG o un PNG de verdad, en base64 y de tamaño razonable."""
    import base64
    import binascii

    try:
        raw = base64.b64decode(image.data, validate=True)
    except (binascii.Error, ValueError):
        return False
    magic = _MAGIC.get(image.media_type)
    return bool(magic) and raw.startswith(magic) and len(raw) <= MAX_IMAGE_BYTES


@dataclass(frozen=True)
class MapCommand:
    client_id: str
    ip: str
    page_count: int
    pages: tuple[FieldPage, ...]
    spots: tuple[FieldSpot, ...]
    images: tuple[FieldImage, ...] = ()
    # Idioma del chat («en»): las preguntas del mapa salen en él. Vacío, en español.
    language: str = ""

    @classmethod
    def create(
        cls,
        client_id: str,
        ip: str,
        page_count: int,
        pages: Sequence[FieldPage],
        spots: Sequence[FieldSpot],
        images: Sequence[FieldImage] = (),
        language: str = "",
    ) -> MapCommand:
        if len(images) > MAX_FIELD_IMAGES or not all(
            1 <= image.page <= page_count and valid_image(image) for image in images
        ):
            raise invalid_request("Imagen de página no válida")
        if not spots:
            raise invalid_request("No hay huecos que leer")
        if len(spots) > MAX_SPOTS or len(pages) > MAX_FIELD_PAGES:
            raise invalid_request("Demasiados huecos o páginas")
        ids = [spot.id for spot in spots]
        if len(set(ids)) != len(ids) or not all(_ID.match(i) for i in ids):
            raise invalid_request("Ids de hueco repetidos o no válidos")
        for spot in spots:
            if not 1 <= spot.page <= page_count or spot.kind not in SPOT_KINDS:
                raise invalid_request("Hueco fuera del documento")
        for page in pages:
            if not 1 <= page.page <= page_count:
                raise invalid_request("Página fuera del documento")
        if language not in ("", "es", "en"):
            raise invalid_request("Idioma no admitido")
        return cls(
            client_id,
            ip,
            page_count,
            tuple(pages),
            tuple(spots),
            tuple(images),
            "" if language == "es" else language,
        )

    @property
    def spot_ids(self) -> frozenset[str]:
        return frozenset(spot.id for spot in self.spots)


def _one_line(text: str, limit: int) -> str:
    return " ".join(str(text).split())[:limit]


def document_texts(command: MapCommand) -> list[str]:
    """Los textos que se enmascaran juntos: cada línea de cada página, cada etiqueta y cada título."""
    texts: list[str] = []
    for page in command.pages:
        texts.extend(line.text for line in page.lines)
    for spot in command.spots:
        texts.extend([spot.label, spot.heading])
    return texts


# Cómo se describe cada hueco al modelo: dónde va el valor respecto a su etiqueta.
_LAYOUT = {
    "cell": lambda label: f"celda de valor de la fila de tabla «{label}»",
    "box": lambda label: f"área del recuadro «{label}»",
    "block": lambda label: f"espacio bajo el título «{label}»",
    "gap": lambda label: f"línea tras la etiqueta «{label}»",
    "field": lambda label: f"campo del formulario «{label}»",
}


def compose_field_document(
    command: MapCommand, masked: Sequence[str] | None = None
) -> str:
    """El documento para el modelo: cada página con la altura de cada línea (de arriba abajo, en
    puntos desde el pie) y después los huecos, cada uno con su id, página, tipo, recuadro,
    título cercano y etiqueta. `masked`, si se da, son los textos de `document_texts` ya
    enmascarados y en el mismo orden."""
    texts = list(masked) if masked is not None else document_texts(command)
    at = 0
    parts = [f'<document pages="{command.page_count}">']
    for page in command.pages:
        parts.append(f"[Página {page.page}]")
        for line in page.lines:
            text = _one_line(texts[at], MAX_LINE_CHARS)
            at += 1
            if text:
                parts.append(f"y={round(line.y)} | {text}")
    parts.append("</document>")
    parts.append("<spots>")
    for spot in command.spots:
        label = _one_line(texts[at], MAX_LABEL_CHARS)
        heading = _one_line(texts[at + 1], MAX_HEADING_CHARS)
        at += 2
        parts.append(
            f"{spot.id} | página {spot.page} | {_LAYOUT[spot.kind](label or '-')} | "
            f"x={round(spot.x)} y={round(spot.y)} w={round(spot.w)} h={round(spot.h)} | "
            f"título: {heading or '-'}"
        )
    parts.append("</spots>")
    document = "\n".join(parts)
    if len(document) > MAX_FIELD_DOCUMENT_CHARS:
        raise AskError(
            "DOCUMENT_TOO_LONG", "VALIDATION", "El documento es demasiado largo"
        )
    return document


def clean_question(question: str, field: str) -> str:
    """La pregunta del modelo, en una línea, o la del tipo si viene vacía, larga o con un marcador:
    una pregunta nunca enseña un dato del documento."""
    text = _one_line(question or "", MAX_QUESTION_CHARS + 1)
    if not text or len(text) > MAX_QUESTION_CHARS or _MARKER.search(text):
        return DEFAULT_QUESTIONS[field]
    return text


@dataclass(frozen=True)
class AnswerField:
    id: str
    field: str
    label: str
    question: str


@dataclass(frozen=True)
class AnswerCommand:
    client_id: str
    ip: str
    answer: str
    fields: tuple[AnswerField, ...]
    today: date

    @classmethod
    def create(
        cls,
        client_id: str,
        ip: str,
        answer: str,
        fields: Sequence[AnswerField],
        today: date,
    ) -> AnswerCommand:
        text = answer.strip()
        if not text or len(text) > MAX_ANSWER_CHARS:
            raise invalid_request("La respuesta está vacía o es demasiado larga")
        if not fields or len(fields) > MAX_SPOTS:
            raise invalid_request("No hay huecos que rellenar")
        ids = [f.id for f in fields]
        if len(set(ids)) != len(ids) or not all(_ID.match(i) for i in ids):
            raise invalid_request("Ids de hueco repetidos o no válidos")
        if any(f.field not in FIELD_TYPES for f in fields):
            raise invalid_request("Tipo de dato desconocido")
        return cls(client_id, ip, text, tuple(fields), today)


def compose_answer_request(command: AnswerCommand, masked_answer: str) -> str:
    lines = [f"Hoy: {command.today.isoformat()}", "<fields>"]
    for f in command.fields:
        lines.append(
            f"{f.id} | {f.field} | etiqueta: {_one_line(f.label, MAX_LABEL_CHARS) or '-'} | "
            f"pregunta: {_one_line(f.question, MAX_QUESTION_CHARS) or '-'}"
        )
    lines.append("</fields>")
    lines.append(f"<answer>{_one_line(masked_answer, MAX_ANSWER_CHARS)}</answer>")
    return "\n".join(lines)


_DATE = re.compile(r"^\d{2}/\d{2}/\d{4}( \d{2}:\d{2})?$")
_NUMBER = re.compile(r"^\d+([.,]\d{1,2})?$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE = re.compile(r"^\+?[\d ]{9,15}$")


def value_fits(field: str, value: str) -> bool:
    """Dice si un valor tiene la forma de su tipo: nunca va a un hueco un valor de otro tipo."""
    text = value.strip()
    if not text or len(text) > MAX_VALUE_CHARS:
        return False
    if _MARKER.search(text):
        return False
    if field in ("date", "checkin", "checkout"):
        return bool(_DATE.match(text)) and len(text) == 10
    if field == "datetime":
        return bool(_DATE.match(text))
    if field in ("nights",):
        return text.isdigit() and 0 < int(text) < 400
    if field in ("price", "supplement", "total", "deposit"):
        return bool(_NUMBER.match(text))
    if field == "email":
        return bool(_EMAIL.match(text))
    if field == "phone":
        return bool(_PHONE.match(text))
    if field == "dni":
        return bool(re.fullmatch(r"[A-Za-z0-9 -]{5,20}", text))
    return True
