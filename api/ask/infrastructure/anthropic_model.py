"""Adaptador de Claude Haiku al puerto `ActionModel`."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import anthropic

from api.ask.application import ModelReply, ModelUnavailable
from api.ask.domain import estimate_cost
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS

MODEL = "claude-haiku-5-5"
PRICE_INPUT_PER_MTOK = 0.10
PRICE_OUTPUT_PER_MTOK = 0.50
MAX_OUTPUT_TOKENS = 1024
TIMEOUT_SECONDS = 15.0
MAX_RETRIES = 1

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
    ) -> None:
        self._client = client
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
                model=MODEL,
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
        except anthropic.APIError as error:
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
        return ModelReply(
            tool_calls=tool_calls,
            text="\n".join(texts),
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost=estimate_cost(
                input_tokens,
                output_tokens,
                PRICE_INPUT_PER_MTOK,
                PRICE_OUTPUT_PER_MTOK,
            ),
            model=MODEL,
            prompt_version=self._prompt_version,
        )
