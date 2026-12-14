"""Enmascara y restaura datos personales españoles con marcadores `{{tipo_n}}`."""

from __future__ import annotations

import re
from functools import lru_cache

from presidio_analyzer import AnalyzerEngine, RecognizerRegistry
from presidio_analyzer.nlp_engine import NlpEngineProvider
from presidio_analyzer.predefined_recognizers import (
    EmailRecognizer,
    EsNieRecognizer,
    EsNifRecognizer,
    IbanRecognizer,
    PhoneRecognizer,
)

LANGUAGE = "es"

# Entidad de Presidio -> tipo del marcador.
ENTITY_TYPES: dict[str, str] = {
    "ES_NIF": "dni",
    "ES_NIE": "nie",
    "IBAN_CODE": "iban",
    "EMAIL_ADDRESS": "email",
    "PHONE_NUMBER": "phone",
}

_MARKER = re.compile(r"\{\{[a-z]+_\d+\}\}")


@lru_cache(maxsize=1)
def _engine() -> AnalyzerEngine:
    nlp_engine = NlpEngineProvider(
        nlp_configuration={
            "nlp_engine_name": "spacy",
            "models": [{"lang_code": LANGUAGE, "model_name": "es_core_news_sm"}],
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
    return AnalyzerEngine(
        registry=registry,
        nlp_engine=nlp_engine,
        supported_languages=[LANGUAGE],
    )


def _detections(text: str) -> list[tuple[int, int, str]]:
    """Detecciones sin solapes: ante un solape gana la más larga."""
    results = _engine().analyze(
        text=text, language=LANGUAGE, entities=list(ENTITY_TYPES)
    )
    found = [(r.start, r.end, ENTITY_TYPES[r.entity_type]) for r in results]
    found.sort(key=lambda d: (-(d[1] - d[0]), d[0]))
    kept: list[tuple[int, int, str]] = []
    for start, end, kind in found:
        if all(end <= k[0] or start >= k[1] for k in kept):
            kept.append((start, end, kind))
    kept.sort()
    return kept


def mask(text: str) -> tuple[str, dict[str, str]]:
    """Sustituye cada dato personal por `{{tipo_n}}` y devuelve el mapa inverso."""
    if not text:
        return text, {}
    markers: dict[tuple[str, str], str] = {}
    counts: dict[str, int] = {}
    mapping: dict[str, str] = {}
    parts: list[str] = []
    cursor = 0
    for start, end, kind in _detections(text):
        value = text[start:end]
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
