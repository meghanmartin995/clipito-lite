from api.sentry import drop_sign_token


def test_drop_sign_token_removes_the_header_in_any_case_and_keeps_the_rest():
    event = {
        "request": {
            "headers": {"X-Sign-Token": "t", "x-sign-token": "t2", "Content-Type": "a"},
            "method": "GET",
        }
    }
    cleaned = drop_sign_token(event)
    assert cleaned["request"]["headers"] == {"Content-Type": "a"}
    assert cleaned["request"]["method"] == "GET"


def test_drop_sign_token_tolerates_events_without_request_or_headers():
    assert drop_sign_token({}) == {}
    assert drop_sign_token({"request": {}}) == {"request": {}}
    assert drop_sign_token({"request": {"headers": None}}) == {"request": {"headers": None}}


def test_before_send_drops_client_id_and_sign_token():
    event = {
        "request": {
            "headers": {"X-Client-Id": "c", "x-client-id": "c2", "X-SIGN-TOKEN": "t", "Accept": "a"},
        }
    }
    assert drop_sign_token(event)["request"]["headers"] == {"Accept": "a"}
