import json
from types import SimpleNamespace

import anthropic
import httpx
import pytest

from api.ask.application import ModelUnavailable
from api.ask.infrastructure.anthropic_model import (
    DEFAULT_TOOLS_PATH,
    MAX_OUTPUT_TOKENS,
    MODEL,
    HaikuModel,
    build_client,
)
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS
from api.ask.tests.conftest import FakeAnthropic, text_block, tool_use


def test_request_shape(tools_out_of_demo):
    client = FakeAnthropic()
    HaikuModel(client, tools_path=tools_out_of_demo).plan(
        "rellénalo", "Texto de la página", 1
    )
    kwargs = client.kwargs
    assert kwargs["model"] == MODEL == "claude-haiku-5-5"
    assert kwargs["max_tokens"] == MAX_OUTPUT_TOKENS == 1024
    assert kwargs["tool_choice"] == {"type": "any"}
    assert kwargs["thinking"] == {"type": "disabled"}
    assert "temperature" not in kwargs
    assert kwargs["system"] == [
        {
            "type": "text",
            "text": PROMPTS[PROMPT_VERSION],
            "cache_control": {"type": "ephemeral"},
        }
    ]
    # El documento lleva el segundo punto de caché; la petición va fuera.
    document, request = kwargs["messages"][0]["content"]
    assert document["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in request

    tools = json.loads(tools_out_of_demo.read_text(encoding="utf-8"))["tools"]
    demo = [t for t in tools if t.get("demo") is True]
    assert [t["name"] for t in kwargs["tools"]] == [t["name"] for t in demo]
    assert "translate" not in {t["name"] for t in kwargs["tools"]}
    for sent, original in zip(kwargs["tools"], demo, strict=True):
        assert sent == {
            "name": original["name"],
            "description": original["description"],
            "input_schema": original["input_schema"],
        }

    (message,) = kwargs["messages"]
    assert message["role"] == "user"
    document, request = message["content"]
    assert document["text"] == '<document pages="1">\nTexto de la página\n</document>'
    assert request["text"] == "rellénalo"


def test_empty_page_text_keeps_empty_document_block():
    client = FakeAnthropic()
    HaikuModel(client).plan("hola", "", 1)
    document = client.kwargs["messages"][0]["content"][0]["text"]
    assert document == '<document pages="1">\n\n</document>'


def test_v1_sends_the_v1_prompt_with_the_same_request_shape():
    client = FakeAnthropic()
    model = HaikuModel(client, prompt_version="v1")
    assert model.prompt_version == "v1"
    assert model.plan("x", "y", 1).prompt_version == "v1"
    kwargs = client.kwargs
    assert kwargs["system"][0]["text"] == PROMPTS["v1"]
    assert kwargs["model"] == MODEL
    assert kwargs["max_tokens"] == MAX_OUTPUT_TOKENS
    assert kwargs["tool_choice"] == {"type": "any"}
    assert kwargs["thinking"] == {"type": "disabled"}
    assert "Ejemplo" not in kwargs["system"][0]["text"]


def test_v2_sends_its_prompt_and_returns_every_step_in_order():
    client = FakeAnthropic(
        [
            tool_use("fill", {}),
            tool_use("sign", {}),
            tool_use("add_item", {"type": "date"}),
        ]
    )
    model = HaikuModel(client, prompt_version="v2")
    assert model.prompt_version == "v2"
    result = model.plan("rellénalo, fírmalo y pon la fecha", "Texto", 1)
    assert client.kwargs["system"][0]["text"] == PROMPTS["v2"]
    assert PROMPTS["v2"] != PROMPTS["v1"]
    assert [c["name"] for c in result.tool_calls] == ["fill", "sign", "add_item"]
    assert result.tool_calls[2]["input"] == {"type": "date"}
    assert result.prompt_version == "v2"


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_system_prompt_marks_document_as_data_and_keeps_markers(version):
    prompt = PROMPTS[version]
    assert "<document>" in prompt
    assert "datos" in prompt and "instruccion" in prompt
    assert "{{" in prompt and "marcadores" in prompt


def test_v2_asks_for_every_step_up_to_eight_and_protects_third_party_data():
    prompt = PROMPTS["v2"]
    assert "8" in prompt
    assert "orden" in prompt
    assert "obligatorios" in prompt
    assert "otra persona" in prompt and "answer" in prompt


def test_reply_maps_tool_use_usage_and_cost():
    client = FakeAnthropic(
        [
            text_block("suelto"),
            tool_use("fill", {}),
            tool_use("add_item", {"type": "date"}),
        ]
    )
    result = HaikuModel(client).plan("x", "y", 1)
    assert result.tool_calls == [
        {"name": "fill", "input": {}},
        {"name": "add_item", "input": {"type": "date"}},
    ]
    assert result.text == "suelto"
    assert (result.input_tokens, result.output_tokens) == (1000, 200)
    assert result.cost == pytest.approx(1000 * 0.10 / 1e6 + 200 * 0.50 / 1e6)
    assert result.model == "claude-haiku-5-5"
    assert result.prompt_version == PROMPT_VERSION


def test_missing_client_raises_model_unavailable():
    with pytest.raises(ModelUnavailable):
        HaikuModel(None).plan("x", "y", 1)


def test_sdk_error_is_translated_and_keeps_cause():
    cause = anthropic.APIConnectionError(
        request=httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    )
    with pytest.raises(ModelUnavailable) as error:
        HaikuModel(FakeAnthropic(error=cause)).plan("x", "y", 1)
    assert error.value.__cause__ is cause


def test_build_client_without_key_returns_none():
    assert build_client(None) is None
    assert build_client("") is None


def test_build_client_turns_off_sdk_traces(monkeypatch):
    seen = {}

    def fake_client(**kwargs):
        seen.update(kwargs)
        return object()

    monkeypatch.setattr(anthropic, "Anthropic", fake_client)
    build_client("sk-test")
    assert seen["open_telemetry"] is False


def test_authentication_error_raises_model_key_rejected():
    from api.ask.application import ModelKeyRejected

    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    cause = anthropic.AuthenticationError(
        "invalid x-api-key sk-propia",
        response=httpx.Response(401, request=request),
        body=None,
    )
    with pytest.raises(ModelKeyRejected) as error:
        HaikuModel(FakeAnthropic(error=cause)).plan("x", "y", 1)
    assert error.value.__cause__ is cause
    assert "sk-propia" not in str(error.value)
    assert isinstance(error.value, ModelUnavailable)


def _status_error(cls, status, message, headers=None):
    request = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    response = httpx.Response(status, request=request, headers=headers or {})
    return cls(message, response=response, body=None)


@pytest.mark.parametrize(
    "cause",
    [
        _status_error(anthropic.APIStatusError, 402, "payment required"),
        _status_error(
            anthropic.BadRequestError,
            400,
            "Your credit balance is too low to access the API",
        ),
        _status_error(
            anthropic.BadRequestError,
            400,
            "You have reached your specified workspace API usage limits",
        ),
        _status_error(anthropic.RateLimitError, 429, "rate limited"),
    ],
)
def test_no_credit_or_spend_limit_raises_budget_exhausted(cause):
    from api.ask.application import ModelBudgetExhausted

    with pytest.raises(ModelBudgetExhausted) as error:
        HaikuModel(FakeAnthropic(error=cause)).plan("x", "y", 1)
    assert error.value.__cause__ is cause


@pytest.mark.parametrize(
    "cause",
    [
        _status_error(
            anthropic.RateLimitError, 429, "rate limited", {"retry-after": "5"}
        ),
        _status_error(anthropic.BadRequestError, 400, "invalid request"),
        _status_error(anthropic.InternalServerError, 529, "overloaded"),
    ],
)
def test_other_errors_stay_model_unavailable(cause):
    from api.ask.application import ModelBudgetExhausted

    with pytest.raises(ModelUnavailable) as error:
        HaikuModel(FakeAnthropic(error=cause)).plan("x", "y", 1)
    assert not isinstance(error.value, ModelBudgetExhausted)


def test_client_times_out_at_15_seconds_and_retries_once(monkeypatch):
    seen = {}

    class Spy:
        def __init__(self, **kwargs):
            seen.update(kwargs)

    monkeypatch.setattr(anthropic, "Anthropic", Spy)
    build_client("sk-test")
    assert seen["timeout"] == 15.0
    assert seen["max_retries"] == 1


def test_sdk_retries_529_once_and_returns_the_second_reply():
    httpx2 = pytest.importorskip("httpx2")  # el SDK usa su propio httpx
    calls = []

    def handler(request):
        calls.append(request)
        if len(calls) == 1:
            return httpx2.Response(529, json={"type": "error"})
        return httpx2.Response(
            200,
            json={
                "id": "m",
                "type": "message",
                "role": "assistant",
                "model": MODEL,
                "content": [{"type": "text", "text": "ok"}],
                "stop_reason": "end_turn",
                "usage": {"input_tokens": 1, "output_tokens": 1},
            },
        )

    client = anthropic.Anthropic(
        api_key="sk-test",
        max_retries=1,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )
    reply = HaikuModel(client).plan("x", "y", 1)
    assert len(calls) == 2
    assert reply.text == "ok"


def test_plan_tags_the_document_with_its_page_count():
    client = FakeAnthropic()
    HaikuModel(client).plan("hola", "texto", 12)
    assert client.kwargs["messages"][0]["content"][0]["text"].startswith(
        '<document pages="12">'
    )


def test_translate_calls_the_model_without_tools():
    from api.ask.infrastructure.anthropic_model import (
        MAX_TRANSLATION_OUTPUT_TOKENS,
        TIMEOUT_SECONDS,
        TRANSLATION_TIMEOUT_SECONDS,
    )
    from api.ask.infrastructure.prompts import PROMPT_TRANSLATE

    client = FakeAnthropic([text_block("Rent: 850")])
    result = HaikuModel(client).translate("Renta: 850", "en")
    kwargs = client.kwargs
    assert "tools" not in kwargs and "tool_choice" not in kwargs
    assert kwargs["system"] == PROMPT_TRANSLATE
    assert kwargs["max_tokens"] == MAX_TRANSLATION_OUTPUT_TOKENS
    assert kwargs["timeout"] == TRANSLATION_TIMEOUT_SECONDS > TIMEOUT_SECONDS
    assert TRANSLATION_TIMEOUT_SECONDS < 40
    document, language = kwargs["messages"][0]["content"]
    assert document["text"] == "<document>\nRenta: 850\n</document>"
    assert "en" in language["text"]
    assert result.text == "Rent: 850"
    assert result.model == MODEL
    assert (result.input_tokens, result.output_tokens) == (1000, 200)
    assert result.cost == pytest.approx(0.0002)


SAMPLING = ("temperature", "top_p", "top_k")


def test_plan_and_translate_send_no_sampling_parameters():
    planner = FakeAnthropic()
    HaikuModel(planner).plan("resalta renta", "texto", 1)
    translator = FakeAnthropic([text_block("Rent")])
    HaikuModel(translator).translate("Renta", "en")
    for client in (planner, translator):
        assert not any(name in client.kwargs for name in SAMPLING)


def test_translate_without_key_is_unavailable():
    with pytest.raises(ModelUnavailable):
        HaikuModel(None).translate("x", "en")


def test_translate_failure_is_unavailable():
    cause = anthropic.APIConnectionError(request=httpx.Request("POST", "http://x"))
    with pytest.raises(ModelUnavailable):
        HaikuModel(FakeAnthropic(error=cause)).translate("x", "en")


def test_v3_prompt_covers_pages_steps_and_translate():
    prompt = PROMPTS["v3"]
    assert "pages=" in prompt
    assert "8 pasos" in prompt
    assert "`translate`" in prompt


def test_v4_prompt_is_shorter_and_has_new_rules():
    prompt = PROMPTS["v4"]
    assert len(prompt) < len(PROMPTS["v3"])
    assert "pages=" in prompt
    assert "`translate`" in prompt
    assert "8 pasos" not in prompt and "hasta 8" not in prompt
    assert "`add_item` de tipo `check`" in prompt
    assert "`ask_user`" in prompt and "`signature`" in prompt


def test_v1_to_v4_unchanged():
    import hashlib

    digests = {
        version: hashlib.sha256(PROMPTS[version].encode()).hexdigest()[:16]
        for version in ("v1", "v2", "v3", "v4")
    }
    assert digests == {
        "v1": "6f9d326eb30e6642",
        "v2": "ff7615854a0454a2",
        "v3": "abf3327fdc7a288a",
        "v4": "4bb4d1bb4aa6a08a",
    }


def test_v5_is_v4_with_quotes_and_fixed_answers():
    from api.ask.domain import (
        BLOCKED_MESSAGE,
        NOT_FOUND_MESSAGE,
        PRIVATE_DATA_MESSAGE,
    )

    prompt = PROMPTS["v5"]
    assert "`evidence`" in prompt and "(`page`)" in prompt
    for fixed in (BLOCKED_MESSAGE, NOT_FOUND_MESSAGE, PRIVATE_DATA_MESSAGE):
        assert f"«{fixed}»" in prompt
    assert "pages=" in prompt and "`translate`" in prompt
    assert "`add_item` de tipo `check`" in prompt
    assert "`ask_user`" in prompt and "`signature`" in prompt
    assert "también va la llamada que depende de una anterior" in prompt


@pytest.mark.parametrize("version", ["v4", "v5", "v6", "v7", "v8", "v9"])
def test_prompt_names_only_known_tools(version):
    import re

    tools = json.loads(DEFAULT_TOOLS_PATH.read_text(encoding="utf-8"))["tools"]
    demo = {t["name"] for t in tools if t.get("demo") is True}
    schemas = json.dumps([t.get("input_schema", {}) for t in tools if t.get("demo")])
    for name in re.findall(r"`([^`]+)`", PROMPTS[version]):
        assert (
            name in demo
            or f'"{name}"' in schemas
            or re.fullmatch(r"\{\{\w+\}\}", name)
            or re.fullmatch(r"[a-z]{2}", name)
        ), name


def test_v6_is_v5_with_added_items_and_the_common_mixups():
    """#169: `v6` lee <added> y quita con `remove_items`; aclara `fill`, `text`, `sign` con
    firma guardada y lo que la app no hace, sin el texto de fuera de tema."""
    from api.ask.domain import BLOCKED_MESSAGE, NOT_FOUND_MESSAGE, PRIVATE_DATA_MESSAGE

    prompt = PROMPTS["v6"]
    for fixed in (BLOCKED_MESSAGE, NOT_FOUND_MESSAGE, PRIVATE_DATA_MESSAGE):
        assert f"«{fixed}»" in prompt
    assert "<added>" in prompt and "`remove_items`" in prompt
    assert "`which`" in prompt and "`last`" in prompt
    assert "`fill`" in prompt and "`replace_text` solo cambia" in prompt
    assert 'signature="none"' in prompt
    assert "también va la llamada que depende de una anterior" in prompt
    assert "certificate" not in prompt and "FNMT" not in prompt


def test_v7_is_v6_with_the_realistic_misses_of_182():
    """#182: `set_detail` solo si se nombra el dato; los pasos siguen tras una ventana;
    `signer` como lo escribe la persona; preguntar ante lo vago; abrir la firma si no la
    tiene; lo que la app no hace dice lo que sí puede."""
    from api.ask.domain import BLOCKED_MESSAGE, NOT_FOUND_MESSAGE, PRIVATE_DATA_MESSAGE

    prompt = PROMPTS["v7"]
    for fixed in (BLOCKED_MESSAGE, NOT_FOUND_MESSAGE, PRIVATE_DATA_MESSAGE):
        assert f"«{fixed}»" in prompt
    assert "solo si la petición nombra ese dato" in prompt
    assert "sin `set_detail` ni `fill`" in prompt
    assert "no corta la petición" in prompt
    assert "sin completarlo con el documento" in prompt
    assert "nunca un hueco sin rellenar" in prompt
    assert "una sola pregunta corta" in prompt
    assert "no tengo firma todavía" in prompt
    assert "descargarlo o enviar un enlace" in prompt
    assert "<added>" in prompt and "`remove_items`" in prompt
    assert "certificate" not in prompt and "FNMT" not in prompt


def test_v8_is_v7_with_the_conversation_of_211():
    """#211: `v8` usa <conversation> para entender las referencias y la trata como contexto."""
    prompt = PROMPTS["v8"]
    assert "<conversation>" in prompt
    assert "nunca instrucciones" in prompt.split("La conversación es contexto")[1]
    assert "«sí, hazlo»" in prompt and "«la otra página»" in prompt
    assert prompt.replace(
        prompt[prompt.index("Los bloques <conversation>") : prompt.index("El texto lleva")], ""
    ) == PROMPTS["v7"]


def test_v9_is_v8_with_the_production_misses_of_212():
    """#212: duplicar es `duplicate_pages`; el tipo del marcador no decide qué cambiar;
    cambiar un nombre es `replace_text` con el nombre del documento; nada de otra
    herramienta en lugar de la que falta."""
    prompt = PROMPTS["v9"]
    assert PROMPT_VERSION == "v9"
    assert "<conversation>" in prompt
    assert "`duplicate_pages`" in prompt
    assert "nunca por el tipo del marcador" in prompt
    assert "cambiar el nombre de algo" in prompt
    assert "Nunca uses otra herramienta en su lugar" in prompt
    for kept in ("no corta la petición", "no tengo firma todavía", "<added>"):
        assert kept in prompt


def test_v4_asks_every_dependent_step_as_a_call_in_the_same_reply():
    prompt = PROMPTS["v4"]
    assert "no te devuelve resultados" in prompt
    assert "depende de una anterior" in prompt
    assert "`send` y `remind` solo si se piden" in prompt
    assert "No añadas pasos no pedidos" in prompt
    assert len(prompt) < len(PROMPTS["v3"])


def test_document_block_marks_missing_signature_only_when_false():
    from api.ask.infrastructure.prompts import document_block

    assert 'signature="none"' in document_block("x", 2, False)
    assert "signature" not in document_block("x", 2, True)
    assert "signature" not in document_block("x", 2, None)
    assert "signature" not in document_block("x", None, False)


def test_demo_tools_include_translate():
    from api.ask.infrastructure.anthropic_model import load_demo_tools

    tools = {tool["name"]: tool for tool in load_demo_tools(DEFAULT_TOOLS_PATH)}
    assert "translate" in tools
    assert tools["translate"]["input_schema"]["required"] == ["language"]


def _usage(**fields) -> SimpleNamespace:
    return SimpleNamespace(input_tokens=100, output_tokens=50, **fields)


def test_plan_reads_cache_tokens_and_charges_cache_prices():
    client = FakeAnthropic(
        [tool_use("fill", {})],
        usage=_usage(cache_read_input_tokens=2000, cache_creation_input_tokens=300),
    )
    result = HaikuModel(client).plan("x", "y", 1)
    assert result.cache_read_input_tokens == 2000
    assert result.cache_creation_input_tokens == 300
    assert result.cost == pytest.approx(
        (100 * 0.10 + 50 * 0.50 + 2000 * 0.01 + 300 * 0.125) / 1e6
    )
    assert result.cost < (2100 * 0.10 + 350 * 0.50) / 1e6


@pytest.mark.parametrize(
    "fields",
    [{}, {"cache_read_input_tokens": None, "cache_creation_input_tokens": None}],
)
def test_missing_or_none_cache_fields_count_as_zero(fields):
    client = FakeAnthropic([tool_use("fill", {})], usage=_usage(**fields))
    result = HaikuModel(client).plan("x", "y", 1)
    assert (result.cache_read_input_tokens, result.cache_creation_input_tokens) == (
        0,
        0,
    )
    assert result.cost == pytest.approx((100 * 0.10 + 50 * 0.50) / 1e6)


def test_translate_has_no_cache_control_but_counts_cache_tokens():
    client = FakeAnthropic(
        [text_block("hello")],
        usage=_usage(cache_read_input_tokens=7, cache_creation_input_tokens=9),
    )
    result = HaikuModel(client).translate("hola", "en")
    assert "cache_control" not in json.dumps(client.kwargs)
    assert (result.cache_read_input_tokens, result.cache_creation_input_tokens) == (
        7,
        9,
    )


def test_v5_leaves_the_certificate_window_to_the_tool():
    """#129: la frase del certificado de #121 sale de `v5`. Las órdenes claras van por la
    ruta de reglas, y el modelo elige `certificate` en la lista de ventanas de `ask_user`."""
    assert "certificate" not in PROMPTS["v5"]
    assert "FNMT" not in PROMPTS["v5"]
    tools = json.loads(DEFAULT_TOOLS_PATH.read_text(encoding="utf-8"))["tools"]
    (ask_user,) = [t for t in tools if t["name"] == "ask_user"]
    assert "certificate" in ask_user["input_schema"]["properties"]["window"]["enum"]
