"""Caso de uso del feedback y el puerto que necesita."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

__all__ = [
    "FeedbackCommand",
    "FeedbackScores",
    "FeedbackUnavailable",
    "RecordFeedback",
]


class FeedbackUnavailable(Exception):
    """El almacén de puntuaciones no acepta el feedback."""


@dataclass(frozen=True)
class FeedbackCommand:
    trace_id: str
    value: int


class FeedbackScores(Protocol):
    def record(self, trace_id: str, value: int) -> bool: ...


class RecordFeedback:
    def __init__(self, scores: FeedbackScores) -> None:
        self._scores = scores

    def record(self, command: FeedbackCommand) -> bool:
        return self._scores.record(command.trace_id, command.value)
