"""Reglas de la caja de peticiones: límites diarios, comando, páginas que ve el modelo y errores."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import date
from typing import Any, Protocol

DAILY_LIMIT_PER_CLIENT = 10
DAILY_LIMIT_PER_IP = 10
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
# Respuestas que no afirman nada del contenido: no necesitan cita.
FIXED_ANSWERS = (
    BLOCKED_MESSAGE,
    NOT_FOUND_MESSAGE,
    PRIVATE_DATA_MESSAGE,
    TOO_MANY_STEPS_MESSAGE,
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
        command = cls(
            request, "", page_count, client_id, ip, translate_on_server, has_signature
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
    ) -> AskCommand:
        return replace(
            self,
            request=request,
            page_text=page_text,
            extra_text=extra_text,
            whole_text=whole_text,
        )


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


def not_found_answer() -> dict:
    """La llamada `answer` que sustituye a una respuesta con una cita que no se comprueba."""
    return {"name": "answer", "input": {"text": NOT_FOUND_MESSAGE}}


# Ruta de reglas: órdenes comunes que se resuelven sin llamar al modelo.
RULES_MAX_STEPS = 8

# Palabras que convierten una orden en duda (negación, condición o excepción).
# Se buscan con tildes: «sí» afirma, «si» condiciona.
_DOUBT_WORDS = re.compile(
    r"\b(no|nunca|jamás|jamas|sin|si|cuando|pero|aunque|salvo|excepto|solo|sólo|"
    r"not|never|don['’]?t|do not|without|if|unless|but|except|when|only)\b"
)
_STEP_SEPARATORS = re.compile(r",|;|\by\b|\band\b|\bthen\b")
_POLITE = re.compile(r"\b(por favor|please)\b")

_FILL_STEP = re.compile(
    r"(rellen(a|alo|ala|ar)"
    r"( (el|la|este|esta) (formulario|contrato|documento|autorizacion|solicitud))?"
    r"( (con )?(mis|los) datos( guardados)?)?"
    r"|fill( it)?( (in|out))?( the (form|contract|document))?"
    r"( with my (details|data|information))?)"
)
_SIGN_STEP = re.compile(
    r"(firma(r|lo|la)?"
    r"( (el|la|este|esta) (documento|contrato|formulario|autorizacion|solicitud))?"
    r"|sign( it)?( (the|this) (document|contract|form|authorization))?)"
)
# Firmar con certificado: la ventana del certificado, nunca la firma guardada. La persona
# elige el certificado o escribe su contraseña y pulsa; la ruta no firma.
_DOC = r"(?: (?:el|la|este|esta) (?:documento|contrato|formulario|autorizacion|solicitud))?"
_DOC_EN = r"(?: it| (?:the|this) (?:document|contract|form|authorization))?"
_CERTIFICATE = (
    r"(?:(?:mi|el|tu|un) )?(?:certificado(?: digital| electronico)?"
    r"(?: (?:de la|del|de) fnmt)?|fnmt|firma digital|firma electronica)"
)
_CERT_STEP = re.compile(
    rf"firma(?:r|lo|la)?{_DOC} (?:con|usando|mediante) {_CERTIFICATE}"
    rf"|firma(?:r|lo|la)?{_DOC} digitalmente|firma(?:r|lo|la)? digitalmente{_DOC}"
    r"|(?:pon|poner|usa|usar|anade|anadir) (?:la |mi )?firma digital"
    r"|firma digital|firma con certificado( digital)?"
    rf"|sign{_DOC_EN} (?:with|using) (?:my |the |a )?(?:digital |fnmt |electronic )?"
    r"certificate(?: from (?:the )?fnmt)?"
    rf"|sign{_DOC_EN} with (?:my |the )?fnmt"
    rf"|digitally sign{_DOC_EN}|sign{_DOC_EN} digitally"
    r"|(?:add|use|apply|put) (?:my |a |the )?digital signature|digital signature"
)
_DATE_STEP = re.compile(
    r"(pon(er)?|anade|anadir|agrega) (la )?fecha( de hoy)?"
    r"|(add|put|insert) (the )?(today's |todays )?date( of today)?"
)
_CHECK_STEP = re.compile(
    r"marc(a|ar) (la )?casilla\b.*|marc(a|ar) que .+"
    r"|(tick|check) (the|a) ([a-z]+ )?(box|checkbox)\b.*|tick .+"
)
_DOWNLOAD_STEP = re.compile(
    r"(descarga(lo|la)?|descargar)( (en|como) pdf)?"
    r"|download( it)?( (as|in) (a )?pdf)?"
)
_DELETE_STEP = re.compile(
    r"(?:borra|borrar|elimina|eliminar|quita|quitar) la pagina (?P<es>\d+)"
    r"|(?:delete|remove) page (?P<en>\d+)"
)
_ROTATE_STEP = re.compile(
    r"(?:gira|girar|rota|rotar) la pagina (?P<es>\d+)"
    r"(?: (?P<es_deg>90|180|270|noventa|ciento ochenta|doscientos setenta))?(?: grados)?"
    r"|rotate page (?P<en>\d+)(?: (?:by )?(?P<en_deg>90|180|270))?(?: degrees)?"
)
_DEGREES = {
    "90": 90,
    "noventa": 90,
    "180": 180,
    "ciento ochenta": 180,
    "270": 270,
    "doscientos setenta": 270,
}


def _plain(text: str) -> str:
    """Minúsculas, sin tildes y sin puntuación final ni espacios repetidos."""
    decomposed = unicodedata.normalize("NFD", text.casefold())
    stripped = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", stripped).strip(" .!¡")


def _page_step(
    name: str, number: str, page_count: int, extra: dict[str, Any]
) -> dict[str, Any] | None:
    page = int(number)
    if not 1 <= page <= page_count:
        return None
    return {"name": name, "input": {"pages": [page], **extra}}


def _rule_for_step(
    step: str, page_count: int, has_signature: bool | None
) -> dict[str, Any] | None:
    """La llamada de una orden que encaja entera con `step`, o `None`."""
    item_page = {"page": 1} if page_count == 1 else {}
    if _FILL_STEP.fullmatch(step):
        return {"name": "fill", "input": {}}
    if _CERT_STEP.fullmatch(step):
        return {"name": "ask_user", "input": {"window": "certificate"}}
    if _SIGN_STEP.fullmatch(step):
        if has_signature is False:
            return {"name": "ask_user", "input": {"window": "signature"}}
        return {"name": "sign", "input": {}}
    if _DATE_STEP.fullmatch(step):
        return {"name": "add_item", "input": {"type": "date", **item_page}}
    if _CHECK_STEP.fullmatch(step):
        return {"name": "add_item", "input": {"type": "check", **item_page}}
    if _DOWNLOAD_STEP.fullmatch(step):
        return {"name": "download", "input": {"format": "pdf"}}
    found = _DELETE_STEP.fullmatch(step)
    if found:
        number = found.group("es") or found.group("en")
        return _page_step("delete_pages", number, page_count, {})
    found = _ROTATE_STEP.fullmatch(step)
    if found:
        number = found.group("es") or found.group("en")
        degrees = found.group("es_deg") or found.group("en_deg")
        return _page_step(
            "rotate_pages", number, page_count, {"degrees": _DEGREES.get(degrees, 90)}
        )
    return None


def plan_by_rules(
    request: str, page_count: int, has_signature: bool | None = None
) -> list[dict[str, Any]] | None:
    """Plan de una petición de órdenes comunes y sin ambigüedad, sin llamar al modelo.

    Parte la petición en pasos (comas, «y», «and», «then») y exige que cada uno encaje
    entero en una orden cerrada: rellenar, firmar, firmar con certificado (la ventana del
    certificado), poner la fecha, marcar una casilla, descargar en PDF, borrar o girar una
    página. Ante cualquier duda devuelve `None` y
    la petición va al modelo: negación, condición, pregunta, marcador de dato personal,
    página fuera del documento, más de `RULES_MAX_STEPS` pasos o un paso sin orden.
    """
    if "{{" in request or "?" in request or "¿" in request:
        return None
    if _DOUBT_WORDS.search(request.casefold()):
        return None
    text = _POLITE.sub(" ", _plain(request))
    steps = [_plain(part) for part in _STEP_SEPARATORS.split(text)]
    steps = [step for step in steps if step]
    if not steps or len(steps) > RULES_MAX_STEPS:
        return None
    calls = [_rule_for_step(step, page_count, has_signature) for step in steps]
    if any(call is None for call in calls):
        return None
    if len({str(call) for call in calls}) != len(calls):
        return None
    return [call for call in calls if call is not None]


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


def restore_markers(
    tool_calls: Sequence[dict], mapping: dict[str, str], request: str
) -> list[dict]:
    """Copias de las llamadas sin marcadores, para la respuesta al navegador.

    `mapping` es `{marcador: valor}` y `request`, la petición original. En las entradas de
    las herramientas, cada marcador vuelve a su valor. En el texto de `answer` y `ask_user`
    vuelven los nombres, los lugares y las direcciones; un identificador del documento (DNI,
    NIE, IBAN, tarjeta, matrícula, correo o teléfono) vuelve solo si la persona lo escribió en
    su petición, y si no, se ve como `HIDDEN_VALUE`, igual que un marcador desconocido: la
    caja no repite el número de otra persona y nunca enseña un marcador. Las llamadas de
    entrada no cambian: la traza las guarda enmascaradas.
    """
    typed = {marker for marker, value in mapping.items() if value and value in request}

    def visible(match: re.Match) -> str:
        marker = match.group(0)
        if marker not in mapping:
            return HIDDEN_VALUE
        if match.group(1) in IDENTIFIER_KINDS and marker not in typed:
            return HIDDEN_VALUE
        return mapping[marker]

    def restore(value, *, shown: bool):
        if isinstance(value, str):
            if shown:
                return _API_MARKER.sub(visible, value)
            return restore_text(value, mapping)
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


class SpendRepository(Protocol):
    def find(self, month: date) -> MonthlySpend: ...

    def record(self, month: date, cost: float) -> None: ...
