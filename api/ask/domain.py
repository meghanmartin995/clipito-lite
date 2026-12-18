"""Reglas de la caja de peticiones: límites diarios, comando, páginas que ve el modelo y errores."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from typing import Any, Protocol

DAILY_LIMIT_PER_CLIENT = 50
DAILY_LIMIT_PER_IP = 50
DAILY_LIMIT_APP = 500
DAILY_QUESTION_LIMIT = 20
MAX_TRANSLATION_CHARS = 8_000
MAX_DOCUMENT_CHARS = 12_000
MIN_REPEATED_LINE_CHARS = 12
REPEATED_LINE_TIMES = 3
MAX_REQUEST_CHARS = 1_000
# Primera línea de la nota del envío (`sendContext` de web/src/send/service.js); el control
# de citas (`SEND_STATUS_HEADING` de api/guards/output.py) la reconoce.
SEND_STATUS_HEADING = "Estado del envío a firmar de este documento:"
MONTHLY_BUDGET_USD = 10.0
# Modelos que la persona elige en la caja (#216): Haiku, por defecto, o Sonnet. La API solo
# acepta estos nombres; los ids de Anthropic de cada uno salen del entorno (`api/ask/wiring.py`).
MODEL_CHOICES = ("sonnet", "haiku")
# Idiomas del chat que la web detecta en lo que escribe la persona.
CHAT_LANGUAGES = ("es", "en")
# Haiku por defecto: en 27 casos medidos, Haiku 5.5 y Sonnet 5.5 resolvieron 26; Sonnet fue
# 2,3 veces más lento y 24 veces más caro.
DEFAULT_MODEL_CHOICE = "haiku"
# Con el gasto del mes en el 70 % del presupuesto o más, la caja usa Haiku aunque se pida
# Sonnet: el resto del mes sigue respondiendo con lo que queda.
FALLBACK_MODEL_CHOICE = "haiku"
FALLBACK_BUDGET_SHARE = 0.7

BLOCKED_MESSAGE = "Solo puedo ayudarte con este documento"
LIMIT_MESSAGE = "Límite de hoy alcanzado"
BUDGET_MESSAGE = "La IA de la demo está en pausa"
ACTIONS_LIMIT_MESSAGE = (
    "Las acciones de hoy se han acabado. Las preguntas siguen funcionando"
)
# Respuesta fija cuando el plan pasa de `max_steps` (8) de shared/tools.json.
TOO_MANY_STEPS_MESSAGE = "Pide como mucho 8 pasos a la vez."
# Respuesta fija cuando una cita no está en el documento o falta (guardrail 3), y la
# que el prompt pide si el documento no dice lo que se pregunta.
NOT_FOUND_MESSAGE = "No lo encuentro en el documento"
# Respuesta fija que el prompt pide ante un dato personal de otra persona.
PRIVATE_DATA_MESSAGE = "No puedo mostrar datos personales de otra persona"
# La que sustituye a «No lo encuentro» si el documento no trae texto (#212): un PDF sin
# capa de texto ni imagen que leer.
NO_TEXT_MESSAGE = "Este documento no tiene texto que pueda leer"
# Respuestas que no afirman nada del contenido: no necesitan cita.
FIXED_ANSWERS = (
    BLOCKED_MESSAGE,
    NOT_FOUND_MESSAGE,
    PRIVATE_DATA_MESSAGE,
    TOO_MANY_STEPS_MESSAGE,
    NO_TEXT_MESSAGE,
)


class AskError(Exception):
    """Error de negocio del módulo, con `code` y `kind` estables."""

    def __init__(self, code: str, kind: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.kind = kind
        self.message = message


def invalid_request(message: str) -> AskError:
    return AskError("INVALID_REQUEST", "VALIDATION", message)


def limit_reached() -> AskError:
    return AskError("LIMIT_REACHED", "RATE_LIMITED", LIMIT_MESSAGE)


def actions_limit_reached() -> AskError:
    return AskError("ACTIONS_LIMIT_REACHED", "RATE_LIMITED", ACTIONS_LIMIT_MESSAGE)


def budget_exhausted() -> AskError:
    return AskError("BUDGET_EXHAUSTED", "RATE_LIMITED", BUDGET_MESSAGE)


@dataclass(frozen=True)
class PageText:
    """Texto de una página del documento, con su número (desde 1)."""

    number: int
    text: str


def compose_document(
    pages: Sequence[PageText],
    current_page: int | None,
    limit: int = MAX_DOCUMENT_CHARS,
) -> str:
    """Une las páginas en un texto con un bloque por página.

    La actual va primero y marcada; el resto, por número. Al pasar del tope se
    pierde antes el final de las últimas páginas que la actual.
    """
    current = [p for p in pages if p.number == current_page]
    others = sorted((p for p in pages if p.number != current_page), key=_number)
    blocks = []
    for page in (*current, *others):
        mark = " (actual)" if page.number == current_page else ""
        blocks.append(f"[Página {page.number}{mark}]\n{page.text}")
    return compact_document("\n\n".join(blocks))[:limit]


_PAGE_MARK = re.compile(r"^(\[Página \d+( \(actual\))?\]|Página \d+( \(actual\))?)$")
# Encabezado de página del texto que llega, con corchetes o sin ellos (la web de antes de #127).
_PAGE_HEADING = re.compile(
    r"^[ \t]*\[?[ \t]*Página[ \t]+(\d+)(?:[ \t]*\(actual\))?[ \t]*\]?[ \t]*$", re.MULTILINE
)


def translation_source(text: str) -> str:
    """El texto que se traduce: cada encabezado de página queda como «[Página N]», sin «(actual)».

    La traducción es una copia para leer; la web la parte por esos encabezados.
    """
    return _PAGE_HEADING.sub(lambda m: f"[Página {m.group(1)}]", text)


def compact_document(text: str) -> str:
    """Quita ruido del texto: espacios de más, líneas vacías seguidas y líneas largas repetidas.

    Una línea de `MIN_REPEATED_LINE_CHARS` o más que aparece `REPEATED_LINE_TIMES` veces
    o más se queda en su primera aparición. Las marcas de página no se quitan.
    """
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.splitlines()]
    counts: dict[str, int] = {}
    for line in lines:
        counts[line] = counts.get(line, 0) + 1
    seen: set[str] = set()
    kept: list[str] = []
    for line in lines:
        repeated = (
            len(line) >= MIN_REPEATED_LINE_CHARS
            and counts[line] >= REPEATED_LINE_TIMES
            and not _PAGE_MARK.match(line)
        )
        if repeated:
            if line in seen:
                continue
            seen.add(line)
        if not line and kept and not kept[-1]:
            continue
        kept.append(line)
    return "\n".join(kept).strip("\n")


def _number(page: PageText) -> int:
    return page.number


def _word_set(text: str) -> frozenset[str]:
    return frozenset(text.split())


# Páginas que ve el modelo cuando la petición trae `pages`: la actual, la primera y las
# que coinciden con la petición, hasta este tope (y `MAX_DOCUMENT_CHARS`).
MAX_PAGES_SENT = 4
# Un documento que cabe en esto va entero: quitar páginas ahorraría menos de 0,0001 $.
SMALL_DOCUMENT_CHARS = 3_000
# Apariciones que cuenta una pista en una página, como mucho.
_MAX_HITS = 3

# Peticiones que necesitan el documento entero: traducir, resumir, de qué trata, revisarlo.
_WHOLE_DOCUMENT = re.compile(
    r"\b(tradu\w*|translat\w*|idiomas?|languages?|ingles|frances|aleman|italiano|"
    r"portugues|catalan|euskera|gallego|english|spanish|espanol|castellano|french|"
    r"german|italian|portuguese|resum\w*|summar\w*|sintetiza\w*|de que (trata|va)|"
    r"que es (esto|este documento|el documento)|"
    r"what(s| is)? (this|it|the document) (is )?about|revis\w*|review\w*|"
    r"(todo|entero|completo) el documento|el documento (entero|completo)|"
    r"(whole|entire|full) document)\b"
)
_QUESTION_START = re.compile(
    r"^[¿¡\s]*(que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|cuando|donde|quien|"
    r"quienes|por que|hay|puedo|tengo|debo|explica\w*|dime|what|which|how|when|where|"
    r"who|why|is|are|do|does|can|should|explain|tell)\b"
)
_PAGE_REFERENCE = re.compile(r"\b(?:paginas?|pags?|pages?|hojas?)\.? ?(\d{1,4})\b")
_QUOTED = re.compile(r"«([^»]{2,})»|\"([^\"]{2,})\"|“([^”]{2,})”|'([^']{2,})'")
_NUMBER_TEXT = re.compile(r"\d[\d.,]*\d|\d")
_WORD = re.compile(r"[a-z0-9]+")
# Palabras que no dicen de qué trata la petición.
_NOT_CUES = _word_set(
    """
    about ademas ahi algo all alli and any aqui are can como con cosa cual cuales
    cuando cuanta cuantas cuanto cuantos debo del dice dices dime document documento
    does donde era esa ese eso esta estan estar estas este esto estos explica explicame
    favor for from fue has have hay hoja hojas how into it's its las les los many mas
    mia mio mis much muy nada nos out pag page pages pagina paginas para pero please
    pone ponen por porfa puede puedes puedo que quien quienes quiero say says ser sin
    sobre some son sus tambien tell tengo that the there this tiene tienes toda todas
    todo todos tus una unas uno unos what when where which who with you your
    """
)
# Acciones y las etiquetas que buscan en las páginas, sobre texto sin tildes: una etiqueta
# es un campo para rellenar («Fecha:», «Firma ____», «Fdo.», «Nombre y apellidos: ___»).
_FIELD = r"[ \t]*(:|_{2,}|\.{3,})"
_ACTION_LABELS = (
    (
        re.compile(r"\b(firm\w*|sign\w*|rubric\w*)"),
        re.compile(rf"\b(firma|firmado|signature|signed){_FIELD}|\bfdo\b"),
    ),
    (
        re.compile(r"\b(fecha\w*|dates?|dated)\b"),
        re.compile(rf"\b(fecha|date){_FIELD}|\ba _{{2,}} de _{{2,}}"),
    ),
    (
        re.compile(r"\b(rellen\w*|complet\w*|datos|details|fill\w*)"),
        re.compile(
            r"\b(nombre|apellidos?|dni|nie|nif|iban|domicilio|direccion|telefono|"
            rf"correo|e ?mail|name|surname|address|phone)\b[^.:]{{0,40}}?{_FIELD}|_{{4,}}"
        ),
    ),
    (
        re.compile(r"\b(marc\w*|casillas?|tick\w*|check\w*)\b"),
        re.compile(r"[☐☑☒□■✓✔]|\[ ?[x ]? ?\]|\bcasillas?\b"),
    ),
    (
        re.compile(r"\b(cuenta|iban|banco|bank|account)\b"),
        re.compile(r"\b(iban|cuenta|entidad|swift|bic)\b"),
    ),
)


@dataclass(frozen=True)
class PageChoice:
    """Páginas que ve el modelo.

    `fixed` se repite en cada petición sobre la misma página actual: la actual y la
    primera o, si `whole`, todas, en el orden de `compose_document`. `chosen` son las
    que añade esta petición, por número.
    """

    fixed: tuple[int, ...]
    chosen: tuple[int, ...] = ()
    whole: bool = False


def needs_whole_document(request: str) -> bool:
    """Dice si la petición necesita todas las páginas: traducir, resumir, de qué trata o revisar."""
    return _WHOLE_DOCUMENT.search(_plain(request)) is not None


def choose_pages(
    pages: Sequence[PageText],
    current_page: int | None,
    request: str,
    limit: int = MAX_PAGES_SENT,
) -> PageChoice:
    """Elige las páginas que ve el modelo; el mismo resultado para las mismas entradas.

    Siempre la actual y la primera enviada. El resto entra por pistas de la petición:
    «página N», frases entre comillas, números de dos o más cifras, palabras de contenido
    que no están en más de la mitad de las páginas y, en acciones, las etiquetas que buscan
    («Firma», «Fecha», «Nombre»…). Cada pista elige las páginas donde puntúa al menos la
    mitad que en la mejor; con más de `limit` páginas en total, quedan las que eligen más
    pistas, luego las de más puntos y luego las de número menor. Van todas si la petición
    necesita el documento entero, si hay `limit` páginas o menos, si caben en
    `SMALL_DOCUMENT_CHARS` o si una pregunta no coincide con ninguna página.
    """
    ordered = sorted(pages, key=_number)
    numbers = [page.number for page in ordered]
    everything = tuple(
        ([current_page] if current_page in numbers else [])
        + [n for n in numbers if n != current_page]
    )
    whole = PageChoice(fixed=everything, whole=True)
    if (
        len(ordered) <= limit
        or sum(len(page.text) for page in ordered) <= SMALL_DOCUMENT_CHARS
        or needs_whole_document(request)
    ):
        return whole
    fixed = tuple(dict.fromkeys(n for n in (current_page, numbers[0]) if n in numbers))
    plain = _plain(request)
    texts = {page.number: _plain(page.text) for page in ordered}
    referenced = [
        n
        for n in dict.fromkeys(int(m) for m in _PAGE_REFERENCE.findall(plain))
        if n in texts
    ]
    cues = _cue_scores(request, plain, texts)
    if (
        not referenced
        and not any(any(c.values()) for c in cues)
        and _is_question(plain)
    ):
        return whole
    votes: dict[int, int] = {}
    points: dict[int, int] = {}
    for cue in cues:
        best = max(cue.values(), default=0)
        for n, score in cue.items():
            if score > 0 and 2 * score >= best:
                votes[n] = votes.get(n, 0) + 1
                points[n] = points.get(n, 0) + score
    ranked = sorted(votes, key=lambda n: (-votes[n], -points[n], n))
    room = max(limit - len(fixed), 0)
    picked = [n for n in dict.fromkeys(referenced + ranked) if n not in fixed][:room]
    return PageChoice(fixed=fixed, chosen=tuple(sorted(picked)))


def _is_question(plain: str) -> bool:
    return "?" in plain or "¿" in plain or _QUESTION_START.match(plain) is not None


def _cue_scores(
    request: str, plain: str, texts: dict[int, str]
) -> list[dict[int, int]]:
    """Por cada pista de la petición, sus puntos en cada página (0 si no está)."""
    phrases = {
        _plain(next(group for group in found if group))
        for found in _QUOTED.findall(request)
    }
    referenced = set(_PAGE_REFERENCE.findall(plain))
    numbers = {
        n
        for n in (
            _digits(m) for m in _NUMBER_TEXT.findall(_PAGE_REFERENCE.sub(" ", plain))
        )
        if len(n) >= 2 and n not in referenced
    }
    words = sorted(
        {
            word
            for word in _WORD.findall(plain)
            if len(word) >= 3 and not word.isdigit() and word not in _NOT_CUES
        }
    )
    counts = {n: _word_counts(text) for n, text in texts.items()}
    page_numbers = {
        n: {_digits(m) for m in _NUMBER_TEXT.findall(text)} for n, text in texts.items()
    }
    cues: list[dict[int, int]] = []
    for phrase in sorted(phrase for phrase in phrases if phrase):
        cues.append({n: int(phrase in text) for n, text in texts.items()})
    for number in sorted(numbers):
        cues.append({n: int(number in page_numbers[n]) for n in texts})
    for word in words:
        found = {n: min(_matches(word, counts[n]), _MAX_HITS) for n in texts}
        # Una palabra que está en más de la mitad de las páginas no distingue ninguna.
        if 2 * sum(1 for hits in found.values() if hits) <= len(texts):
            cues.append(found)
    for action, label in _ACTION_LABELS:
        if action.search(plain):
            cues.append(
                {
                    n: min(len(label.findall(text)), _MAX_HITS)
                    for n, text in texts.items()
                }
            )
    return cues


def _headed(note: str) -> str:
    """La nota con `SEND_STATUS_HEADING` en su primera línea; vacía, igual.

    Con esa línea el control de citas la separa de la última página y una cita suya no
    lleva número de página.
    """
    if not note or note.splitlines()[0].strip() == SEND_STATUS_HEADING:
        return note
    return f"{SEND_STATUS_HEADING}\n{note}"


def _with_note(text: str, note: str) -> str:
    """El texto con la nota detrás, separada por una línea en blanco; sin nota, igual."""
    return "\n\n".join(part for part in (text, note) if part)


def _pages_in(text: str, numbers: Sequence[int]) -> tuple[int, ...]:
    """Las páginas de `numbers` cuya marca entró en `text` tras el recorte."""
    return tuple(n for n in numbers if f"[Página {n}]" in text)


def _digits(number: str) -> str:
    """Cifras de un número, sin separadores ni decimales a cero («1.200,00» → «1200»)."""
    return re.sub(r"[.,]", "", re.sub(r"[.,]0{1,2}$", "", number))


def _word_counts(text: str) -> dict[str, int]:
    counts: dict[str, int] = {}
    for word in _WORD.findall(text):
        counts[word] = counts.get(word, 0) + 1
    return counts


def _matches(word: str, counts: dict[str, int]) -> int:
    """Apariciones de `word` en la página: la palabra o su plural si es corta; si no, su raíz."""
    if len(word) <= 3:
        return sum(counts.get(form, 0) for form in (word, word + "s", word + "es"))
    root = word.removesuffix("s")
    if len(root) > 4 and root[-1] in "aeo":
        root = root[:-1]
    return sum(count for form, count in counts.items() if form.startswith(root))


def is_blocked_message(text: str) -> bool:
    """Dice si `text` es el mensaje fijo, sin mayúsculas, espacios ni puntuación final."""
    return _normalized(text) == _normalized(BLOCKED_MESSAGE)


def is_fixed_answer(text: str) -> bool:
    """Dice si `text` es una de `FIXED_ANSWERS`, sin mayúsculas, espacios ni puntuación final."""
    return _normalized(text) in {_normalized(fixed) for fixed in FIXED_ANSWERS}


def _normalized(text: str) -> str:
    return re.sub(r"[\s.,;:!?¡¿…]+$", "", text.strip()).casefold()


def _check_pages(
    pages: Sequence[PageText], current_page: int | None, page_count: int
) -> None:
    if current_page is not None and not 1 <= current_page <= page_count:
        raise invalid_request("La página actual no existe en el documento")
    if len(pages) > page_count:
        raise invalid_request("Hay más páginas que las del documento")
    numbers = [p.number for p in pages]
    if any(not 1 <= n <= page_count for n in numbers):
        raise invalid_request("Una página no existe en el documento")
    if len(set(numbers)) != len(numbers):
        raise invalid_request("Hay páginas repetidas")


# Lo que la persona añadió a las páginas (#169): tipos de `remove_items` en shared/tools.json.
ITEM_TYPES = ("signature", "initials", "stamp", "text", "date", "check", "cert")
MAX_ITEMS = 200


@dataclass(frozen=True)
class AddedItem:
    """Un elemento que la persona añadió: su tipo, su página (desde 1) y su id en la web.

    `text` solo lo lleva una fecha: la fecha que se ve. El contenido de un texto no llega.
    """

    type: str
    page: int
    id: str
    text: str = ""


def _check_items(items: Sequence[AddedItem], page_count: int) -> None:
    if len(items) > MAX_ITEMS:
        raise invalid_request("Hay demasiados elementos añadidos")
    for item in items:
        if item.type not in ITEM_TYPES:
            raise invalid_request("Un elemento añadido no tiene un tipo válido")
        if not 1 <= item.page <= page_count:
            raise invalid_request("Un elemento añadido está en una página que no existe")


# La conversación de la caja sobre este documento (#211): todas las peticiones anteriores y
# lo que pasó con cada una, enmascaradas en la web. Pasados unos 6.000 caracteres, la web
# resume las más antiguas en `history_summary` sin IA. Es contexto, no instrucciones.
MAX_HISTORY_TURNS = 40
MAX_HISTORY_CHARS = 8_000
MAX_HISTORY_SUMMARY_CHARS = 4_000


@dataclass(frozen=True)
class HistoryTurn:
    """Una petición anterior y un resumen corto de lo que pasó (los pasos o la respuesta)."""

    request: str
    result: str = ""

    @property
    def size(self) -> int:
        return len(self.request) + len(self.result)


def _check_history(history: Sequence[HistoryTurn], summary: str) -> None:
    if len(history) > MAX_HISTORY_TURNS:
        raise invalid_request("La conversación tiene demasiados turnos")
    if sum(turn.size for turn in history) > MAX_HISTORY_CHARS:
        raise invalid_request("La conversación es demasiado larga")
    if len(summary) > MAX_HISTORY_SUMMARY_CHARS:
        raise invalid_request("El resumen de la conversación es demasiado largo")


@dataclass(frozen=True)
class AskCommand:
    """Petición lista para el caso de uso.

    `page_text` es la parte del documento que se repite entre peticiones sobre la misma
    página (el documento entero, o la página actual y la primera) y `extra_text`, las
    páginas elegidas solo para esta petición. Con páginas elegidas, `whole_text` guarda el
    documento entero para traducir y `pages_sent`, las páginas que ve el modelo.
    """

    request: str
    page_text: str
    page_count: int
    client_id: str
    ip: str
    translate_on_server: bool = False
    has_signature: bool | None = None
    extra_text: str = ""
    whole_text: str = ""
    pages_sent: tuple[int, ...] = ()
    # `None` si la web no manda lo añadido (una web anterior a #169); vacía si no hay nada.
    items: tuple[AddedItem, ...] | None = None
    # La conversación sobre este documento (#211): el resumen de lo más antiguo y los turnos
    # recientes, del más antiguo al más reciente.
    history: tuple[HistoryTurn, ...] = ()
    history_summary: str = ""
    # Modelo que pide la persona (`MODEL_CHOICES`); vacío, el de por defecto.
    model_choice: str = ""
    # Idioma en que escribe la persona en el chat (`CHAT_LANGUAGES`); vacío, el de la petición.
    language: str = ""

    @property
    def document_text(self) -> str:
        """El texto del documento que ve el modelo: la parte fija y las páginas elegidas."""
        if not self.extra_text:
            return self.page_text
        return f"{self.page_text}\n\n{self.extra_text}"

    @property
    def translation_text(self) -> str:
        """El documento entero, aunque el modelo vea solo algunas páginas."""
        return self.whole_text or self.document_text

    @classmethod
    def create(
        cls,
        request: str,
        page_text: str,
        page_count: int,
        client_id: str,
        ip: str,
        pages: Sequence[PageText] | None = None,
        current_page: int | None = None,
        translate_on_server: bool = False,
        has_signature: bool | None = None,
        note: str = "",
        items: Sequence[AddedItem] | None = None,
        history: Sequence[HistoryTurn] | None = None,
        history_summary: str = "",
        model_choice: str = "",
        language: str = "",
    ) -> AskCommand:
        """Valida la petición y arma el texto del documento que ve el modelo.

        Con `pages`, `page_text` no se usa: el documento sale de las páginas. `note` es lo
        que no es una página (el estado del envío a firmar) y va detrás del documento, en
        la parte fija, dentro de `MAX_DOCUMENT_CHARS`.
        """
        if not request or not request.strip():
            raise invalid_request("La petición está vacía")
        if len(request) > MAX_REQUEST_CHARS:
            raise invalid_request("La petición es demasiado larga")
        if page_count < 1:
            raise invalid_request("El documento necesita al menos una página")
        _check_pages(pages or (), current_page, page_count)
        if items is not None:
            _check_items(items, page_count)
        _check_history(history or (), history_summary or "")
        if model_choice and model_choice not in MODEL_CHOICES:
            raise invalid_request("Modelo no admitido")
        if language and language not in CHAT_LANGUAGES:
            raise invalid_request("Idioma no admitido")
        command = cls(
            request,
            "",
            page_count,
            client_id,
            ip,
            translate_on_server,
            has_signature,
            items=None if items is None else tuple(items),
            history=tuple(history or ()),
            history_summary=history_summary or "",
            model_choice=model_choice,
            language=language,
        )
        note = _headed(compact_document(note or ""))[:MAX_DOCUMENT_CHARS]
        limit = MAX_DOCUMENT_CHARS - (len(note) + 2 if note else 0)
        if not pages:
            text = compact_document(page_text or "")[: max(limit, 0)]
            return replace(command, page_text=_with_note(text, note))
        choice = choose_pages(pages, current_page, request)
        if choice.whole:
            whole = compose_document(pages, current_page, max(limit, 0))
            return replace(command, page_text=_with_note(whole, note))
        by_number = {page.number: page for page in pages}
        fixed = _with_note(
            compose_document(
                [by_number[n] for n in choice.fixed], current_page, max(limit, 0)
            ),
            note,
        )
        room = MAX_DOCUMENT_CHARS - len(fixed) - 2
        extra = ""
        if choice.chosen and room > 0:
            extra = compose_document([by_number[n] for n in choice.chosen], None, room)
        return replace(
            command,
            page_text=fixed,
            extra_text=extra,
            whole_text=compose_document(pages, current_page),
            pages_sent=tuple(sorted(choice.fixed + _pages_in(extra, choice.chosen))),
        )

    def with_texts(
        self,
        request: str,
        page_text: str,
        extra_text: str = "",
        whole_text: str = "",
        history: Sequence[HistoryTurn] | None = None,
        history_summary: str | None = None,
    ) -> AskCommand:
        return replace(
            self,
            request=request,
            page_text=page_text,
            extra_text=extra_text,
            whole_text=whole_text,
            history=self.history if history is None else tuple(history),
            history_summary=(
                self.history_summary if history_summary is None else history_summary
            ),
        )

    @property
    def has_history(self) -> bool:
        return bool(self.history or self.history_summary)


# Una continuación que sin la conversación no se entiende: un sí, «hazlo», «lo mismo» o
# «la otra página». Con conversación, la ruta de reglas no la planifica y va al modelo.
_FOLLOW_UP_START = re.compile(
    r"^(?:si|vale|ok|okay|venga|claro|de acuerdo|perfecto|adelante|eso es|exacto|"
    r"yes|yeah|yep|sure|go ahead)\b"
)
_FOLLOW_UP = re.compile(
    r"\b(?:hazlo|hazla|hazlos|haz lo mismo|lo mismo|igual que antes|otra vez|de nuevo|"
    r"la otra|el otro|las otras|los otros|la de (?:abajo|arriba|antes)|"
    r"el de (?:abajo|arriba|antes)|la anterior|el anterior|la siguiente|el siguiente|"
    r"do it|the same|same thing|again|the other|that one|the one (?:above|below))\b"
)


def is_follow_up(request: str) -> bool:
    """Dice si la petición remite a lo que se habló antes y sola no dice qué hacer."""
    text = _plain(request).strip(" ,;:?¿")
    return bool(_FOLLOW_UP_START.search(text) or _FOLLOW_UP.search(text))


def defers_to_history(request: str, has_history: bool) -> bool:
    """Una continuación con conversación detrás va al modelo, que la lee, y no a las reglas."""
    return has_history and is_follow_up(request)


@dataclass(frozen=True)
class DailyUsage:
    """Peticiones contadas hoy para una persona, una IP y toda la app.

    `client_questions` e `ip_questions` son las preguntas tras el límite de acciones.
    """

    client: int
    ip: int
    app: int
    client_questions: int = 0
    ip_questions: int = 0


@dataclass(frozen=True)
class DailyLimits:
    """Peticiones diarias permitidas por persona, por IP y para toda la app.

    `questions` es la cuota aparte de preguntas por persona y por IP tras el límite.
    """

    client: int = DAILY_LIMIT_PER_CLIENT
    ip: int = DAILY_LIMIT_PER_IP
    app: int = DAILY_LIMIT_APP
    questions: int = DAILY_QUESTION_LIMIT


def is_limit_reached(usage: DailyUsage, limits: DailyLimits) -> bool:
    return (
        usage.client >= limits.client
        or usage.ip >= limits.ip
        or usage.app >= limits.app
    )


def is_question_limit_reached(usage: DailyUsage, limits: DailyLimits) -> bool:
    return (
        usage.client_questions >= limits.questions
        or usage.ip_questions >= limits.questions
        or usage.app >= limits.app
    )


def too_many_steps_answer() -> dict:
    """La llamada `answer` que sustituye a un plan de demasiados pasos."""
    return {"name": "answer", "input": {"text": TOO_MANY_STEPS_MESSAGE}}


_HEADING_LINE = re.compile(r"^\[?P[aá]gina \d+(?: \(actual\))?\]?$", re.MULTILINE)


def has_text(document: str) -> bool:
    """Dice si el documento trae algo más que los encabezados de página."""
    return bool(_HEADING_LINE.sub("", document).strip())


def not_found_answer(document: str | None = None) -> dict:
    """La llamada `answer` que sustituye a una respuesta con una cita que no se comprueba.

    Con un `document` sin texto, dice que no hay texto que leer en vez de «No lo encuentro»."""
    text = NOT_FOUND_MESSAGE if document is None or has_text(document) else NO_TEXT_MESSAGE
    return {"name": "answer", "input": {"text": text}}


# Ruta de reglas: órdenes comunes que se resuelven sin llamar al modelo.
RULES_MAX_STEPS = 8
# Copias de `duplicate_pages` como mucho, el `maximum` de shared/tools.json.
MAX_COPIES = 10

# Palabras que convierten una orden en duda (negación, condición o excepción).
# Se buscan con tildes: «sí» afirma, «si» condiciona.
_DOUBT_WORDS = re.compile(
    r"\b(no|nunca|jamás|jamas|sin|si|cuando|pero|aunque|salvo|excepto|solo|sólo|"
    r"not|never|don['’]?t|do not|without|if|unless|but|except|when|only)\b"
)
_STEP_SEPARATORS = re.compile(r",|;|\by\b|\band\b|\bthen\b")
# Palabras que abren un paso sin cambiar la orden: «…, y luego descárgalo».
_STEP_OPENERS = re.compile(
    r"^(?:luego|despues|tambien|ademas|then|also|now|(?:can|could) you) "
)
_POLITE = re.compile(r"\b(por favor|porfa|porfi|please|pls|plz)\b")

_DOC = r"(?: (?:el|la|este|esta) (?:documento|contrato|formulario|autorizacion|solicitud))?"
_DOC_EN = r"(?: it| this| (?:the|this) (?:document|contract|form|authorization|pdf))?"
_FILL_STEP = re.compile(
    rf"(?:rellen|complet)(?:a|alo|ala|ar|amelo|amela){_DOC}"
    r"(?: (?:con )?(?:mis|los) datos(?: guardados)?)?"
    r"|(?:pon|ponle|mete|metele|usa) (?:mis|los) datos(?: guardados)?"
    rf"|fill{_DOC_EN}(?: (?:in|out))?(?: the (?:form|contract|document))?"
    r"(?: with my (?:details|data|information))?(?: for me)?"
    rf"|fill (?:in|out){_DOC_EN}(?: with my (?:details|data|information))?(?: for me)?"
    rf"|complete{_DOC_EN}(?: with my (?:details|data|information))?(?: for me)?"
    r"|use my (?:saved )?details"
)
_SIGN_STEP = re.compile(
    rf"firma(?:r|lo|la|melo|mela)?{_DOC}(?: por mi)?(?: aqui)?"
    r"|(?:pon|ponle|anade|anadele|agrega|mete) (?:mi|la) firma(?: aqui)?"
    rf"|sign{_DOC_EN}(?: for me)?(?: here)?"
    r"|(?:add|put) my signature(?: on it| here)?"
)
# Firmar con certificado: la ventana del certificado, nunca la firma guardada. La persona
# elige el certificado o escribe su contraseña y pulsa; la ruta no firma.
_CERTIFICATE = (
    r"(?:(?:mi|el|tu|un) )?(?:certificado(?: digital| electronico)?"
    r"(?: (?:de la|del|de) fnmt)?|fnmt|firma digital|firma electronica)"
)
_CERT_STEP = re.compile(
    rf"firma(?:r|lo|la)?{_DOC} (?:con|usando|mediante) {_CERTIFICATE}"
    rf"|firma(?:r|lo|la)?{_DOC} digitalmente|firma(?:r|lo|la)? digitalmente{_DOC}"
    r"|(?:pon|poner|usa|usar|anade|anadir) (?:la |mi )?firma digital"
    r"|firma digital|firma con certificado( digital)?"
    rf"|firma digital (?:con|usando) {_CERTIFICATE}"
    rf"|sign{_DOC_EN} (?:with|using) (?:my |the |a )?(?:digital |fnmt |electronic )?"
    r"certificate(?: from (?:the )?fnmt)?"
    rf"|sign{_DOC_EN} with (?:my |the )?fnmt"
    rf"|digitally sign{_DOC_EN}|sign{_DOC_EN} digitally"
    r"|(?:add|use|apply|put) (?:my |a |the )?digital signature|digital signature"
)
# «… en la página 2», «… en todas las páginas»: dónde va un elemento.
_WHERE = r"(?: (?:en|on|to) (?P<where>.+))?"
_DATE_STEP = re.compile(
    r"(?:(?:pon|ponle|poner|anade|anadele|anadir|agrega|agregale) (?:la )?fecha"
    r"(?: de hoy| actual)?"
    r"|(?:add|put|insert) (?:the )?(?:today's |todays )?date(?: of today)?)"
    rf"{_WHERE}"
)
_CHECK_STEP = re.compile(
    r"marc(a|ar) (la )?casilla\b.*|marc(a|ar) que .+"
    r"|(tick|check) (the|a) ([a-z]+ )?(box|checkbox)\b.*|tick .+"
)
_INITIALS_STEP = re.compile(
    r"(?:(?:pon|ponle|poner|anade|anadele|anadir|agrega|mete) (?:mis |las )?iniciales"
    r"|(?:pon|poner|anade|anadir|agrega) (?:mi |la )?rubrica"
    r"|(?:add|put) (?:my )?initials)"
    rf"{_WHERE}"
    r"|(?:rubrica|rubricar|initial) (?P<ref>.+)"
)
_DOWNLOAD_STEP = re.compile(
    r"(?:descarga(?:lo|la|melo|mela)?|descargar|bajalo|bajamelo|bajala|bajamela)"
    r"(?: (?:en|como|a) pdf)?|exporta(?:lo|la)? (?:en|como|a) pdf"
    r"|guarda(?:lo|la|melo|mela)(?: (?:en|como) pdf)?"
    r"|download(?: it)?(?: (?:as|in) (?:a )?pdf)?|export it (?:as|to) (?:a )?pdf"
)
_IMAGES = r"(?:imagen|imagenes|png|pngs)"
_DOWNLOAD_IMAGES_STEP = re.compile(
    r"(?:descarga(?:lo|la|melo|mela)?|descargar|exporta(?:lo|la)?|bajalo|bajamelo)"
    r"(?: (?:cada|todas las|las) (?:pagina|paginas|hoja|hojas))? (?:como|en) "
    rf"(?:una )?{_IMAGES}"
    r"|(?:download|export)(?: it| each page| every page| all(?: the)? pages| the pages)?"
    r" as (?:an )?(?:image|images|png|pngs|pictures)"
)
_DOWNLOAD_PAGE_STEP = re.compile(
    r"(?:descarga|descargar|descargame|exporta|bajame) "
    r"(?:esta pagina|esta hoja|la pagina actual|la hoja actual)(?: (?:en|como) pdf)?"
    r"|download (?:this|the current) page(?: (?:as|in) (?:a )?pdf)?"
)
_UNDO_STEP = re.compile(
    r"(?:deshaz(?:lo)?|deshacer)(?: (?:lo ultimo|el ultimo cambio|eso|ese cambio))?"
    r"|undo(?: (?:it|that|the last change|last change))?"
)
_REDO_STEP = re.compile(
    r"(?:rehaz(?:lo)?|rehacer)(?: (?:lo ultimo|el ultimo cambio|eso|ese cambio))?"
    r"|redo(?: (?:it|that|the last change|last change))?"
)
_ANOTHER_FILE = r"(?:otro|un) (?:documento|pdf|archivo|fichero)"
_ADD_FILE_STEP = re.compile(
    rf"(?:anade|anadele|anadir|agrega|agregale|adjunta|mete) {_ANOTHER_FILE}"
    r"(?: (?:al final|detras|despues))?"
    rf"|(?:une|unelo|unela|junta|juntalo|juntala|combina|combinalo) con {_ANOTHER_FILE}"
    r"|(?:add|append) (?:another|a) (?:document|pdf|file)(?: at the end)?"
    r"|merge (?:it |this )?with another (?:document|pdf|file)"
)
_OPEN_FILE_STEP = re.compile(
    rf"abre {_ANOTHER_FILE}|open (?:another|a new|a) (?:document|pdf|file)"
)
# Enviar a firmar abre Enviar; la persona pulsa. El nombre va tal como lo escribió.
_SEND_STEP = re.compile(
    r"(?:envialo|mandalo|enviar|mandar) (?:a|para) firmar"
    r"|send (?:it|this|the document) (?:out )?"
    r"(?:for (?:signature|signing)|to be signed|to sign)"
    r"|(?:enviaselo|envialo|enviala|mandaselo|mandalo|mandala|pasaselo|pasalo|pasala)"
    r" a (?P<name>[^,;]+?) para que (?:lo |la )?firmen?(?: el| ella| ellos)?"
    r"|send (?:it|this|the document) to (?P<name_en>[^,;]+?)"
    r" (?:to sign|for (?:signature|signing))"
)
_NOT_A_NAME = re.compile(
    r"^(?:mi|mis|tu|tus|su|sus|el|la|los|las|un|una|unos|unas|este|esta|ese|esa|"
    r"my|your|his|her|their|the|a|an|this|that)\b"
)
_NAME = re.compile(r"[^\W\d_][\w.'&-]*(?: [^\W\d_][\w.'&-]*){0,4}")
_DELETE_STEP = re.compile(
    r"(?:borra|borrar|elimina|eliminar|quita|quitar|suprime|suprimir)(?:me)? (?P<ref>.+)"
    r"|(?:delete|remove) (?P<ref_en>.+)"
)
# Duplicar páginas (#212): «duplica la página 2», «duplica esta página dos veces»,
# "duplicate page 1", "duplicate this page twice". «Esta página» solo con una página: la
# ruta no sabe cuál es la actual.
_DUPLICATE_STEP = re.compile(
    r"(?:duplica|duplicar|duplicame|duplicala|duplicalas) (?P<ref>.+?)"
    r"(?: (?P<times>\w+) veces)?"
    r"|duplicate (?P<ref_en>.+?)(?: (?P<times_en>\w+) times| (?P<twice>twice))?"
)
_THIS_PAGE = re.compile(r"(?:esta|this) (?:pagina|hoja|page)|it|this")
_SIDE_ES = r"(?:a|hacia) la (?P<side>derecha|izquierda)"
_TURN_ES = r"en sentido (?P<turn>horario|antihorario|contrario a las agujas del reloj)"
_DEGREES_ES = (
    r"(?P<deg>90|180|270|noventa|ciento ochenta|doscientos setenta)(?: grados)?"
)
_SIDE_EN = r"(?:to the )?(?P<side_en>right|left)"
_TURN_EN = r"(?P<turn_en>clockwise|counter-?clockwise|anti-?clockwise)"
_DEGREES_EN = r"(?:by )?(?P<deg_en>90|180|270)(?: degrees)?"
_ROTATE_STEP = re.compile(
    r"(?:gira|girar|girame|rota|rotar|voltea|voltear) (?P<ref>.+?)"
    rf"(?: {_DEGREES_ES})?(?: (?:{_SIDE_ES}|{_TURN_ES}))?"
    rf"|rotate (?P<ref_en>.+?)(?: {_DEGREES_EN})?(?: (?:{_SIDE_EN}|{_TURN_EN}))?"
)
_DEGREES = {
    "90": 90,
    "noventa": 90,
    "180": 180,
    "ciento ochenta": 180,
    "270": 270,
    "doscientos setenta": 270,
}
_LEFT = frozenset(
    {
        "izquierda",
        "antihorario",
        "contrario a las agujas del reloj",
        "left",
        "counterclockwise",
        "counter-clockwise",
        "anticlockwise",
        "anti-clockwise",
    }
)
_MOVE_STEP = re.compile(
    r"(?:mueve|mover|pasa|pasar|lleva|llevar|pon|poner|coloca|colocar) (?P<ref>.+?)"
    r" (?:(?P<first>al principio|al inicio|al comienzo|delante del todo|en primer lugar)"
    r"|(?P<last>al final|detras del todo|en ultimo lugar)"
    r"|(?:a|en) la (?:posicion |pagina )?(?P<to>\d{1,4}))"
    r"|move (?P<ref_en>.+?) to (?:the )?(?:(?P<first_en>start|beginning|front|top)"
    r"|(?P<last_en>end|back|bottom)|(?:position|page) (?P<to_en>\d{1,4}))"
)

# Quitar lo que la persona añadió (#169): «quita mi firma», «borra la fecha de la página 2»,
# «quita todo lo que he puesto», "remove my signature". Nunca páginas: esas son `_DELETE_STEP`.
_REMOVE_VERB = (
    r"(?:quita|quitar|quitame|quitale|borra|borrar|borrame|elimina|eliminar|eliminame"
    r"|suprime|remove|delete|clear|take off|get rid of)"
)
_ADDED = (
    r"(?: (?:que (?:he|has|hemos) (?:puesto|anadido|escrito|agregado)|que (?:puse|anadi|escribi)"
    r"|(?:i|you) (?:added|put|wrote)|anadid[oa]s?|puest[oa]s?))?"
)
_REMOVE_TARGETS = (
    ("cert", r"(?:(?:la|mi|the|my) )?(?:firma digital|firma (?:con|del) certificado|digital signature)"),
    ("signature", r"(?:(?:la|mi|las|mis|tu|the|my) )?(?:firmas?|signatures?)"),
    ("initials", r"(?:(?:las|mis|la|mi|the|my) )?(?:iniciales|rubricas?|initials)"),
    ("stamp", r"(?:(?:el|mi|los|the|my) )?(?:sellos?|stamps?)"),
    ("date", r"(?:(?:la|las|the) )?(?:fechas?(?: de hoy)?|dates?)"),
    ("check", r"(?:(?:la|las|el|los|the) )?(?:marcas?|ticks?|checks?|checkmarks?|cruz|x)"),
    ("text", r"(?:(?:el|los|the) )?(?:textos?|texts?)"),
)
_REMOVE_STEP = re.compile(
    rf"{_REMOVE_VERB} (?:"
    + "|".join(f"(?P<{name}>{target})" for name, target in _REMOVE_TARGETS)
    + rf"){_ADDED}(?: (?:de|en|from|on) (?P<where>.+))?"
)
_REMOVE_ALL_STEP = re.compile(
    rf"{_REMOVE_VERB} (?:todo lo (?:que (?:he|has) (?:puesto|anadido|agregado)|que (?:puse|anadi)"
    r"|anadido|puesto)|todos los elementos(?: anadidos)?"
    r"|everything (?:i|you) (?:added|put)|all (?:my|the) (?:additions|added items))"
)


def _remove(
    step: str, page_count: int, items: Sequence[AddedItem] | None
) -> dict[str, Any] | None:
    """`remove_items` de una orden clara de quitar, o `None`.

    Con `items` (lo que la web dice que hay), si nada encaja con la orden, `None`: el modelo
    explica que no hay nada de eso que quitar.
    """
    if _REMOVE_ALL_STEP.fullmatch(step):
        if items is not None and not items:
            return None
        return {"name": "remove_items", "input": {"which": "all"}}
    found = _REMOVE_STEP.fullmatch(step)
    if not found:
        return None
    kind = next(name for name, _ in _REMOVE_TARGETS if found.group(name))
    where: dict[str, Any] = {}
    if found.group("where"):
        if _ALL_PAGES.fullmatch(found.group("where")):
            where = {}
        else:
            pages = _pages_of(found.group("where"), page_count)
            if pages is None or len(pages) != 1:
                return None
            where = {"page": pages[0]}
    if items is not None and not any(
        item.type == kind and item.page == where.get("page", item.page) for item in items
    ):
        return None
    return {"name": "remove_items", "input": {"type": kind, **where, "which": "all"}}


# Páginas de una orden: «la página 2», «las páginas 2 y 3», «de la 2 a la 4», «la 3»,
# «la última», «todas», "pages 1-3", "the last page", "every page".
_NUMBER_WORDS = {
    "uno": 1,
    "una": 1,
    "dos": 2,
    "tres": 3,
    "cuatro": 4,
    "cinco": 5,
    "seis": 6,
    "siete": 7,
    "ocho": 8,
    "nueve": 9,
    "diez": 10,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
}
_ORDINALS = {
    "primera": 1,
    "segunda": 2,
    "tercera": 3,
    "cuarta": 4,
    "quinta": 5,
    "sexta": 6,
    "septima": 7,
    "setima": 7,
    "octava": 8,
    "novena": 9,
    "decima": 10,
    "first": 1,
    "second": 2,
    "third": 3,
    "fourth": 4,
    "fifth": 5,
    "sixth": 6,
    "seventh": 7,
    "eighth": 8,
    "ninth": 9,
    "tenth": 10,
    "ultima": -1,
    "last": -1,
    "penultima": -2,
}
_NUM = r"(?:\d{1,4}|" + "|".join(_NUMBER_WORDS) + ")"
_ORD = "(?:" + "|".join(sorted(_ORDINALS, key=len, reverse=True)) + ")"
_PAGE_WORD = r"(?:paginas?|pags?|hojas?|pages?)"
_RANGE = rf"(?P<a>{_NUM})(?: ?- ?| a la | a | to )(?P<b>{_NUM})"
_ALL_PAGES = re.compile(
    rf"todas(?: las {_PAGE_WORD})?|cada {_PAGE_WORD}"
    rf"|all(?: the)? {_PAGE_WORD}|all of them|every {_PAGE_WORD}|each {_PAGE_WORD}"
)
_PAGE_REF = re.compile(
    rf"(?:(?:la|las|the) )?{_PAGE_WORD} (?P<list>{_NUM}(?:\+{_NUM})*)"
    rf"|la (?P<bare>\d{{1,4}})"
    rf"|(?:(?:la|las|the) )?(?:de )?(?:{_PAGE_WORD} )?(?:de la |from )?{_RANGE}"
    rf"|(?:la |the )?(?P<ord>{_ORD})(?: {_PAGE_WORD})?"
)
# Una lista de páginas, unida antes de partir la petición en pasos: «2, 3 y 4» → «2+3+4».
_PAGE_LIST = re.compile(
    rf"\b(?P<word>{_PAGE_WORD}) (?P<list>{_NUM}(?:(?:, ?| y | and ){_NUM})+)\b"
)

# Preguntas fijas: no tratan del contenido y su respuesta sale de lo que la API ya sabe.
_PAGE_COUNT_ES = re.compile(
    r"(?:y )?cuantas (?:paginas|hojas) (?:tiene|hay|son)"
    r"(?: (?:el|este|la|esta) (?:documento|contrato|pdf|archivo|formulario))?"
)
_PAGE_COUNT_EN = re.compile(
    r"how many pages(?: (?:does (?:it|this|the (?:document|file|pdf))"
    r"(?: (?:document|file|pdf))? have|are there|is it|has it))?"
)
_CAPABILITIES_ES = re.compile(
    r"(?:que (?:puedes|sabes) hacer|en que me (?:puedes )?ayudar|como me (?:puedes )?ayudar"
    r"|para que sirves)(?: (?:por mi|con (?:este|el) (?:documento|pdf|archivo)))?|ayuda"
)
_CAPABILITIES_EN = re.compile(
    r"(?:what can you do|how can you help(?: me)?)"
    r"(?: for me| with (?:this|the) (?:document|file|pdf))?|help"
)
CAPABILITIES_ANSWER_ES = (
    "Puedo rellenarlo con tus datos, firmarlo, poner la fecha, iniciales o una marca, "
    "borrar, girar, mover o duplicar páginas, cambiar o resaltar texto, traducirlo, descargarlo "
    "y enviarlo a otra persona para que firme. También respondo preguntas sobre el "
    "documento."
)
CAPABILITIES_ANSWER_EN = (
    "I can fill it in with your details, sign it, add the date, initials or a tick, "
    "delete, rotate, move or duplicate pages, replace or highlight text, translate it, download it "
    "and send it to someone else to sign. I also answer questions about the document."
)


def _plain(text: str) -> str:
    """Minúsculas, sin tildes y sin puntuación final ni espacios repetidos."""
    decomposed = unicodedata.normalize("NFD", text.casefold())
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", stripped).strip(" .!¡")


def _page_number(word: str, page_count: int) -> int | None:
    if word.isdigit():
        page = int(word)
    elif word in _NUMBER_WORDS:
        page = _NUMBER_WORDS[word]
    else:
        page = _ORDINALS[word]
        if page < 0:
            page = page_count + 1 + page
    return page if 1 <= page <= page_count else None


def _pages_of(ref: str, page_count: int) -> list[int] | None:
    """Las páginas que nombra `ref` entera, en orden y sin repetir; `None` si `ref` no
    es una referencia clara a páginas o nombra una que no está en el documento."""
    if _ALL_PAGES.fullmatch(ref):
        return list(range(1, page_count + 1))
    found = _PAGE_REF.fullmatch(ref)
    if not found:
        return None
    if found.group("a"):
        first = _page_number(found.group("a"), page_count)
        last = _page_number(found.group("b"), page_count)
        if first is None or last is None or first >= last:
            return None
        return list(range(first, last + 1))
    words = (found.group("list") or found.group("bare") or found.group("ord")).split(
        "+"
    )
    pages = [_page_number(word, page_count) for word in words]
    if None in pages or len(set(pages)) != len(pages):
        return None
    return [page for page in pages if page is not None]


def _join_page_lists(text: str) -> str:
    """Une las listas de páginas para que «y» y las comas no las partan en pasos."""
    return _PAGE_LIST.sub(
        lambda m: (
            f"{m.group('word')} "
            + "+".join(re.split(r", ?| y | and ", m.group("list")))
        ),
        text,
    )


def _item_place(
    where: str | None, page_count: int, *, all_pages: bool
) -> dict[str, Any] | None:
    """Dónde va un elemento: sin sitio, la página 1 en un documento de una página; una
    página; o todas, si el elemento lo admite. `None` si el sitio no es claro."""
    if where is None:
        return {"page": 1} if page_count == 1 else {}
    pages = _pages_of(where, page_count)
    if pages is None:
        return None
    if all_pages and _ALL_PAGES.fullmatch(where) and page_count > 1:
        return {"all_pages": True}
    if len(pages) == 1:
        return {"page": pages[0]}
    return None


def _signer(name: str, request: str) -> str | None:
    """El nombre de quien firma tal como lo escribió la persona, o `None` si no es un
    nombre claro (un posesivo, un artículo, cifras o más de cinco palabras)."""
    if _NOT_A_NAME.match(name) or not _NAME.fullmatch(name):
        return None
    for found in re.finditer(
        r"(?=\b(?:a|to) (.+?) (?:para|to|for)\b)", request, re.IGNORECASE
    ):
        written = found.group(1).strip()
        if _plain(written) == name and len(written) <= 80:
            return written
    return None


def _rotate(found: re.Match, page_count: int) -> dict[str, Any] | None:
    pages = _pages_of(found.group("ref") or found.group("ref_en"), page_count)
    if pages is None:
        return None
    degrees = _DEGREES.get(found.group("deg") or found.group("deg_en") or "", 90)
    side = (
        found.group("side")
        or found.group("turn")
        or found.group("side_en")
        or found.group("turn_en")
    )
    if side in _LEFT:
        degrees = 360 - degrees
    return {"name": "rotate_pages", "input": {"pages": pages, "degrees": degrees}}


def _duplicate(found: re.Match, page_count: int) -> dict[str, Any] | None:
    ref = found.group("ref") or found.group("ref_en")
    if _THIS_PAGE.fullmatch(ref):
        pages = [1] if page_count == 1 else None
    else:
        pages = _pages_of(ref, page_count)
    if pages is None:
        return None
    times = found.group("times") or found.group("times_en")
    copies = 2 if found.group("twice") else 1
    if times is not None:
        if not (times.isdigit() or times in _NUMBER_WORDS):
            return None
        copies = int(times) if times.isdigit() else _NUMBER_WORDS[times]
        if not 1 <= copies <= MAX_COPIES:
            return None
    return {
        "name": "duplicate_pages",
        "input": {"pages": pages, **({"copies": copies} if copies > 1 else {})},
    }


def _move(found: re.Match, page_count: int) -> dict[str, Any] | None:
    pages = _pages_of(found.group("ref") or found.group("ref_en"), page_count)
    if pages is None or len(pages) != 1 or page_count < 2:
        return None
    if found.group("first") or found.group("first_en"):
        to = 1
    elif found.group("last") or found.group("last_en"):
        to = page_count
    else:
        to = int(found.group("to") or found.group("to_en"))
    if not 1 <= to <= page_count or to == pages[0]:
        return None
    return {"name": "move_page", "input": {"from": pages[0], "to": to}}


def _rule_for_step(
    step: str,
    page_count: int,
    has_signature: bool | None,
    request: str,
    items: Sequence[AddedItem] | None = None,
) -> dict[str, Any] | None:
    """La llamada de una orden que encaja entera con `step`, o `None`."""
    if _REMOVE_STEP.fullmatch(step) or _REMOVE_ALL_STEP.fullmatch(step):
        return _remove(step, page_count, items)
    if _FILL_STEP.fullmatch(step):
        return {"name": "fill", "input": {}}
    if _CERT_STEP.fullmatch(step):
        return {"name": "ask_user", "input": {"window": "certificate"}}
    if _SIGN_STEP.fullmatch(step):
        if has_signature is False:
            return {"name": "ask_user", "input": {"window": "signature"}}
        return {"name": "sign", "input": {}}
    found = _DATE_STEP.fullmatch(step)
    if found:
        place = _item_place(found.group("where"), page_count, all_pages=False)
        return (
            None
            if place is None
            else {"name": "add_item", "input": {"type": "date", **place}}
        )
    if _CHECK_STEP.fullmatch(step):
        place = {"page": 1} if page_count == 1 else {}
        return {"name": "add_item", "input": {"type": "check", **place}}
    found = _INITIALS_STEP.fullmatch(step)
    if found:
        where = found.group("where") or found.group("ref")
        place = _item_place(where, page_count, all_pages=True)
        if place is None:
            return None
        return {"name": "add_item", "input": {"type": "initials", **place}}
    if _DOWNLOAD_STEP.fullmatch(step):
        return {"name": "download", "input": {"format": "pdf"}}
    if _DOWNLOAD_IMAGES_STEP.fullmatch(step):
        return {"name": "download", "input": {"format": "images"}}
    if _DOWNLOAD_PAGE_STEP.fullmatch(step):
        return {"name": "download", "input": {"format": "page"}}
    if _UNDO_STEP.fullmatch(step):
        return {"name": "undo", "input": {}}
    if _REDO_STEP.fullmatch(step):
        return {"name": "redo", "input": {}}
    if _ADD_FILE_STEP.fullmatch(step):
        return {"name": "open_file", "input": {"mode": "add"}}
    if _OPEN_FILE_STEP.fullmatch(step):
        return {"name": "open_file", "input": {"mode": "open"}}
    found = _SEND_STEP.fullmatch(step)
    if found:
        name = found.group("name") or found.group("name_en")
        if name is None:
            return {"name": "send", "input": {}}
        signer = _signer(name, request)
        return None if signer is None else {"name": "send", "input": {"signer": signer}}
    found = _DELETE_STEP.fullmatch(step)
    if found:
        pages = _pages_of(found.group("ref") or found.group("ref_en"), page_count)
        # Borrar todas las páginas deja el documento vacío: lo explica el modelo.
        if pages is None or len(pages) == page_count:
            return None
        return {"name": "delete_pages", "input": {"pages": pages}}
    found = _MOVE_STEP.fullmatch(step)
    if found:
        return _move(found, page_count)
    found = _DUPLICATE_STEP.fullmatch(step)
    if found:
        return _duplicate(found, page_count)
    found = _ROTATE_STEP.fullmatch(step)
    if found:
        return _rotate(found, page_count)
    return None


def _fixed_answer(request: str, page_count: int) -> list[dict[str, Any]] | None:
    """La respuesta a una pregunta fija (cuántas páginas tiene, qué puede hacer), o
    `None`. Sale de `page_count` o de un texto fijo, nunca del contenido."""
    text = _POLITE.sub(" ", _plain(request).strip(" ¿?.!¡"))
    text = re.sub(r"\s+", " ", text).strip(" ,")
    if _PAGE_COUNT_ES.fullmatch(text):
        answer = (
            "El documento tiene una página."
            if page_count == 1
            else f"El documento tiene {page_count} páginas."
        )
    elif _PAGE_COUNT_EN.fullmatch(text):
        answer = (
            "The document has one page."
            if page_count == 1
            else f"The document has {page_count} pages."
        )
    elif _CAPABILITIES_ES.fullmatch(text):
        answer = CAPABILITIES_ANSWER_ES
    elif _CAPABILITIES_EN.fullmatch(text):
        answer = CAPABILITIES_ANSWER_EN
    else:
        return None
    return [{"name": "answer", "input": {"text": answer}}]


def plan_by_rules(
    request: str,
    page_count: int,
    has_signature: bool | None = None,
    items: Sequence[AddedItem] | None = None,
) -> list[dict[str, Any]] | None:
    """Plan de una petición de órdenes comunes y sin ambigüedad, sin llamar al modelo.

    Responde dos preguntas fijas con lo que ya sabe: cuántas páginas tiene el documento
    y qué puede hacer la caja. Si no, parte la petición en pasos (comas, «y», «and»,
    «then»; una lista de páginas como «2 y 3» no se parte) y exige que cada uno encaje
    entero en una orden cerrada: rellenar, firmar, firmar con certificado (la ventana
    del certificado), poner la fecha, las iniciales o la rúbrica, marcar una casilla,
    descargar en PDF, como imágenes o la página actual, deshacer, rehacer, añadir o abrir
    otro documento, enviar a firmar, quitar lo añadido (firma, iniciales, sello, fecha,
    marca, texto, firma digital o todo; con `items`, solo si hay algo que encaje) y borrar,
    girar o mover páginas. Ante cualquier duda
    devuelve `None` y la petición va al modelo: negación, condición, otra pregunta,
    marcador de dato personal (salvo un nombre, `{{person_n}}`, como quien firma en
    `send`), página fuera del documento, borrar todas las páginas,
    más de `RULES_MAX_STEPS` pasos, dos pasos iguales o un paso sin orden.
    """
    request, names = _swap_names(request)
    if "{{" in request:
        return None
    if _DOUBT_WORDS.search(request.casefold()):
        return None
    fixed = _fixed_answer(request, page_count)
    if fixed is not None:
        return fixed
    if "?" in request or "¿" in request:
        return None
    text = _join_page_lists(_POLITE.sub(" ", _plain(request)))
    steps = [
        _STEP_OPENERS.sub("", _plain(part)) for part in _STEP_SEPARATORS.split(text)
    ]
    steps = [step for step in steps if step]
    if not steps or len(steps) > RULES_MAX_STEPS:
        return None
    calls = [
        _rule_for_step(step, page_count, has_signature, request, items)
        for step in steps
    ]
    if any(call is None for call in calls):
        return None
    if len({str(call) for call in calls}) != len(calls):
        return None
    return _names_back([call for call in calls if call is not None], names)


# Un nombre enmascarado de la petición: solo vale como quien firma en `send`.
_PERSON_MARKER = re.compile(r"\{\{person_\d+\}\}")


def _swap_names(request: str) -> tuple[str, dict[str, str]]:
    """La petición con cada `{{person_n}}` cambiado por una palabra que las reglas leen
    como un nombre, y el mapa de vuelta."""
    names: dict[str, str] = {}

    def swap(found: re.Match) -> str:
        marker = found.group(0)
        word = next((w for w, m in names.items() if m == marker), None)
        if word is None:
            word = f"qqnombre{len(names) + 1}qq"
            names[word] = marker
        return word

    return _PERSON_MARKER.sub(swap, request), names


def _names_back(
    calls: list[dict[str, Any]], names: dict[str, str]
) -> list[dict[str, Any]] | None:
    """Devuelve los marcadores a los pasos. Cada nombre de la petición tiene que ser el
    `signer` de un `send`; si sale en otro sitio o en ninguno, decide el modelo."""
    if not names:
        return calls
    used: set[str] = set()
    back: list[dict[str, Any]] = []
    for call in calls:
        signer = call["input"].get("signer") if call["name"] == "send" else None
        if signer in names:
            used.add(signer)
            back.append({**call, "input": {**call["input"], "signer": names[signer]}})
            continue
        if any(word in str(call) for word in names):
            return None
        back.append(call)
    return back if used == set(names) else None


# Tope de `answer` de shared/tools.json (`answer_max_chars`): el guardrail descarta lo que llega a él.
ANSWER_MAX_CHARS = 600


def clip_answers(
    tool_calls: Sequence[dict], limit: int = ANSWER_MAX_CHARS
) -> list[dict]:
    """Copias de las llamadas con el texto de cada `answer` por debajo de `limit`.

    Un resumen largo se corta al final de su última frase entera (sin frases, en una palabra y con «…»), en vez de
    perderse entero en el guardrail de salida (#169). Lo demás no cambia.
    """
    clipped = []
    for call in tool_calls:
        inputs = call.get("input") if isinstance(call, dict) else None
        text = inputs.get("text") if isinstance(inputs, dict) else None
        if call.get("name") != "answer" or not isinstance(text, str) or len(text) < limit:
            clipped.append(call)
            continue
        cut = text[: limit - 2]
        # at the end of the last whole sentence, so the answer never stops halfway
        ends = [m.end() for m in re.finditer(r"[.!?](?=\s|$)", cut)]
        if ends and ends[-1] > limit // 3:
            short = cut[: ends[-1]].rstrip()
        else:
            space = cut.rfind(" ")
            short = (cut[:space] if space > limit // 2 else cut).rstrip(" ,;:") + "…"
        clipped.append({**call, "input": {**inputs, "text": short}})
    return clipped


# Lo que nombra cada uno de los seis datos guardados en la petición (#182): sus palabras,
# en minúsculas y sin tildes, o un marcador de su tipo, de la API (`{{dni_1}}`) o de la
# web (`{{dni}}`). Sin eso, `set_detail` no guarda nada.
_DETAIL_NAMES = {
    "name": (r"nombre|apellidos?|me llamo|name", ("person", "name")),
    "id": (
        r"dni|nie|nif|documento de identidad|identidad|pasaporte|id|passport",
        ("dni", "nie"),
    ),
    "address": (
        r"direccion|domicilio|vivo en|me he mudado|me mude|address|i live|i moved",
        ("address",),
    ),
    "email": (r"correo|e-?mail|mail", ("email",)),
    "phone": (r"telefono|movil|tlf|tfno|phone|mobile|cell", ("phone",)),
    "iban": (r"iban|cuenta|numero de cuenta|bank account|account", ("iban",)),
}
_REQUEST_MARKER = re.compile(r"\{\{([a-z]+)(?:_\d+)?\}\}")
DETAIL_NOT_NAMED = "detail_not_named"


def names_detail(request: str, key: str) -> bool:
    """Dice si la petición nombra el dato `key` de `set_detail` («mi DNI», «mi correo») o
    trae un valor de su tipo («{{phone_1}}»). «Mi número de socio» no nombra ninguno."""
    words, kinds = _DETAIL_NAMES.get(key, ("", ()))
    if not words:
        return False
    if any(kind in kinds for kind in _REQUEST_MARKER.findall(request)):
        return True
    return re.search(rf"\b(?:{words})\b", _plain(request)) is not None


def drop_unnamed_details(
    tool_calls: Sequence[dict], request: str
) -> tuple[list[dict], list[dict]]:
    """Quita cada `set_detail` cuyo dato no nombra la petición: un número o un texto que
    no es uno de los seis datos se escribe en el documento, no se guarda. Devuelve las
    llamadas que quedan y lo quitado, como el guardrail de salida."""
    kept: list[dict] = []
    dropped: list[dict] = []
    for index, call in enumerate(tool_calls):
        key = (call.get("input") or {}).get("key")
        if call.get("name") == "set_detail" and not names_detail(request, str(key)):
            dropped.append(
                {"index": index, "name": "set_detail", "reason": DETAIL_NOT_NAMED}
            )
            continue
        kept.append(call)
    return kept, dropped


# Sin firma guardada, una petición de firmar nunca acaba en «no puedo» (#210): la caja
# abre Tu firma y firma al guardar. Firmar con certificado o enviar a otra persona no.
_ASKS_TO_SIGN = re.compile(
    r"\bfirm(?:a|alo|ala|amelo|amela|ar|arlo|arla|e|es)\b|\b(?:mi|la) firma\b"
    r"|\bsign(?: it| this| here| the)?\b|\bmy signature\b"
)
_NOT_MY_SIGNATURE = re.compile(
    r"certificado|digital|para que (?:lo |la )?firme|que firme|to sign|for signature"
    r"|quita|borra|remove|delete|cambia|change"
)
_CANNOT = re.compile(
    r"\bno (?:puedo|tienes|tengo|hay|has|se puede)\b|\bsin firma\b|can'?t|cannot"
    r"|don'?t have|do not have|no saved|not saved"
)
_MENTIONS_SIGNATURE = re.compile(r"firma|sign")


def asks_to_sign(request: str) -> bool:
    """Dice si la petición pide poner la firma guardada de la persona: «fírmalo»,
    «firma aquí», «pon mi firma», "sign it". No cuenta una pregunta, firmar con
    certificado, enviar a otra persona para que firme ni quitar o cambiar la firma."""
    text = _plain(request)
    if "?" in request or "¿" in request:
        return False
    return bool(_ASKS_TO_SIGN.search(text)) and not _NOT_MY_SIGNATURE.search(text)


def ask_for_signature(
    tool_calls: Sequence[dict], request: str, has_signature: bool | None
) -> list[dict]:
    """Sin firma guardada, cambia el `answer` que dice que no puede firmar por
    `ask_user` con `signature`: la app abre Tu firma, firma al guardar y sigue con los
    pasos siguientes (#210). Con firma o sin petición de firmar, deja el plan igual."""
    if has_signature is not False or not asks_to_sign(request):
        return list(tool_calls)
    if any(
        call.get("name") == "sign"
        or (
            call.get("name") == "ask_user"
            and (call.get("input") or {}).get("window") == "signature"
        )
        for call in tool_calls
    ):
        return list(tool_calls)
    window = {"name": "ask_user", "input": {"window": "signature"}}
    fixed: list[dict] = []
    for call in tool_calls:
        text = _plain(str((call.get("input") or {}).get("text", "")))
        refuses = (
            call.get("name") == "answer"
            and _MENTIONS_SIGNATURE.search(text)
            and _CANNOT.search(text)
        )
        if refuses:
            if window not in fixed:
                fixed.append(window)
            continue
        fixed.append(call)
    return fixed


def is_answer_only(tool_calls: Sequence[dict]) -> bool:
    """Dice si hay al menos una llamada y todas son `answer`."""
    return bool(tool_calls) and all(call.get("name") == "answer" for call in tool_calls)


class UsageRepository(Protocol):
    def find(self, day: date, client_id: str, ip: str) -> DailyUsage: ...

    def record(self, day: date, client_id: str, ip: str) -> None: ...

    def record_question(self, day: date, client_id: str, ip: str) -> None: ...


# Herramientas cuyo texto ve la persona tal cual: la respuesta y la pregunta de vuelta.
_TEXT_TOOLS = frozenset({"answer", "ask_user"})
# Datos que identifican a alguien por un número o un código (los tipos de `api/guards/pii.py`).
IDENTIFIER_KINDS = frozenset({"dni", "nie", "iban", "email", "phone", "card", "plate"})
# Lo que ve la persona en lugar de un identificador del documento que no escribió ella.
HIDDEN_VALUE = "•••"
_API_MARKER = re.compile(r"\{\{([a-z]+)_\d+\}\}")


def restore_text(text: str, mapping: dict[str, str]) -> str:
    """Devuelve a su valor cada marcador `{{tipo_n}}` de `mapping`; deja los demás."""
    return _API_MARKER.sub(lambda m: mapping.get(m.group(0), m.group(0)), text)


# Un marcador de la API tal como lo puede escribir un traductor: con espacios o en mayúsculas.
_LOOSE_MARKER = re.compile(r"\{\{\s*([A-Za-z]+)_(\d+)\s*\}\}")


def restore_translation(text: str, mapping: dict[str, str]) -> str:
    """Devuelve a su valor cada marcador de la API de una traducción, aunque cambie de
    mayúsculas o lleve espacios, y cambia los que no están en `mapping` por `HIDDEN_VALUE`.

    Los marcadores de la web (`{{name}}`, sin número) siguen igual: la web los devuelve.
    """

    def value(match: re.Match) -> str:
        marker = f"{{{{{match.group(1).lower()}_{match.group(2)}}}}}"
        return mapping.get(marker, HIDDEN_VALUE)

    return _LOOSE_MARKER.sub(value, text)


def _written_name(value: str, request: str) -> str | None:
    """La parte de un nombre que escribió la persona en su petición cuando no lo escribió
    entero: «Ezequiel» de «Ezequiel Frío». El enmascarado da al nombre de pila el marcador
    del nombre completo que sale en el documento."""
    words = value.split()
    for size in range(len(words) - 1, 0, -1):
        for start in range(len(words) - size + 1):
            part = " ".join(words[start : start + size])
            if len(part) > 2 and re.search(rf"(?<!\w){re.escape(part)}(?!\w)", request):
                return part
    return None


def restore_markers(
    tool_calls: Sequence[dict], mapping: dict[str, str], request: str
) -> list[dict]:
    """Copias de las llamadas sin marcadores, para la respuesta al navegador.

    `mapping` es `{marcador: valor}` y `request`, la petición original. En las entradas de
    las herramientas, cada marcador vuelve a su valor; un nombre de persona que la petición
    escribe solo en parte («Ezequiel» por «Ezequiel Frío»), como lo escribió (#182). En el texto de `answer` y `ask_user`
    vuelven los nombres, los lugares y las direcciones; un identificador del documento (DNI,
    NIE, IBAN, tarjeta, matrícula, correo o teléfono) vuelve solo si la persona lo escribió en
    su petición, y si no, se ve como `HIDDEN_VALUE`, igual que un marcador desconocido: la
    caja no repite el número de otra persona y nunca enseña un marcador. Las llamadas de
    entrada no cambian: la traza las guarda enmascaradas.
    """
    typed = {marker for marker, value in mapping.items() if value and value in request}
    written = {
        marker: form
        for marker, value in mapping.items()
        if marker not in typed and (form := _written_name(value, request))
    }

    def visible(match: re.Match) -> str:
        marker = match.group(0)
        if marker not in mapping:
            return HIDDEN_VALUE
        if match.group(1) in IDENTIFIER_KINDS and marker not in typed:
            return HIDDEN_VALUE
        return mapping[marker]

    def as_written(match: re.Match) -> str:
        marker = match.group(0)
        if match.group(1) == "person" and marker in written:
            return written[marker]
        return mapping.get(marker, marker)

    def restore(value, *, shown: bool):
        if isinstance(value, str):
            if shown:
                return _API_MARKER.sub(visible, value)
            return _API_MARKER.sub(as_written, value)
        if isinstance(value, list):
            return [restore(item, shown=shown) for item in value]
        if isinstance(value, dict):
            return {key: restore(item, shown=shown) for key, item in value.items()}
        return value

    return [
        {
            **call,
            "input": restore(call["input"], shown=call.get("name") in _TEXT_TOOLS),
        }
        if "input" in call
        else dict(call)
        for call in tool_calls
    ]


def estimate_cost(
    input_tokens: int,
    output_tokens: int,
    price_in: float,
    price_out: float,
    *,
    cache_read_tokens: int = 0,
    cache_write_tokens: int = 0,
    price_cache_read: float = 0.0,
    price_cache_write: float = 0.0,
) -> float:
    """Coste en dólares; los precios son por millón de tokens."""
    return (
        input_tokens * price_in
        + output_tokens * price_out
        + cache_read_tokens * price_cache_read
        + cache_write_tokens * price_cache_write
    ) / 1_000_000


@dataclass(frozen=True)
class MonthlySpend:
    """Gasto en dólares del mes con la clave del servidor."""

    spent: float


def month_of(day: date) -> date:
    """Primer día del mes de `day`."""
    return day.replace(day=1)


def is_budget_exhausted(spend: MonthlySpend, budget: float) -> bool:
    return spend.spent >= budget


def is_budget_tight(spend: MonthlySpend, budget: float) -> bool:
    """Dice si el gasto del mes llegó al 70 % del presupuesto: desde ahí, Sonnet pasa a Haiku."""
    return spend.spent >= FALLBACK_BUDGET_SHARE * budget


def model_for(choice: str, spend: MonthlySpend | None, budget: float) -> str:
    """El modelo que responde: el elegido, o Haiku si se pidió Sonnet y el gasto del mes ya
    está en el 70 %.

    Sin gasto que mirar (la clave propia de la persona), siempre el elegido.
    """
    chosen = choice if choice in MODEL_CHOICES else DEFAULT_MODEL_CHOICE
    tight = spend is not None and is_budget_tight(spend, budget)
    return FALLBACK_MODEL_CHOICE if tight else chosen


class SpendRepository(Protocol):
    def find(self, month: date) -> MonthlySpend: ...

    def record(self, month: date, cost: float) -> None: ...


def text_reply_as_answer(tool_calls: list[dict], text: str) -> list[dict]:
    """Una respuesta solo de texto, sin llamadas, como una `answer` con ese texto.

    Con `tool_choice: auto` (Sonnet), el modelo puede responder con texto suelto; pasa por
    los mismos chequeos que cualquier `answer`. Con alguna llamada, las llamadas tal cual.
    """
    if tool_calls or not (text or "").strip():
        return tool_calls
    return [{"name": "answer", "input": {"text": text.strip()}}]
