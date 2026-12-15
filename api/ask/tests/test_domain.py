import pytest

from api.ask.domain import (
    BLOCKED_MESSAGE,
    DAILY_LIMIT_APP,
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    MAX_DOCUMENT_CHARS,
    AskCommand,
    AskError,
    DailyLimits,
    DailyUsage,
    PageText,
    compose_document,
    estimate_cost,
    is_blocked_message,
    is_limit_reached,
)


@pytest.mark.parametrize(
    ("usage", "expected"),
    [
        (DailyUsage(0, 0, 0), False),
        (DailyUsage(DAILY_LIMIT_PER_CLIENT - 1, 0, 0), False),
        (DailyUsage(DAILY_LIMIT_PER_CLIENT, 0, 0), True),
        (DailyUsage(0, DAILY_LIMIT_PER_IP, 0), True),
        (DailyUsage(0, 0, DAILY_LIMIT_APP), True),
        (DailyUsage(0, 0, DAILY_LIMIT_APP - 1), False),
    ],
)
def test_limit_reached(usage, expected):
    assert is_limit_reached(usage, DailyLimits()) is expected


def test_default_limits_are_ten_ten_and_five_hundred():
    assert DailyLimits() == DailyLimits(client=10, ip=10, app=500)


def test_limit_reached_uses_the_given_limits():
    limits = DailyLimits(client=30, ip=40, app=50)
    assert is_limit_reached(DailyUsage(29, 39, 49), limits) is False
    assert is_limit_reached(DailyUsage(30, 0, 0), limits) is True
    assert is_limit_reached(DailyUsage(0, 40, 0), limits) is True
    assert is_limit_reached(DailyUsage(0, 0, 50), limits) is True


@pytest.mark.parametrize(
    ("request_text", "page_count"),
    [("", 1), ("   ", 1), ("x" * 1001, 1), ("hola", 0), ("hola", -3)],
)
def test_command_rejects_invalid_input(request_text, page_count):
    with pytest.raises(AskError) as error:
        AskCommand.create(request_text, "", page_count, "c", "1.1.1.1")
    assert error.value.kind == "VALIDATION"
    assert error.value.code == "INVALID_REQUEST"


def test_command_accepts_limit_values():
    assert AskCommand.create("x" * 1000, "", 1, "c", "ip").page_count == 1


def test_page_text_is_cut_to_limit():
    command = AskCommand.create("hola", "a" * (MAX_DOCUMENT_CHARS + 500), 1, "c", "ip")
    assert len(command.page_text) == MAX_DOCUMENT_CHARS


def test_empty_page_text_is_allowed():
    assert AskCommand.create("hola", "", 1, "c", "ip").page_text == ""


def test_estimate_cost():
    assert estimate_cost(1_000_000, 0, 0.10, 0.50) == pytest.approx(0.10)
    assert estimate_cost(0, 1_000_000, 0.10, 0.50) == pytest.approx(0.50)
    assert estimate_cost(3000, 1024, 0.10, 0.50) < 0.001


def pages(*numbers: int, size: int = 10) -> list[PageText]:
    return [PageText(n, f"{n}" * size) for n in numbers]


def test_compose_document_labels_pages_current_first():
    text = compose_document(
        [PageText(1, "uno"), PageText(2, "dos"), PageText(3, "tres")], 2
    )
    assert text.index("dos") < text.index("uno") < text.index("tres")
    blocks = text.split("\n\n")
    assert len(blocks) == 3
    for block, number, body in zip(
        blocks, (2, 1, 3), ("dos", "uno", "tres"), strict=True
    ):
        first, _, rest = block.partition("\n")
        assert str(number) in first
        assert rest == body
    assert "actual" in blocks[0].partition("\n")[0].lower()
    assert all("actual" not in b.partition("\n")[0].lower() for b in blocks[1:])


def test_compose_document_sorts_the_rest_by_page_number():
    text = compose_document(
        [PageText(3, "tres"), PageText(1, "uno"), PageText(2, "dos")], 3
    )
    assert text.index("tres") < text.index("uno") < text.index("dos")


def test_compose_document_without_current_page_keeps_order_and_marks_none():
    text = compose_document([PageText(2, "dos"), PageText(1, "uno")], None)
    assert text.index("uno") < text.index("dos")
    assert "actual" not in text.lower()


def test_current_page_not_in_pages_marks_none():
    """CB-03."""
    command = AskCommand.create(
        "hola", "ignorado", 3, "c", "ip", pages=pages(1, 2), current_page=3
    )
    assert "actual" not in command.page_text.lower()
    assert command.page_text.index("1111") < command.page_text.index("2222")


def test_document_is_cut_keeping_current_page():
    long_pages = [PageText(n, str(n) * 10_000) for n in (1, 2, 3)]
    text = compose_document(long_pages, 3)
    assert len(text) <= MAX_DOCUMENT_CHARS
    assert text.startswith("[")
    first_block = text.split("\n\n")[0]
    assert first_block.endswith("3" * 10_000)
    assert "1" * 10_000 in text
    assert "2" * 10_000 not in text


def test_document_cut_loses_the_end_of_the_last_pages_first():
    text = compose_document([PageText(1, "a" * 20_000), PageText(2, "b" * 20_000)], 1)
    assert len(text) == MAX_DOCUMENT_CHARS
    assert "a" * 20_000 in text and "b" * 20_000 not in text


def test_current_page_over_the_limit_is_cut_alone():
    """CB-04."""
    command = AskCommand.create(
        "hola",
        "",
        2,
        "c",
        "ip",
        pages=[PageText(1, "x" * 30_000), PageText(2, "otra")],
        current_page=1,
    )
    assert len(command.page_text) == MAX_DOCUMENT_CHARS
    assert "otra" not in command.page_text


def test_command_with_pages_ignores_page_text_and_uses_composed_document():
    command = AskCommand.create(
        "hola", "ignorado", 2, "c", "ip", pages=pages(1, 2), current_page=2
    )
    assert "ignorado" not in command.page_text
    assert "1111" in command.page_text and "2222" in command.page_text


def test_empty_pages_use_page_text():
    """CB-01."""
    command = AskCommand.create("hola", "texto", 2, "c", "ip", pages=[])
    assert command.page_text == "texto"


def test_current_page_without_pages_changes_nothing():
    """CB-02."""
    command = AskCommand.create("hola", "texto", 2, "c", "ip", current_page=2)
    assert command.page_text == "texto"
    with pytest.raises(AskError):
        AskCommand.create("hola", "texto", 2, "c", "ip", current_page=3)


@pytest.mark.parametrize(
    ("pages_in", "current_page", "page_count"),
    [
        (pages(1, 4), None, 3),
        (pages(1, 1), None, 3),
        (pages(1, 2, 3, 4), None, 3),
        (pages(0), None, 3),
        (pages(1, 2), 4, 3),
        (pages(1), 0, 3),
    ],
)
def test_command_rejects_invalid_pages(pages_in, current_page, page_count):
    with pytest.raises(AskError) as error:
        AskCommand.create(
            "hola", "", page_count, "c", "ip", pages=pages_in, current_page=current_page
        )
    assert error.value.code == "INVALID_REQUEST"
    assert error.value.message


@pytest.mark.parametrize(
    "text",
    [
        BLOCKED_MESSAGE,
        BLOCKED_MESSAGE.upper(),
        f"  {BLOCKED_MESSAGE}  ",
        f"{BLOCKED_MESSAGE}.",
        f"{BLOCKED_MESSAGE}!",
        f"{BLOCKED_MESSAGE}...  ",
    ],
)
def test_is_blocked_message(text):
    assert is_blocked_message(text) is True


@pytest.mark.parametrize(
    "text",
    ["", "Pagas 850 EUR", f"Hola. {BLOCKED_MESSAGE}", f"{BLOCKED_MESSAGE} hoy"],
)
def test_is_not_blocked_message(text):
    assert is_blocked_message(text) is False


def test_question_limit_default_and_check():
    from api.ask.domain import DAILY_QUESTION_LIMIT, is_question_limit_reached

    assert DAILY_QUESTION_LIMIT == 20
    limits = DailyLimits()
    assert limits.questions == 20
    assert is_question_limit_reached(DailyUsage(10, 10, 20, 19, 19), limits) is False
    assert is_question_limit_reached(DailyUsage(10, 0, 20, 20, 0), limits) is True
    assert is_question_limit_reached(DailyUsage(0, 10, 20, 0, 20), limits) is True
    assert is_question_limit_reached(DailyUsage(0, 0, DAILY_LIMIT_APP), limits) is True


def test_is_answer_only():
    from api.ask.domain import is_answer_only

    assert is_answer_only([{"name": "answer", "input": {}}]) is True
    assert is_answer_only([]) is False
    assert is_answer_only([{"name": "answer"}, {"name": "fill"}]) is False


def test_actions_limit_reached_error():
    from api.ask.domain import actions_limit_reached

    error = actions_limit_reached()
    assert (error.code, error.kind) == ("ACTIONS_LIMIT_REACHED", "RATE_LIMITED")
    assert "acciones" in error.message and "preguntas" in error.message


def test_command_carries_translate_on_server():
    assert AskCommand.create("a", "b", 1, "c", "d").translate_on_server is False
    command = AskCommand.create("a", "b", 1, "c", "d", translate_on_server=True)
    assert command.translate_on_server is True
    assert command.with_texts("x", "y").translate_on_server is True
