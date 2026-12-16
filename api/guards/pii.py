"""Enmascara y restaura datos personales españoles con marcadores `{{tipo_n}}`.

Enmascara DNI, NIE, IBAN, correo, teléfono, tarjeta y matrícula con reconocedores de Presidio
y expresiones regulares, las direcciones (vía, número, piso, puerta y código postal) con
expresiones regulares, y los nombres de persona y de lugar con el NER de spaCy que Presidio ya
carga (`es_core_news_sm`). Las fechas y los importes no se enmascaran.

El NER se equivoca: solo vale un trozo que no es una etiqueta, un papel («El cliente»), un mes
ni una palabra de la app, que no va todo en mayúsculas y que, si es una sola palabra, spaCy
marca como nombre propio. Un mismo valor lleva el mismo marcador en todo el texto, y el nombre
de pila de una persona, solo, lleva el marcador de su nombre completo.
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache

from presidio_analyzer import (
    AnalyzerEngine,
    Pattern,
    PatternRecognizer,
    RecognizerRegistry,
    RecognizerResult,
)
from presidio_analyzer.nlp_engine import NlpEngineProvider
from presidio_analyzer.predefined_recognizers import (
    CreditCardRecognizer,
    EmailRecognizer,
    EsNieRecognizer,
    EsNifRecognizer,
    IbanRecognizer,
    PhoneRecognizer,
    SpacyRecognizer,
)

from api.guards import topic

LANGUAGE = "es"

# Entidad de Presidio -> tipo del marcador.
ENTITY_TYPES: dict[str, str] = {
    "ES_NIF": "dni",
    "ES_NIE": "nie",
    "IBAN_CODE": "iban",
    "EMAIL_ADDRESS": "email",
    "PHONE_NUMBER": "phone",
    "CREDIT_CARD": "card",
    "ES_PLATE": "plate",
    "ES_ADDRESS": "address",
    "ES_POSTCODE": "address",
    "PERSON": "person",
    "LOCATION": "place",
}

# Tipos que identifican a alguien por un número o un código, no por su nombre.
IDENTIFIER_TYPES = frozenset({"dni", "nie", "iban", "email", "phone", "card", "plate"})

# Ante dos detecciones del mismo tramo gana la de menor índice.
_PRIORITY = (
    "dni",
    "nie",
    "iban",
    "card",
    "email",
    "phone",
    "plate",
    "address",
    "person",
    "place",
)

_MARKER = re.compile(r"\{\{[a-z]+_\d+\}\}")
# Marcadores que ya trae el texto, también los de *Tus datos* que pone la web (`{{name}}`).
_ANY_MARKER = re.compile(r"\{\{[^{}]*\}\}")

# Las expresiones distinguen mayúsculas: un nombre de calle empieza por mayúscula, «por» no es «Pº».
_FLAGS = re.MULTILINE

_STREET = (
    r"(?:[Cc]alle|C/|[Cc]\.|[Aa]venida|[Aa]vda\.?|[Aa]v\.|[Pp]laza|[Pp]za\.?|[Pp]aseo|P[ºo]\.?"
    r"|[Cc]amino|[Cc]arretera|[Cc]tra\.?|[Rr]onda|[Tt]raves[ií]a|[Gg]lorieta|[Pp]asaje"
    r"|[Uu]rbanizaci[oó]n|[Uu]rb\.|[Bb]arrio|[Pp]ol[ií]gono)"
)
_STREET_NAME = r"[ \t]*(?:(?:de|del|de la|de los|de las)[ \t]+)?[A-ZÁÉÍÓÚÑÜ0-9][\wÁÉÍÓÚÑÜáéíóúñü'’.\- ]{0,50}?"
_NUMBER = (
    r",?[ \t]*(?:n\.?[ \t]?º|nº|n\.|núm\.?|número|nave|local|parcela|km\.?)?[ \t]*"
    r"\d{1,4}[ \t]?[A-Za-z]?\b"
)
_EXTRA = (
    r"(?:[ \t]*,?[ \t]*(?:\d{1,2}[ \t]?[ºª][ \t]?[A-Za-z0-9]?\b|(?:piso|planta|puerta|portal|esc\.?"
    r"|escalera|bajo|ático|entresuelo|izq\.?|izquierda|dcha\.?|derecha)\b[ \t]*[\wºª]{0,4}))*"
)
_ADDRESS = Pattern("direccion", rf"\b{_STREET}{_STREET_NAME}{_NUMBER}{_EXTRA}", 0.85)
# Código postal: tras «CP» o «C.P.», o seguido de su población en mayúscula, que entra en el
# tramo. «12000 euros» no lo es.
_CP = r"(?:0[1-9]|[1-4]\d|5[0-2])\d{3}"
_TOWN = r"[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:[ \t]+(?:de[ \t]+|del[ \t]+|de[ \t]+la[ \t]+)?[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)*"
_POSTCODES = [
    Pattern(
        "codigo_postal_cp",
        rf"(?:(?<=CP )|(?<=CP: )|(?<=CP)|(?<=C\.P\. )|(?<=C\.P\.: )|(?<=C\.P\.)){_CP}\b",
        0.85,
    ),
    Pattern(
        "codigo_postal_poblacion",
        rf"\b{_CP}\b(?![ \t]*(?:EUR|Euros?|€))[ \t]*,?[ \t]+{_TOWN}",
        0.85,
    ),
]
# Matrícula española: 1234 BCD (sin vocales, Ñ ni Q) o la antigua provincial, M-1234-AB.
_PLATE = Pattern(
    "matricula",
    r"\b\d{4}[ \-]?[BCDFGHJKLMNPRSTVWXYZ]{3}\b|\b[A-Z]{1,2}-\d{4}-[A-Z]{1,2}\b",
    0.85,
)


def _words(text: str) -> frozenset[str]:
    return frozenset(text.split())


# Palabras que el NER marca como nombre o lugar y no lo son: etiquetas, papeles, meses, la app.
_NOT_NAMES = _words(
    """
    cliente clientes profesional profesionales arrendador arrendadora arrendatario arrendataria
    arrendadores arrendatarios propietario propietaria inquilino inquilina firmante firmantes
    titular acreedor acreedora deudor deudora empresa comprador compradora vendedor vendedora
    alumno alumna padre madre tutor tutora contratante contratista parte partes interesado
    interesada solicitante representante autorizado autorizada socio socia trabajador trabajadora
    nombre apellidos apellido domicilio direccion correo email telefono movil fecha firma fdo
    firmado dni nie nif cif iban lugar curso cuota precio importe total concepto referencia
    asunto observaciones poblacion provincia localidad municipio pais nacionalidad edad tarjeta
    matricula cuenta banco clipito lite ayuntamiento juzgado juzgados registro ley leyes real
    decreto codigo reglamento contrato acuerdo anexo clausula objeto duracion plazo pago agencia
    tributaria seguridad social hacienda ministerio colegio instituto universidad hospital museo
    enero febrero marzo abril mayo junio julio agosto septiembre setiembre octubre noviembre
    diciembre january february march april june july august september october november december
    lunes martes miercoles jueves viernes sabado domingo monday tuesday wednesday thursday friday
    saturday sunday ademas queda comun conforme hoy manana senor senora ies ceip
    espana spain francia france portugal italia italy alemania germany europa europe andorra
    marruecos inglaterra england irlanda ireland
    """
)
_JOINERS = _words(
    "el la los las lo un una de del y e o a en por para con d dna don dona sr sra srta"
    " the of and mr mrs ms i da das do dos di du van von der den le"
)
# Cortes de un trozo del NER: saltos de línea, dos puntos, viñetas, comillas o dos espacios.
_PIECE_BREAK = re.compile(r"[\n\r:;·•|␞(){}\[\]\"«»“”]|\.\s|\s{2,}")
_WORD = re.compile(r"\S+")
_EDGE = ".,;'’?!¿¡"
# Forma jurídica tras un nombre: es una empresa, no una persona («Reformas Levante S.L.»).
_COMPANY = re.compile(
    r"[\s,]*(?:S\.?\s?L\.?(?:U\.?)?|S\.?\s?A\.?(?:U\.?)?|S\.?\s?Coop\.?|C\.?\s?B\.?)(?!\w)"
)
_COMPANY_WORDS = frozenset(
    {"s.l", "sl", "s.a", "sa", "slu", "s.l.u", "sau", "s.a.u", "s.coop", "c.b", "cb"}
)
# Comilla de apertura justo antes: un texto citado, no un nombre («Añade el texto 'Cambio'»).
_QUOTE_BEFORE = re.compile(r"[\"'«“‘]\s*$")
# Inicio de una frase: el principio del texto, un salto de línea o un punto, y signos de apertura.
_SENTENCE_START = re.compile(r"(?:^|[\n\r.!?␞:])[\s¿¡\"«“(]*$")


def _plain(word: str) -> str:
    decomposed = unicodedata.normalize("NFKD", word.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).strip(_EDGE)


def _is_common(word: str) -> bool:
    plain = _plain(word)
    return (
        not plain
        or plain in _NOT_NAMES
        or plain in _JOINERS
        or topic.DOCUMENT_VOCABULARY.fullmatch(plain) is not None
    )


def _trimmed(text: str, words: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Sin signos en los bordes ni palabras de enlace o en minúscula al principio y al final."""
    words = [
        (
            start + len(text[start:end]) - len(text[start:end].lstrip(_EDGE)),
            end - (len(text[start:end]) - len(text[start:end].rstrip(_EDGE))),
        )
        for start, end in words
    ]
    words = [(start, end) for start, end in words if end > start]

    def weak(word: tuple[int, int]) -> bool:
        return not text[word[0]].isupper() or _plain(text[slice(*word)]) in _JOINERS

    while words and weak(words[0]):
        words.pop(0)
    while words and weak(words[-1]):
        words.pop()
    return words


def _runs(text: str, words: list[tuple[int, int]]) -> list[list[tuple[int, int]]]:
    """Las palabras partidas por cada palabra en minúscula que no es de enlace: un nombre
    no lleva un verbo en medio («Federico pon Paco» son dos nombres, no uno)."""
    runs: list[list[tuple[int, int]]] = [[]]
    for word in words:
        if text[word[0]].islower() and _plain(text[slice(*word)]) not in _JOINERS:
            runs.append([])
        else:
            runs[-1].append(word)
    return [run for run in runs if run]


def _name_pieces(
    text: str, start: int, end: int, doc, strict: bool
) -> list[tuple[int, int]]:
    """Los tramos de una detección del NER que parecen de verdad un nombre o un lugar."""
    pieces: list[tuple[int, int]] = []
    cursor = start
    for cut in [*_PIECE_BREAK.finditer(text, start, end), None]:
        stop = cut.start() if cut else end
        found = [
            (cursor + m.start(), cursor + m.end())
            for m in _WORD.finditer(text[cursor:stop])
        ]
        for run in _runs(text, found):
            words = _trimmed(text, run)
            if words and _looks_like_name(text, words, doc, strict):
                pieces.append((words[0][0], words[-1][1]))
        if cut is None:
            break
        cursor = cut.end()
    return pieces


def _is_proper_noun(text: str, word: tuple[int, int], doc) -> bool:
    span = doc.char_span(word[0], word[1], alignment_mode="expand")
    return span is not None and all(token.pos_ == "PROPN" for token in span)


def _looks_like_name(
    text: str, words: list[tuple[int, int]], doc, strict: bool
) -> bool:
    piece = text[words[0][0] : words[-1][1]]
    if len(piece) < 2 or any(c.isdigit() for c in piece):
        return False
    if _plain(text[slice(*words[-1])]) in _COMPANY_WORDS or _COMPANY.match(
        text, words[-1][1]
    ):
        return False
    if not any(c.islower() for c in piece):
        return False  # todo en mayúsculas: un título del documento
    if any(_plain(text[slice(*w)]) in _NOT_NAMES for w in words):
        return False
    content = [w for w in words if not _is_common(text[slice(*w)])]
    if not content:
        return False
    if strict and len(content) < 2:
        return False
    if len(words) == 1:
        # Una palabra sola al empezar una frase suele ser una orden o una etiqueta («Fírmalo»).
        before = text[: words[0][0]]
        if _SENTENCE_START.search(before) or _QUOTE_BEFORE.search(before):
            return False
        return _is_proper_noun(text, words[0], doc)
    if strict:
        # MISC del NER: dos palabras o más, todas nombres propios en mayúscula inicial.
        return len(content) > 1 and all(
            text[w[0]].isupper() and _is_proper_noun(text, w, doc) for w in content
        )
    return True


class _NameRecognizer(SpacyRecognizer):
    """Nombres de persona y de lugar del NER de spaCy, sin los trozos que no lo son.

    El modelo pequeño etiqueta muchos nombres como MISC: esos pasan con una regla más estricta.
    """

    def analyze(self, text, entities, nlp_artifacts=None):
        results = super().analyze(text, entities, nlp_artifacts)
        if not results:
            return results
        doc = nlp_artifacts.tokens
        kept: list[RecognizerResult] = []
        for result in results:
            strict = result.entity_type == "MISC_NAME"
            entity = "PERSON" if strict else result.entity_type
            for start, end in _name_pieces(text, result.start, result.end, doc, strict):
                kept.append(RecognizerResult(entity, start, end, result.score))
        return kept


@lru_cache(maxsize=1)
def _engine() -> AnalyzerEngine:
    nlp_engine = NlpEngineProvider(
        nlp_configuration={
            "nlp_engine_name": "spacy",
            "models": [{"lang_code": LANGUAGE, "model_name": "es_core_news_sm"}],
            "ner_model_configuration": {
                "model_to_presidio_entity_mapping": {
                    "PER": "PERSON",
                    "LOC": "LOCATION",
                    "MISC": "MISC_NAME",
                },
                "labels_to_ignore": ["ORG"],
                "low_score_entity_names": [],
            },
        }
    ).create_engine()
    registry = RecognizerRegistry(supported_languages=[LANGUAGE])
    registry.add_recognizer(EsNifRecognizer(supported_language=LANGUAGE))
    registry.add_recognizer(EsNieRecognizer(supported_language=LANGUAGE))
    registry.add_recognizer(IbanRecognizer(supported_language=LANGUAGE))
    registry.add_recognizer(EmailRecognizer(supported_language=LANGUAGE))
    registry.add_recognizer(
        PhoneRecognizer(supported_regions=("ES",), supported_language=LANGUAGE)
    )
    registry.add_recognizer(CreditCardRecognizer(supported_language=LANGUAGE))
    registry.add_recognizer(
        PatternRecognizer(
            supported_entity="ES_PLATE",
            patterns=[_PLATE],
            supported_language=LANGUAGE,
            global_regex_flags=_FLAGS,
        )
    )
    registry.add_recognizer(
        PatternRecognizer(
            supported_entity="ES_ADDRESS",
            patterns=[_ADDRESS],
            supported_language=LANGUAGE,
            global_regex_flags=_FLAGS,
        )
    )
    registry.add_recognizer(
        PatternRecognizer(
            supported_entity="ES_POSTCODE",
            patterns=_POSTCODES,
            supported_language=LANGUAGE,
            global_regex_flags=_FLAGS,
        )
    )
    registry.add_recognizer(
        _NameRecognizer(
            supported_language=LANGUAGE,
            supported_entities=["PERSON", "LOCATION", "MISC_NAME"],
        )
    )
    return AnalyzerEngine(
        registry=registry,
        nlp_engine=nlp_engine,
        supported_languages=[LANGUAGE],
    )


# (inicio, fin, tipo, valor que vuelve al restaurar)
_Detection = tuple[int, int, str, str]


def _without_overlaps(found: list[_Detection]) -> list[_Detection]:
    """Ante un solape gana la más larga; a igual tramo, el tipo de `_PRIORITY`."""
    found = sorted(found, key=lambda d: (-(d[1] - d[0]), _PRIORITY.index(d[2]), d[0]))
    kept: list[_Detection] = []
    for detection in found:
        if all(detection[1] <= k[0] or detection[0] >= k[1] for k in kept):
            kept.append(detection)
    kept.sort()
    return kept


def _merge_addresses(found: list[_Detection], text: str) -> list[_Detection]:
    """Une una dirección con el código postal o la población que la siguen."""
    merged: list[_Detection] = []
    for detection in found:
        if merged:
            last = merged[-1]
            gap = text[last[1] : detection[0]]
            if (
                last[2] == "address"
                and detection[2] in ("address", "place")
                and re.fullmatch(r"[ \t]*,?[ \t]*", gap)
            ):
                merged[-1] = (
                    last[0],
                    detection[1],
                    "address",
                    text[last[0] : detection[1]],
                )
                continue
        merged.append(detection)
    return merged


def _repeat_everywhere(found: list[_Detection], text: str) -> list[_Detection]:
    """El mismo valor lleva el mismo marcador en todo el texto, y el nombre de pila solo, el de
    su nombre completo, si no lo comparte con otra persona."""
    values = {(kind, value) for _, _, kind, value in found}
    first_names: dict[str, set[str]] = {}
    for kind, value in values:
        words = value.split()
        if (
            kind == "person"
            and len(words) > 1
            and len(words[0]) > 2
            and not _is_common(words[0])
        ):
            first_names.setdefault(words[0], set()).add(value)
    aliases = {
        name: next(iter(full)) for name, full in first_names.items() if len(full) == 1
    }
    # Un nombre de pila suelto que el NER vio aparte pasa al marcador de su nombre completo.
    found = [
        (start, end, "person", aliases[value])
        if value in aliases
        else (start, end, kind, value)
        for start, end, kind, value in found
    ]
    values = {(kind, value) for _, _, kind, value in found}
    searches = [(value, kind, value) for kind, value in values]
    searches += [(name, "person", full) for name, full in aliases.items()]
    extra = list(found)
    for needle, kind, value in searches:
        for match in re.finditer(rf"(?<!\w){re.escape(needle)}(?!\w)", text):
            extra.append((match.start(), match.end(), kind, value))
    return _without_overlaps(list(set(extra)))


def _detections(text: str) -> list[_Detection]:
    """Detecciones sin solapes, fuera de los marcadores que ya trae el texto."""
    results = _engine().analyze(
        text=text, language=LANGUAGE, entities=[*ENTITY_TYPES, "MISC_NAME"]
    )
    taken = [(m.start(), m.end()) for m in _ANY_MARKER.finditer(text)]
    found = [
        (r.start, r.end, ENTITY_TYPES[r.entity_type], text[r.start : r.end])
        for r in results
        if all(r.end <= s or r.start >= e for s, e in taken)
    ]
    found = _merge_addresses(_without_overlaps(found), text)
    found = _repeat_everywhere(found, text)
    return [d for d in found if all(d[1] <= s or d[0] >= e for s, e in taken)]


def kind_of(marker: str) -> str:
    """El tipo de un marcador `{{tipo_n}}`: `dni`, `person`…"""
    return marker.strip("{}").rsplit("_", 1)[0]


def mask(text: str) -> tuple[str, dict[str, str]]:
    """Sustituye cada dato personal por `{{tipo_n}}` y devuelve el mapa inverso."""
    if not text:
        return text, {}
    markers: dict[tuple[str, str], str] = {}
    counts: dict[str, int] = {}
    mapping: dict[str, str] = {}
    parts: list[str] = []
    cursor = 0
    for start, end, kind, value in _detections(text):
        marker = markers.get((kind, value))
        if marker is None:
            counts[kind] = counts.get(kind, 0) + 1
            marker = "{{" + f"{kind}_{counts[kind]}" + "}}"
            markers[(kind, value)] = marker
            mapping[marker] = value
        parts.append(text[cursor:start])
        parts.append(marker)
        cursor = end
    parts.append(text[cursor:])
    return "".join(parts), mapping


def unmask(text: str, mapping: dict[str, str]) -> str:
    """Devuelve cada marcador de `mapping` a su valor; deja los demás."""
    return _MARKER.sub(lambda m: mapping.get(m.group(0), m.group(0)), text)
