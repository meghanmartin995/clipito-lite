"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from functools import lru_cache

from api.feedback.application import RecordFeedback


@lru_cache(maxsize=1)
def get_record_feedback() -> RecordFeedback:
    # Langfuse se importa con la primera puntuación y no al arrancar: su SDK tarda en cargar.
    from api.feedback.infrastructure.langfuse_scores import build_scores

    return RecordFeedback(
        build_scores(
            os.environ.get("LANGFUSE_PUBLIC_KEY"),
            os.environ.get("LANGFUSE_SECRET_KEY"),
            os.environ.get("LANGFUSE_HOST"),
        )
    )
