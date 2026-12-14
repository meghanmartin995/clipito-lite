"""Adaptador de Ollama al puerto `ActionModel`: el modelo gratis por defecto, sin clave."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx

from api.ask.application import ModelReply, ModelUnavailable
from api.ask.infrastructure.anthropic_model import DEFAULT_TOOLS_PATH, load_demo_tools
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS

MODEL = "qwen2.5:1.5b"
# En CPU, la primera petición carga el modelo y tarda.
TIMEOUT_SECONDS = 60.0
# El texto de la página (12 000 caracteres), el prompt y las herramientas no caben en 4096 tokens.
CONTEXT_TOKENS = 8192


def to_ollama_tools(tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": tool["name"],
                "description": tool["description"],
                "parameters": tool["input_schema"],
            },
        }
        for tool in tools
    ]


class OllamaModel:
    def __init__(
        self,
        base_url: str | None,
        model: str = MODEL,
        tools_path: Path = DEFAULT_TOOLS_PATH,
        prompt_version: str = PROMPT_VERSION,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._base_url = (base_url or "").rstrip("/")
        self._model = model
        self._tools = to_ollama_tools(load_demo_tools(tools_path))
        self._prompt_version = prompt_version
        self._transport = transport

    @property
    def prompt_version(self) -> str:
        return self._prompt_version

    def plan(self, request: str, page_text: str) -> ModelReply:
        if not self._base_url:
            raise ModelUnavailable("Falta OLLAMA_URL")
        body = {
            "model": self._model,
            "stream": False,
            "options": {"temperature": 0, "num_ctx": CONTEXT_TOKENS},
            "tools": self._tools,
            "messages": [
                {"role": "system", "content": PROMPTS[self._prompt_version]},
                {
                    "role": "user",
                    "content": f"<document>\n{page_text}\n</document>\n\n{request}",
                },
            ],
        }
        try:
            with httpx.Client(
                timeout=TIMEOUT_SECONDS, transport=self._transport
            ) as client:
                response = client.post(f"{self._base_url}/api/chat", json=body)
                response.raise_for_status()
                data = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise ModelUnavailable("El modelo no ha respondido") from error

        message = data.get("message") or {}
        tool_calls: list[dict[str, Any]] = []
        for call in message.get("tool_calls") or []:
            function = call.get("function") or {}
            arguments = function.get("arguments") or {}
            if isinstance(arguments, str):
                try:
                    arguments = json.loads(arguments)
                except ValueError:
                    arguments = {}
            if function.get("name"):
                tool_calls.append({"name": function["name"], "input": arguments})
        return ModelReply(
            tool_calls=tool_calls,
            text=message.get("content") or "",
            input_tokens=int(data.get("prompt_eval_count") or 0),
            output_tokens=int(data.get("eval_count") or 0),
            cost=0.0,
            model=self._model,
            prompt_version=self._prompt_version,
        )
