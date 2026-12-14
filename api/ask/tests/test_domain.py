import pytest

from api.ask.domain import (
    DAILY_LIMIT_APP,
    DAILY_LIMIT_PER_CLIENT,
    DAILY_LIMIT_PER_IP,
    MAX_PAGE_CHARS,
    AskCommand,
    AskError,
    DailyLimits,
    DailyUsage,
    estimate_cost,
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
    command = AskCommand.create("hola", "a" * (MAX_PAGE_CHARS + 500), 1, "c", "ip")
    assert len(command.page_text) == MAX_PAGE_CHARS


def test_empty_page_text_is_allowed():
    assert AskCommand.create("hola", "", 1, "c", "ip").page_text == ""


def test_estimate_cost():
    assert estimate_cost(1_000_000, 0, 0.10, 0.50) == pytest.approx(0.10)
    assert estimate_cost(0, 1_000_000, 0.10, 0.50) == pytest.approx(0.50)
    assert estimate_cost(3000, 1024, 0.10, 0.50) < 0.001
