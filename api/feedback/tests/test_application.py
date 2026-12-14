from api.feedback.application import FeedbackCommand, RecordFeedback

TRACE_ID = "0123456789abcdef0123456789abcdef"


class FakeScores:
    def __init__(self, result: bool):
        self.result = result
        self.calls: list[tuple[str, int]] = []

    def record(self, trace_id: str, value: int) -> bool:
        self.calls.append((trace_id, value))
        return self.result


def test_record_passes_the_command_to_the_port_and_returns_its_result():
    scores = FakeScores(True)
    assert RecordFeedback(scores).record(FeedbackCommand(TRACE_ID, 0)) is True
    assert scores.calls == [(TRACE_ID, 0)]
    assert (
        RecordFeedback(FakeScores(False)).record(FeedbackCommand(TRACE_ID, 1)) is False
    )
