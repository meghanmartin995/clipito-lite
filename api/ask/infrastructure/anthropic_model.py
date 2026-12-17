"""Adaptador de Claude al puerto `ActionModel`: Sonnet 5.5 o Haiku 5.5, con o sin streaming.

Los ids de cada modelo salen de `ANTHROPIC_MODEL_SONNET` y `ANTHROPIC_MODEL_HAIKU`
(`api/ask/wiring.py`); solo valen los de `PRICES_PER_MTOK`.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Sequence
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
    AUTO_TOOL_NOTE,
    PROMPT_TRANSLATE,
    PROMPT_VERSION,
    PROMPTS,
    added_block,
    conversation_blocks,
    document_block,
    document_parts,
    language_note,
)

HAIKU = "claude-haiku-5-5"
SONNET = "claude-sonnet-5-5"
# Modelo por defecto del adaptador: el más barato, el de la traducción y el de reserva.
MODEL = HAIKU
# Dólares por millón de tokens (entrada, salida, lectura de caché, escritura de caché con
# TTL de 5 minutos), precios de la API de Anthropic. El coste de cada petición, y con él el
# contador del presupuesto del mes, sale de esta tabla con el modelo que respondió.
# Haiku 5.5: 0,10/0,50 hasta 100.000 tokens de entrada (la caja manda menos de 12.000
# caracteres de documento). Sonnet 5.5: 2/10, lectura de caché a 0,10 y escritura a 2,50.
PRICES_PER_MTOK: dict[str, tuple[float, float, float, float]] = {
    HAIKU: (0.10, 0.50, 0.01, 0.125),
    SONNET: (2.00, 10.00, 0.10, 2.50),
}
PRICE_INPUT_PER_MTOK, PRICE_OUTPUT_PER_MTOK = PRICES_PER_MTOK[MODEL][:2]
# Cómo se pide a cada modelo que no piense y llame a herramientas. Haiku 5.5 acepta el uso
# forzado (`any`) con el pensamiento desactivado. Sonnet 5.5 rechaza los dos con un 400: el
# pensamiento se apaga con `between_tools` y las herramientas van en `auto`, así que puede
# responder solo con texto (la aplicación lo trata como `answer`) y lleva `AUTO_TOOL_NOTE`.
REQUEST_SETTINGS: dict[str, dict[str, Any]] = {
    HAIKU: {"tool_choice": {"type": "any"}, "thinking": {"type": "disabled"}},
    SONNET: {"tool_choice": {"type": "auto"}, "thinking": {"type": "between_tools"}},
}
# Mínimo de tokens que la caché guarda, contado desde el principio del prompt hasta el
# punto de caché (herramientas, sistema y mensajes). Un modelo sin valor usa 4096, el más alto.
MIN_CACHE_TOKENS: dict[str, int] = {HAIKU: 512, SONNET: 512}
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


def _forced(settings: dict[str, Any]) -> bool:
    return settings.get("tool_choice", {}).get("type") in ("any", "tool")


def without_truncated_call(content: list[Any], stop_reason: str | None) -> list[Any]:
    """Los bloques de la respuesta sin la última llamada si `max_tokens` la cortó a medias."""
    if stop_reason == "max_tokens" and content and content[-1].type == "tool_use":
        return content[:-1]
    return content


def _count(usage: Any, name: str) -> int:
    value = getattr(usage, name, None)
    return value if isinstance(value, int) else 0


OnEvent = Callable[[dict[str, Any]], None]


class ClaudeModel:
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
        # En streaming, la entrada de cada herramienta llega mientras se escribe: el texto
        # de `answer` se ve a medida que sale. Lo valida el guardrail de salida al final.
        self._stream_tools = [
            {**tool, "eager_input_streaming": True} for tool in self._tools
        ]
        self._tools_chars = len(json.dumps(self._tools, ensure_ascii=False))
        self._prompt_version = prompt_version

    @property
    def model(self) -> str:
        return self._model

    @property
    def _settings(self) -> dict[str, Any]:
        return REQUEST_SETTINGS.get(self._model, REQUEST_SETTINGS[HAIKU])

    @property
    def client(self) -> Any | None:
        return self._client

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
        on_event: OnEvent | None = None,
        language: str = "",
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
        note = language_note(language)
        if note:
            # Tras la petición y fuera de toda caché: cambiar de idioma no la invalida.
            content.append({"type": "text", "text": note})
        request_args = {
            "max_tokens": MAX_OUTPUT_TOKENS,
            "system": [
                {
                    "type": "text",
                    "text": self._system_prompt(),
                    "cache_control": {"type": "ephemeral"},
                }
            ],
            **self._settings,
            "messages": [{"role": "user", "content": content}],
        }
        if on_event is None:
            response = self._create(tools=self._tools, **request_args)
        else:
            response = self._stream(on_event, tools=self._stream_tools, **request_args)
        stop_reason = getattr(response, "stop_reason", None)
        tool_calls: list[dict[str, Any]] = []
        texts: list[str] = []
        # Un rechazo del modelo no deja llamadas ni texto: la web dice que no está disponible.
        blocks = [] if stop_reason == "refusal" else response.content
        for block in without_truncated_call(list(blocks), stop_reason):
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
            thinking=self._settings["thinking"],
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

    def _system_prompt(self) -> str:
        """El prompt de la versión; sin uso forzado de herramientas, con la nota que pide
        responder siempre con una herramienta."""
        prompt = PROMPTS[self._prompt_version]
        return prompt if _forced(self._settings) else f"{prompt}\n\n{AUTO_TOOL_NOTE}"

    def _caches_document(self, head: str) -> bool:
        """Dice si herramientas, prompt y `head` llegan, estimados por lo bajo, al mínimo de la caché."""
        chars = self._tools_chars + len(self._system_prompt()) + len(head)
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
        except anthropic.APIError as error:
            raise _model_error(error) from error

    def _stream(self, on_event: OnEvent, **kwargs: Any) -> Any:
        """Pide la respuesta en streaming y avisa de cada paso y del borrador de `answer`
        (o del texto suelto) en cuanto llegan. Devuelve el mensaje entero."""
        if self._client is None:
            raise ModelUnavailable("Falta la clave del modelo")
        try:
            with self._client.messages.stream(model=self._model, **kwargs) as stream:
                current = ""
                shown = ""
                for event in stream:
                    if event.type == "content_block_start":
                        block = event.content_block
                        current = block.name if block.type == "tool_use" else block.type
                        if block.type == "tool_use" and block.name != "answer":
                            on_event({"type": "step", "name": block.name})
                    elif event.type == "input_json" and current == "answer":
                        draft = (
                            event.snapshot if isinstance(event.snapshot, dict) else {}
                        )
                        text = draft.get("text")
                        # Solo cuando el texto crece: `evidence` llega después y no lo cambia.
                        if isinstance(text, str) and text and text != shown:
                            shown = text
                            on_event({"type": "text", "text": text})
                    elif event.type == "text" and event.snapshot != shown:
                        shown = event.snapshot
                        on_event({"type": "text", "text": shown})
                return stream.get_final_message()
        except anthropic.APIError as error:
            raise _model_error(error) from error
        except ValueError as error:
            # JSON de una herramienta que el SDK no puede leer: la petición falla como
            # cualquier otro error del modelo y no se ejecuta nada.
            raise ModelUnavailable("El modelo no ha respondido") from error


# Nombre anterior, de cuando la caja solo usaba Haiku.
HaikuModel = ClaudeModel


def _model_error(error: anthropic.APIError) -> ModelUnavailable:
    """El error del puerto que corresponde a un error del SDK."""
    if isinstance(error, anthropic.AuthenticationError):
        return ModelKeyRejected("El modelo ha rechazado la clave")
    if _is_rate_limit_without_retry_after(error):
        return ModelRateLimited("El modelo pide esperar sin decir cuánto")
    if _is_budget_error(error):
        return ModelBudgetExhausted("El modelo no tiene crédito")
    return ModelUnavailable("El modelo no ha respondido")
