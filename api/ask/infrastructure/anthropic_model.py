"""Adaptador de Claude al puerto `ActionModel`; el modelo sale de `ANTHROPIC_MODEL`."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import anthropic

from api.ask.application import (
    ModelBudgetExhausted,
    ModelKeyRejected,
    ModelReply,
    ModelUnavailable,
)
from api.ask.domain import estimate_cost
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS

MODEL = "claude-haiku-5-5"
# Dólares por millón de tokens (entrada, salida). Haiku 5.5 es el Claude más barato y el de la demo.
# Solo entran modelos que aceptan esta petición: Sonnet 5.5 y Opus 5.5 rechazan
# `tool_choice: any` y `thinking: disabled`.
PRICES_PER_MTOK: dict[str, tuple[float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50),
}
PRICE_INPUT_PER_MTOK, PRICE_OUTPUT_PER_MTOK = PRICES_PER_MTOK[MODEL]
MAX_OUTPUT_TOKENS = 1024
TIMEOUT_SECONDS = 15.0
MAX_RETRIES = 1

_SPEND_MARKERS = ("credit balance", "usage limit", "spend limit", "spending limit")

DEFAULT_TOOLS_PATH = Path(__file__).resolve().parents[3] / "shared" / "tools.json"


def load_demo_tools(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return [
        {
            "name": tool["name"],
            "description": tool["description"],
            "input_schema": tool["input_schema"],
        }
        for tool in data["tools"]
        if tool.get("demo") is True
    ]


def is_spend_limit_message(message: str) -> bool:
    """Dice si el mensaje de un 400 habla de saldo de crédito o de límite de uso o de gasto."""
    lowered = message.lower()
    return any(marker in lowered for marker in _SPEND_MARKERS)


def _is_budget_error(error: anthropic.APIError) -> bool:
    if isinstance(error, anthropic.APIStatusError):
        if error.status_code == 402:
            return True
        if isinstance(error, anthropic.BadRequestError):
            return is_spend_limit_message(str(error.message))
        if isinstance(error, anthropic.RateLimitError):
            return "retry-after" not in error.response.headers
    return False


def build_client(api_key: str | None) -> anthropic.Anthropic | None:
    """Cliente del SDK; sin clave no hay cliente y cada llamada falla con `ModelUnavailable`."""
    if not api_key:
        return None
    # Sin trazas propias del SDK: la traza de Langfuse ya lleva la generación, y otra duplicaría el coste.
    return anthropic.Anthropic(
        api_key=api_key,
        timeout=TIMEOUT_SECONDS,
        max_retries=MAX_RETRIES,
        open_telemetry=False,
    )


class HaikuModel:
    def __init__(
        self,
        client: Any | None,
        tools_path: Path = DEFAULT_TOOLS_PATH,
        prompt_version: str = PROMPT_VERSION,
        model: str = MODEL,
    ) -> None:
        if model not in PRICES_PER_MTOK:
            raise ValueError(f"Modelo sin precio conocido: {model}")
        self._client = client
        self._model = model
        self._tools = load_demo_tools(tools_path)
        self._prompt_version = prompt_version

    @property
    def prompt_version(self) -> str:
        return self._prompt_version

    def plan(self, request: str, page_text: str) -> ModelReply:
        if self._client is None:
            raise ModelUnavailable("Falta la clave del modelo")
        try:
            response = self._client.messages.create(
                model=self._model,
                max_tokens=MAX_OUTPUT_TOKENS,
                system=PROMPTS[self._prompt_version],
                tools=self._tools,
                tool_choice={"type": "any"},
                thinking={"type": "disabled"},
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "text",
                                "text": f"<document>\n{page_text}\n</document>",
                            },
                            {"type": "text", "text": request},
                        ],
                    }
                ],
            )
        except anthropic.AuthenticationError as error:
            raise ModelKeyRejected("El modelo ha rechazado la clave") from error
        except anthropic.APIError as error:
            if _is_budget_error(error):
                raise ModelBudgetExhausted("El modelo no tiene crédito") from error
            raise ModelUnavailable("El modelo no ha respondido") from error

        tool_calls: list[dict[str, Any]] = []
        texts: list[str] = []
        for block in response.content:
            if block.type == "tool_use":
                tool_calls.append({"name": block.name, "input": block.input})
            elif block.type == "text":
                texts.append(block.text)
        input_tokens = response.usage.input_tokens
        output_tokens = response.usage.output_tokens
        price_in, price_out = PRICES_PER_MTOK[self._model]
        return ModelReply(
            tool_calls=tool_calls,
            text="\n".join(texts),
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost=estimate_cost(
                input_tokens,
                output_tokens,
                price_in,
                price_out,
            ),
            model=self._model,
            prompt_version=self._prompt_version,
        )
