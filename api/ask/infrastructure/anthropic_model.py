"""Adaptador de Claude al puerto `ActionModel`; el modelo sale de `ANTHROPIC_MODEL`."""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import anthropic

from api.ask.application import (
    ModelBudgetExhausted,
    ModelKeyRejected,
    ModelRateLimited,
    ModelReply,
    ModelUnavailable,
    TranslationReply,
)
from api.ask.domain import estimate_cost
from api.ask.infrastructure.prompts import (
    PROMPT_TRANSLATE,
    PROMPT_VERSION,
    PROMPTS,
    added_block,
    conversation_blocks,
    document_block,
    document_parts,
)

MODEL = "claude-haiku-5-5"
# Dólares por millón de tokens (entrada, salida, lectura de caché, escritura de caché).
# La lectura cuesta 0,1× la entrada y la escritura con TTL de 5 minutos, 1,25×. Haiku 5.5 es el Claude más barato y el de la demo.
# Solo entran modelos que aceptan esta petición: Sonnet 5.5 y Opus 5.5 rechazan
# `tool_choice: any` y `thinking: disabled`.
PRICES_PER_MTOK: dict[str, tuple[float, float, float, float]] = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
}
PRICE_INPUT_PER_MTOK, PRICE_OUTPUT_PER_MTOK = PRICES_PER_MTOK[MODEL][:2]
# Mínimo de tokens que la caché guarda, contado desde el principio del prompt hasta el
# punto de caché (herramientas, sistema y mensajes). Un modelo sin valor usa 4096, el más alto.
MIN_CACHE_TOKENS: dict[str, int] = {"claude-haiku-5-5": 512}
DEFAULT_MIN_CACHE_TOKENS = 4096
# Caracteres por token por lo alto, para estimar los tokens por lo bajo: el texto en
# español de los documentos y el prompt mide de 2 a 2,5 caracteres por token en Haiku 5.5.
CHARS_PER_TOKEN_MAX = 4
MAX_OUTPUT_TOKENS = 1024
TIMEOUT_SECONDS = 15.0
# Traducir tarda más que planear, pero la web espera como mucho 40 s.
TRANSLATION_TIMEOUT_SECONDS = 30.0
MAX_TRANSLATION_OUTPUT_TOKENS = 4096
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
    return False


def _is_rate_limit_without_retry_after(error: anthropic.APIError) -> bool:
    """429 sin `retry-after`: límite de gasto del workspace o de velocidad; la caja se pausa un rato."""
    return (
        isinstance(error, anthropic.RateLimitError)
        and "retry-after" not in error.response.headers
    )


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


def _count(usage: Any, name: str) -> int:
    value = getattr(usage, name, None)
    return value if isinstance(value, int) else 0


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
        self._tools_chars = len(json.dumps(self._tools, ensure_ascii=False))
        self._prompt_version = prompt_version

    @property
    def prompt_version(self) -> str:
        return self._prompt_version

    def plan(
        self,
        request: str,
        page_text: str,
        page_count: int,
        has_signature: bool | None = None,
        extra_text: str = "",
        items: Sequence[Any] | None = None,
        history: Sequence[Any] = (),
        history_summary: str = "",
    ) -> ModelReply:
        head, tail = document_parts(page_text, extra_text, page_count, has_signature)
        document: dict[str, Any] = {"type": "text", "text": head}
        if self._caches_document(head):
            # Segundo punto de caché: herramientas, prompt y la parte del documento que
            # se repite. Las páginas elegidas para esta petición y la petición van detrás.
            document["cache_control"] = {"type": "ephemeral"}
        content = [document]
        if tail:
            content.append({"type": "text", "text": tail})
        # La conversación (#211) va tras el documento, un bloque por turno: la de la petición
        # anterior es el principio de esta. El último turno lleva el tercer punto de caché, así
        # que la siguiente petición lee de caché el documento y toda la conversación de antes.
        conversation = [
            {"type": "text", "text": text}
            for text in conversation_blocks(history, history_summary)
        ]
        if conversation and self._caches_prefix(head + tail, conversation):
            conversation[-1]["cache_control"] = {"type": "ephemeral"}
        content.extend(conversation)
        added = added_block(items)
        if added:
            # Fuera de la caché del documento: cambia con cada elemento que se añade o quita.
            content.append({"type": "text", "text": added})
        content.append({"type": "text", "text": request})
        response = self._create(
            max_tokens=MAX_OUTPUT_TOKENS,
            system=[
                {
                    "type": "text",
                    "text": PROMPTS[self._prompt_version],
                    "cache_control": {"type": "ephemeral"},
                }
            ],
            tools=self._tools,
            tool_choice={"type": "any"},
            thinking={"type": "disabled"},
            messages=[{"role": "user", "content": content}],
        )
        tool_calls: list[dict[str, Any]] = []
        texts: list[str] = []
        for block in response.content:
            if block.type == "tool_use":
                tool_calls.append({"name": block.name, "input": block.input})
            elif block.type == "text":
                texts.append(block.text)
        usage = self._usage(response)
        return ModelReply(
            tool_calls=tool_calls,
            text="\n".join(texts),
            **usage,
            model=self._model,
            prompt_version=self._prompt_version,
        )

    def translate(self, text: str, language: str) -> TranslationReply:
        response = self._create(
            max_tokens=MAX_TRANSLATION_OUTPUT_TOKENS,
            system=PROMPT_TRANSLATE,
            thinking={"type": "disabled"},
            timeout=TRANSLATION_TIMEOUT_SECONDS,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": document_block(text)},
                        {"type": "text", "text": f"Idioma: {language}"},
                    ],
                }
            ],
        )
        translated = "\n".join(
            block.text for block in response.content if block.type == "text"
        )
        return TranslationReply(
            text=translated,
            **self._usage(response),
            model=self._model,
        )

    def _caches_document(self, head: str) -> bool:
        """Dice si herramientas, prompt y `head` llegan, estimados por lo bajo, al mínimo de la caché."""
        chars = self._tools_chars + len(PROMPTS[self._prompt_version]) + len(head)
        minimum = MIN_CACHE_TOKENS.get(self._model, DEFAULT_MIN_CACHE_TOKENS)
        return chars / CHARS_PER_TOKEN_MAX >= minimum

    def _caches_prefix(self, document: str, conversation: list[dict[str, Any]]) -> bool:
        """Dice si todo lo de antes del último turno, estimado por lo bajo, llega al mínimo."""
        return self._caches_document(
            document + "".join(block["text"] for block in conversation)
        )

    def _usage(self, response: Any) -> dict[str, Any]:
        """Tokens y coste de la respuesta; un campo ausente o `None` cuenta como 0."""
        usage = response.usage
        input_tokens = _count(usage, "input_tokens")
        output_tokens = _count(usage, "output_tokens")
        cache_read = _count(usage, "cache_read_input_tokens")
        cache_write = _count(usage, "cache_creation_input_tokens")
        price_in, price_out, price_read, price_write = PRICES_PER_MTOK[self._model]
        return {
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
            "cache_read_input_tokens": cache_read,
            "cache_creation_input_tokens": cache_write,
            "cost": estimate_cost(
                input_tokens,
                output_tokens,
                price_in,
                price_out,
                cache_read_tokens=cache_read,
                cache_write_tokens=cache_write,
                price_cache_read=price_read,
                price_cache_write=price_write,
            ),
        }

    def _create(self, **kwargs: Any) -> Any:
        if self._client is None:
            raise ModelUnavailable("Falta la clave del modelo")
        try:
            return self._client.messages.create(model=self._model, **kwargs)
        except anthropic.AuthenticationError as error:
            raise ModelKeyRejected("El modelo ha rechazado la clave") from error
        except anthropic.APIError as error:
            if _is_rate_limit_without_retry_after(error):
                raise ModelRateLimited("El modelo pide esperar sin decir cuánto") from error
            if _is_budget_error(error):
                raise ModelBudgetExhausted("El modelo no tiene crédito") from error
            raise ModelUnavailable("El modelo no ha respondido") from error
