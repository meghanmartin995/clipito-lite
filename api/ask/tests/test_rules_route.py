"""Ruta de reglas: órdenes comunes sin modelo y duda al modelo."""

from __future__ import annotations

import pytest

from api.ask.application import ModelBudgetExhausted, ModelUnavailable
from api.ask.domain import (
    RULES_MAX_STEPS,
    AskError,
    DailyUsage,
    month_of,
    plan_by_rules,
)
from api.ask.infrastructure.memory_spend import MemorySpend
from api.ask.tests.conftest import (
    FakeClock,
    FakeGuards,
    FakeModel,
    FakeTracer,
    FixedUsage,
    command,
    reply,
)

FILL = {"name": "fill", "input": {}}
SIGN = {"name": "sign", "input": {}}
ASK_SIGNATURE = {"name": "ask_user", "input": {"window": "signature"}}
DATE = {"name": "add_item", "input": {"type": "date"}}
CHECK = {"name": "add_item", "input": {"type": "check"}}
DOWNLOAD = {"name": "download", "input": {"format": "pdf"}}


def _delete(page: int) -> dict:
    return {"name": "delete_pages", "input": {"pages": [page]}}


def _rotate(page: int, degrees: int) -> dict:
    return {"name": "rotate_pages", "input": {"pages": [page], "degrees": degrees}}


@pytest.mark.parametrize(
    ("request_text", "plan"),
    [
        ("Rellénalo", [FILL]),
        ("rellena el formulario con mis datos", [FILL]),
        ("Rellena la solicitud", [FILL]),
        ("fill it in", [FILL]),
        ("Fill out the form with my details", [FILL]),
        ("Firma el documento", [SIGN]),
        ("sign it", [SIGN]),
        ("Sign the contract, please", [SIGN]),
        ("Pon la fecha", [DATE]),
        ("add the date", [DATE]),
        ("Marca la casilla", [CHECK]),
        ("tick the box", [CHECK]),
        ("Descárgalo en PDF", [DOWNLOAD]),
        ("download it as PDF", [DOWNLOAD]),
        ("Elimina la página 2", [_delete(2)]),
        ("delete page 1", [_delete(1)]),
        ("Gira la página 2", [_rotate(2, 90)]),
        ("gira la página 1 180 grados", [_rotate(1, 180)]),
        ("rotate page 3 by 270 degrees", [_rotate(3, 270)]),
        ("Rellena, firma y pon la fecha", [FILL, SIGN, DATE]),
        ("fill it in and sign it, then download it", [FILL, SIGN, DOWNLOAD]),
        ("Rellénalo y descárgalo!", [FILL, DOWNLOAD]),
    ],
)
def test_common_orders_are_resolved_without_the_model(request_text, plan):
    assert plan_by_rules(request_text, 3, True) == plan


def test_add_item_carries_page_one_in_a_one_page_document():
    assert plan_by_rules("Pon la fecha", 1) == [
        {"name": "add_item", "input": {"type": "date", "page": 1}}
    ]
    assert plan_by_rules("Marca la casilla", 1) == [
        {"name": "add_item", "input": {"type": "check", "page": 1}}
    ]


def test_marking_a_yes_is_a_check_not_a_highlight():
    assert plan_by_rules("Marca que sí quiero", 2) == [CHECK]


@pytest.mark.parametrize("has_signature", [True, None])
def test_sign_is_sign_with_a_saved_signature_or_without_the_field(has_signature):
    assert plan_by_rules("Fírmalo", 2, has_signature) == [SIGN]


def test_sign_without_a_saved_signature_asks_for_the_signature_window():
    assert plan_by_rules("Fírmalo", 2, False) == [ASK_SIGNATURE]
    assert plan_by_rules("rellena y firma", 2, False) == [FILL, ASK_SIGNATURE]


@pytest.mark.parametrize(
    "request_text",
    [
        "No lo firmes",
        "Rellénalo pero no lo firmes",
        "Fírmalo si está relleno",
        "firma cuando termines",
        "Fírmalo sin descargarlo",
        "sign it unless it is empty",
        "don't sign it",
        "Do not fill it in",
        "fill it in but never sign",
        "Fírmalo solo si es el contrato",
        "¿Puedes firmarlo?",
        "Can you sign it?",
        "Firma ¿ahora?",
    ],
)
def test_negation_condition_or_question_goes_to_the_model(request_text):
    assert plan_by_rules(request_text, 3, True) is None


def test_personal_data_marker_goes_to_the_model():
    assert plan_by_rules("Mi teléfono es {{phone_1}} y rellénalo", 2) is None


@pytest.mark.parametrize(
    "request_text",
    ["Borra la página 0", "Borra la página 4", "rotate page 9", "gira la página 7"],
)
def test_page_outside_the_document_goes_to_the_model(request_text):
    assert plan_by_rules(request_text, 3) is None


@pytest.mark.parametrize(
    "request_text",
    [
        "Gira la página 2 45 grados",
        "Gira la página 2 a la izquierda",
        "rotate page 2 by 45 degrees",
        "Borra las páginas 1 y 2",
        "Descarga cada página como imagen",
        "Descárgalo en Word",
        "Rellena el nombre",
        "Firma y envíalo",
        "Rellénalo y ponle un sello",
        "Resalta la palabra renta",
        "Hola",
        "",
        ",,",
    ],
)
def test_a_step_without_an_order_goes_to_the_model(request_text):
    assert plan_by_rules(request_text, 3, True) is None


def test_more_than_the_step_limit_goes_to_the_model():
    pages = ", ".join(f"borra la página {n}" for n in range(1, RULES_MAX_STEPS + 2))
    assert plan_by_rules(pages, 20) is None
    steps = ["rellena", "firma", "pon la fecha", "marca la casilla", "descárgalo"]
    assert plan_by_rules(", ".join(steps), 3) is not None


def test_repeated_orders_go_to_the_model():
    assert plan_by_rules("Firma y firma", 2) is None


def test_the_plan_is_a_fresh_list_every_time():
    first = plan_by_rules("Rellena", 2)
    first[0]["input"]["x"] = 1
    assert plan_by_rules("Rellena", 2) == [FILL]


def test_use_case_answers_a_common_order_without_calling_the_model(harness):
    model = FakeModel(error=True)
    h = harness(model=model, tracer=FakeTracer())
    answer = h.use_case.answer(command("Rellénalo, fírmalo y pon la fecha"))
    assert answer.blocked is False
    assert answer.model is None
    assert [c["name"] for c in answer.tool_calls] == ["fill", "sign", "add_item"]
    assert model.calls == []
    trace = h.tracer.traces[0]
    assert trace.route == "rules"
    assert trace.model == ""
    assert trace.prompt_version == model.prompt_version
    assert (trace.input_tokens, trace.output_tokens, trace.cost) == (0, 0, 0.0)
    assert h.metrics.usage == []


def test_use_case_sends_a_doubt_to_the_model(harness):
    h = harness(model=FakeModel(reply(("answer", {"text": "Hola"}))))
    h.use_case.answer(command("No lo firmes"))
    assert h.model.calls != []
    assert h.tracer.traces[0].route == "llm"


def test_use_case_passes_has_signature_to_the_rules(harness):
    h = harness(model=FakeModel(error=True))
    answer = h.use_case.answer(command("Fírmalo", has_signature=False))
    assert answer.tool_calls == [ASK_SIGNATURE]


def test_rules_plan_does_not_count(harness):
    h = harness()
    h.use_case.answer(command("Rellénalo"))
    usage = h.usage.find(h.clock.today(), "client-1", "10.0.0.1")
    assert usage == DailyUsage(0, 0, 0)


@pytest.mark.parametrize(
    "spent",
    [
        DailyUsage(10, 10, 10, 20, 20),  # acciones y preguntas del día gastadas
        DailyUsage(10, 0, 10),  # solo las acciones
        DailyUsage(0, 0, 500),  # el límite de la app
    ],
)
def test_rules_order_works_with_the_day_spent(harness, spent):
    usage = FixedUsage(spent)
    h = harness(usage=usage, model=FakeModel(error=True))
    answer = h.use_case.answer(command("Fírmalo"))
    assert answer.tool_calls == [SIGN]
    assert answer.route == "rules"
    assert h.model.calls == []
    assert usage.recorded == [] and usage.questions == []
    trace = h.tracer.traces[0]
    assert (trace.outcome, trace.route) == ("ok", "rules")
    assert h.metrics.outcomes == ["ok"]


def test_a_model_request_with_the_day_spent_is_still_limited(harness):
    usage = FixedUsage(DailyUsage(10, 10, 10, 20, 20))
    h = harness(usage=usage)
    assert h.use_case.answer(command("Fírmalo")).route == "rules"
    with pytest.raises(AskError) as error:
        h.use_case.answer(command("resalta renta"))
    assert error.value.code == "LIMIT_REACHED"
    assert h.model.calls == []
    assert usage.recorded == [] and usage.questions == []


class _MasksTheOrder(FakeGuards):
    """Presidio ve un dato personal en la orden: el texto enmascarado ya no es de reglas."""

    def mask(self, text: str) -> tuple[str, dict[str, str]]:
        self.masked_inputs.append(text)
        return text.replace("Fírmalo", "{{person_1}}"), {"{{person_1}}": "Fírmalo"}


def test_an_order_that_only_looks_like_rules_before_masking_is_limited(harness):
    usage = FixedUsage(DailyUsage(10, 10, 10, 20, 20))
    h = harness(usage=usage, guards=_MasksTheOrder())
    with pytest.raises(AskError) as error:
        h.use_case.answer(command("Fírmalo"))
    assert error.value.code == "LIMIT_REACHED"
    assert h.model.calls == []
    assert usage.recorded == [] and usage.questions == []
    assert [(t.outcome, t.route) for t in h.tracer.traces] == [("limited", "")]


def _spent_budget():
    spend = MemorySpend()
    spend.record(month_of(FakeClock().today()), 10.0)
    return spend


def test_rules_order_works_with_the_budget_spent(harness):
    usage = FixedUsage(DailyUsage(0, 0, 0))
    h = harness(spend=_spent_budget(), budget=10.0, usage=usage)
    answer = h.use_case.answer(command("rellénalo y pon la fecha"))
    assert answer.tool_calls == [FILL, DATE]
    with pytest.raises(AskError) as error:
        h.use_case.answer(command("¿cuánto es la renta?"))
    assert error.value.code == "BUDGET_EXHAUSTED"
    assert h.model.calls == []
    assert usage.recorded == [] and usage.questions == []
    assert [(t.outcome, t.route) for t in h.tracer.traces] == [
        ("ok", "rules"),
        ("budget", ""),
    ]


def test_rules_order_works_while_anthropic_pauses_the_box(harness):
    model = FakeModel(error=ModelBudgetExhausted("sin crédito"))
    h = harness(spend=MemorySpend(), budget=10.0, model=model)
    with pytest.raises(AskError):
        h.use_case.answer(command("resalta renta"))
    assert h.use_case.is_paused() is True
    assert h.use_case.answer(command("Fírmalo")).tool_calls == [SIGN]
    assert len(model.calls) == 1
    usage = h.usage.find(h.clock.today(), "client-1", "10.0.0.1")
    assert usage == DailyUsage(1, 1, 1)


def test_rules_plan_is_made_once(harness, monkeypatch):
    from api.ask import application

    calls = []
    original = application.plan_by_rules

    def counted(*args, **kwargs):
        calls.append(args[0])
        return original(*args, **kwargs)

    monkeypatch.setattr(application, "plan_by_rules", counted)
    harness().use_case.answer(command("Fírmalo"))
    assert calls == ["Fírmalo"]


def test_filters_run_before_the_rules_route(harness):
    from api.ask.tests.conftest import FakeGuards

    guards = FakeGuards(verdict={"allowed": False, "reason": "off", "source": "rules"})
    h = harness(guards=guards, model=FakeModel(error=True))
    answer = h.use_case.answer(command("Rellénalo"))
    assert answer.blocked is True
    assert h.tracer.traces[0].route == ""


def test_rules_plan_goes_through_the_output_validation(harness):
    from api.ask.tests.conftest import FakeGuards

    dropped = [{"index": 0, "reason": "page_out_of_range", "name": "fill"}]
    h = harness(guards=FakeGuards(dropped=dropped), model=FakeModel(error=True))
    answer = h.use_case.answer(command("Rellénalo"))
    assert answer.tool_calls == []
    trace = h.tracer.traces[0]
    assert trace.route == "rules"
    assert trace.events == [{"guard": "output", **dropped[0]}]


def test_a_failing_model_is_not_reached_by_a_rules_request(harness):
    h = harness(model=FakeModel(error=ModelUnavailable("fallo")))
    assert h.use_case.answer(command("Fírmalo")).tool_calls == [SIGN]


def test_every_answer_after_planning_carries_its_route(harness):
    rules = harness(model=FakeModel(error=True)).use_case.answer(command("Rellénalo"))
    assert rules.route == "rules"
    llm = harness(model=FakeModel(reply(("answer", {"text": "Hola"})))).use_case.answer(
        command("No lo firmes")
    )
    assert llm.route == "llm"


def test_a_blocked_output_answer_carries_the_route_and_the_topic_filter_does_not(
    harness,
):
    from api.ask.tests.conftest import FakeGuards

    off_topic = FakeGuards()
    off_topic.answer_verdict = "off_topic"
    h = harness(guards=off_topic, model=FakeModel(reply(("answer", {"text": "París"}))))
    answer = h.use_case.answer(command("cuéntame algo"))
    assert (answer.blocked, answer.route) == (True, "llm")
    stopped = FakeGuards(verdict={"allowed": False, "reason": "off", "source": "rules"})
    assert harness(guards=stopped).use_case.answer(command("hola")).route is None


ASK_CERTIFICATE = {"name": "ask_user", "input": {"window": "certificate"}}


@pytest.mark.parametrize(
    "request_text",
    [
        "Fírmalo con mi certificado",
        "firma digital",
        "Fírmalo con el FNMT",
        "firma el contrato con mi certificado de la FNMT",
        "Firma la solicitud usando el certificado digital",
        "firma el documento digitalmente",
        "FIRMA CON CERTIFICADO",
        "Sign it with my digital certificate",
        "sign the form using the certificate",
        "digitally sign the contract",
        "Sign it with my FNMT certificate, please",
    ],
)
@pytest.mark.parametrize("has_signature", [True, False, None])
def test_certificate_orders_open_the_certificate_window(request_text, has_signature):
    """#121: la orden clara de firmar con certificado no es la firma guardada."""
    assert plan_by_rules(request_text, 3, has_signature) == [ASK_CERTIFICATE]


@pytest.mark.parametrize(
    ("request_text", "plan"),
    [
        ("Rellénalo y fírmalo con mi certificado", [FILL, ASK_CERTIFICATE]),
        ("fill it in, then sign it digitally", [FILL, ASK_CERTIFICATE]),
        ("Pon la fecha y firma con el certificado", [DATE, ASK_CERTIFICATE]),
    ],
)
def test_certificate_order_with_other_steps(request_text, plan):
    assert plan_by_rules(request_text, 3, True) == plan


@pytest.mark.parametrize(
    ("request_text", "plan"),
    [("Fírmalo", [SIGN]), ("sign it", [SIGN])],
)
def test_plain_sign_stays_sign(request_text, plan):
    assert plan_by_rules(request_text, 3, True) == plan


@pytest.mark.parametrize(
    "request_text",
    [
        "fírmalo sin certificado",
        "¿puedo firmar con mi certificado?",
        "firma con el certificado si no hay firma",
        "firma con mi certificado de Andorra",
    ],
)
def test_doubtful_certificate_requests_go_to_the_model(request_text):
    assert plan_by_rules(request_text, 3, True) is None
