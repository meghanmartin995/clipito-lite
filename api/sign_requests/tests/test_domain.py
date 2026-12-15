from datetime import timedelta

import pytest

from api.sign_requests import domain
from api.sign_requests.domain import SignRequest, SignRequestError
from api.sign_requests.tests.conftest import PDF, PNG, START


def waiting(kind: str = "document") -> SignRequest:
    return SignRequest.start(kind, "s", "e", "c", START)


def test_document_waits_thirty_days_and_signature_fifteen_minutes():
    assert waiting().delete_after == START + timedelta(days=30)
    assert waiting("signature").delete_after == START + timedelta(minutes=15)


def test_answering_a_document_keeps_it_seven_more_days():
    later = START + timedelta(days=3)
    signed = waiting().answer_with_signature(later, {"signed": b"x"}, "abc")
    assert signed.status == "signed"
    assert signed.delete_after == later + timedelta(days=7)
    assert signed.signed_sha256 == "abc"
    declined = waiting().decline(later, {"reason": b"x"})
    assert declined.status == "declined"
    assert declined.delete_after == later + timedelta(days=7)


def test_answering_a_phone_signature_keeps_its_deadline():
    request = waiting("signature")
    signed = request.answer_with_signature(START + timedelta(minutes=5), {"png": b"x"})
    assert signed.delete_after == request.delete_after


def test_only_waiting_requests_are_answered_once():
    signed = waiting().answer_with_signature(START, {})
    for answer in (
        lambda: signed.answer_with_signature(START, {}),
        lambda: signed.decline(START, {}),
    ):
        with pytest.raises(SignRequestError) as caught:
            answer()
        assert (caught.value.code, caught.value.kind) == ("ALREADY_ANSWERED", "CONFLICT")


def test_requests_are_immutable():
    request = waiting()
    request.answer_with_signature(START, {"signed": b"x"})
    assert request.status == "waiting"
    assert "signed" not in request.sealed
    with pytest.raises(TypeError):
        request.sealed["x"] = b"y"


def test_is_gone_at_the_deadline():
    request = waiting()
    assert not request.is_gone(request.delete_after - timedelta(seconds=1))
    assert request.is_gone(request.delete_after)


def test_check_pdf_rules():
    domain.check_pdf(PDF, domain.MAX_DOCUMENT_BYTES)
    with pytest.raises(SignRequestError) as bad:
        domain.check_pdf(b"no soy un pdf", 100)
    assert bad.value.code == "BAD_DOCUMENT"
    with pytest.raises(SignRequestError) as big:
        domain.check_pdf(PDF, 5)
    assert (big.value.code, big.value.kind) == ("TOO_LARGE", "VALIDATION")


def test_check_png_rules():
    domain.check_png(PNG)
    with pytest.raises(SignRequestError) as bad:
        domain.check_png(b"GIF89a")
    assert bad.value.code == "BAD_DOCUMENT"
    with pytest.raises(SignRequestError) as big:
        domain.check_png(PNG + b"0" * domain.MAX_SIGNATURE_BYTES)
    assert big.value.code == "TOO_LARGE"


def test_error_catalog_kinds():
    assert domain.not_found().kind == "NOT_FOUND"
    assert domain.not_signed().kind == "CONFLICT"
    assert domain.rate_limited().kind == "RATE_LIMITED"


def test_digest_is_sha256_hex():
    assert domain.digest("a") == domain.digest_bytes(b"a")
    assert len(domain.digest("a")) == 64
