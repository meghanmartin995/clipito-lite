import json

import httpx
import pytest

from api.ask.application import ModelUnavailable
from api.ask.infrastructure.ollama_model import MODEL, OllamaModel
from api.ask.infrastructure.prompts import PROMPT_VERSION, PROMPTS


def _transport(reply: dict, seen: list):
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=reply)

    return httpx.MockTransport(handler)


def test_request_shape_and_tool_calls(tools_out_of_demo):
    seen: list[httpx.Request] = []
    reply = {
        "message": {
            "role": "assistant",
            "content": "",
            "tool_calls": [
                {"function": {"name": "rotate_pages", "arguments": {"pages": [2]}}},
                {"function": {"name": "sign", "arguments": "{}"}},
            ],
        },
        "prompt_eval_count": 120,
        "eval_count": 15,
    }
    model = OllamaModel(
        "http://ollama:11434/",
        tools_path=tools_out_of_demo,
        transport=_transport(reply, seen),
    )
    result = model.plan("gira la página 2", "Texto", 1)

    (request,) = seen
    assert str(request.url) == "http://ollama:11434/api/chat"
    body = json.loads(request.content)
    assert body["model"] == MODEL == "qwen2.5:1.5b"
    assert body["stream"] is False
    assert body["messages"][0] == {"role": "system", "content": PROMPTS[PROMPT_VERSION]}
    assert body["messages"][1]["content"].startswith(
        '<document pages="1">\nTexto\n</document>'
    )
    assert body["messages"][1]["content"].endswith("gira la página 2")
    names = {t["function"]["name"] for t in body["tools"]}
    assert "rotate_pages" in names and "translate" not in names
    assert all(t["type"] == "function" for t in body["tools"])

    assert result.tool_calls == [
        {"name": "rotate_pages", "input": {"pages": [2]}},
        {"name": "sign", "input": {}},
    ]
    assert (result.input_tokens, result.output_tokens) == (120, 15)
    assert result.cost == 0.0
    assert result.model == MODEL


def test_without_url_is_unavailable():
    with pytest.raises(ModelUnavailable):
        OllamaModel(None).plan("x", "y", 1)


def test_server_error_is_unavailable():
    transport = httpx.MockTransport(lambda request: httpx.Response(500))
    with pytest.raises(ModelUnavailable):
        OllamaModel("http://ollama", transport=transport).plan("x", "y", 1)


def test_translate_posts_a_chat_without_tools():
    from api.ask.infrastructure.ollama_model import TRANSLATION_TIMEOUT_SECONDS
    from api.ask.infrastructure.prompts import PROMPT_TRANSLATE

    seen: list[httpx.Request] = []
    reply = {
        "message": {"role": "assistant", "content": "Rent: 850"},
        "prompt_eval_count": 30,
        "eval_count": 8,
    }
    model = OllamaModel("http://ollama:11434", transport=_transport(reply, seen))
    result = model.translate("Renta: 850", "en")
    body = json.loads(seen[0].content)
    assert "tools" not in body
    assert body["messages"][0] == {"role": "system", "content": PROMPT_TRANSLATE}
    assert "Renta: 850" in body["messages"][1]["content"]
    assert (result.text, result.input_tokens, result.output_tokens) == (
        "Rent: 850",
        30,
        8,
    )
    assert result.cost == 0.0
    assert TRANSLATION_TIMEOUT_SECONDS < 40


def test_translate_without_url_is_unavailable():
    with pytest.raises(ModelUnavailable):
        OllamaModel(None).translate("x", "en")
