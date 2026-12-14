"""Raíz de composición del módulo: crea y conecta las dependencias concretas."""

from __future__ import annotations

import os
from functools import lru_cache

from api.feedback.application import RecordFeedback
from api.feedback.infrastructure.langfuse_scores import build_scores


@lru_cache(maxsize=1)
def get_record_feedback() -> RecordFeedback:
    return RecordFeedback(
        build_scores(
            os.environ.get("LANGFUSE_PUBLIC_KEY"),
            os.environ.get("LANGFUSE_SECRET_KEY"),
            os.environ.get("LANGFUSE_HOST"),
        )
    )
