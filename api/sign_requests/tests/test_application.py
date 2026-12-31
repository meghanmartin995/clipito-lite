import logging
from datetime import timedelta

import pytest

from api.sign_requests.application import SignRequestError, Visit
from api.sign_requests.cleanup import ExpiredCleanup
from api.sign_requests.domain import MAX_USER_AGENT, digest, digest_bytes
from api.sign_requests.tests.conftest import (
    PDF,
    PNG,
    SIGNED_PDF,
    STAMP,
    Cases,
    FakeTimestamper,
    make_command,
)


def code_of(call) -> str:
    with pytest.raises(SignRequestError) as caught:
        call()
    return caught.value.code


def send(cases: Cases, **changes):
    return cases.use_cases.send.send(make_command(**changes))


def test_send_returns_distinct_tokens_and_expiry(cases):
    created = send(cases)
    assert created.signer_token != created.sender_token
    assert created.expires_at == cases.clock.now() + timedelta(days=30)


def test_store_keeps_only_hashes_and_sealed_content(cases):
    created = send(cases)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    assert stored.document_sha256 == digest_bytes(PDF)
    assert stored.client_hash == digest("cliente-1")
    dump = b"".join(stored.sealed.values()) + repr(stored).encode()
    for secret in (PDF, b"Laura", b"Meghan", b"alquiler", created.signer_token.encode()):
        assert secret not in dump
    assert cases.cipher.open(stored.sealed["signer_name"]) == b"Laura"


def test_signer_sees_what_was_sent(cases):
    created = send(cases)
    view = cases.use_cases.find_for_signer.find(created.signer_token)
    assert (view.kind, view.status) == ("document", "waiting")
    assert (view.signer_name, view.sender_name) == ("Laura", "Meghan")
    assert view.document_name == "alquiler-trastero.pdf"
    assert view.spot == {"page": 2, "x": 10.0, "y": 80.0}
    assert view.blanks[0]["page"] == 1
    assert cases.use_cases.find_for_signer.find_document(created.signer_token) == PDF


def test_send_without_spot_or_blanks(cases):
    created = send(cases, spot=None, blanks=())
    view = cases.use_cases.find_for_signer.find(created.signer_token)
    assert view.spot is None
    assert view.blanks == []


def test_wrong_or_empty_token_is_not_found(cases):
    send(cases)
    assert code_of(lambda: cases.use_cases.find_for_signer.find("otro")) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_for_signer.find("")) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_for_sender.find("otro")) == "NOT_FOUND"


def test_tokens_are_not_interchangeable(cases):
    created = send(cases)
    assert code_of(lambda: cases.use_cases.find_for_signer.find(created.sender_token)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_for_sender.find(created.signer_token)) == "NOT_FOUND"


def test_sign_records_hashes_and_time_and_sender_gets_the_signed_pdf(cases):
    created = send(cases)
    signed = cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    assert signed.signed_at == cases.clock.now()
    assert signed.document_sha256 == digest_bytes(PDF)
    assert signed.signed_sha256 == digest_bytes(SIGNED_PDF)
    view = cases.use_cases.find_for_sender.find(created.sender_token)
    assert view.status == "signed"
    assert view.record.signer_name == "Laura"
    assert view.record.document_sha256 == digest_bytes(PDF)
    assert view.record.signed_sha256 == digest_bytes(SIGNED_PDF)
    assert cases.use_cases.find_for_sender.find_signed_document(created.sender_token) == SIGNED_PDF


def test_second_answer_is_already_answered(cases):
    created = send(cases)
    cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    assert code_of(lambda: cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)) == (
        "ALREADY_ANSWERED"
    )
    assert code_of(lambda: cases.use_cases.decline.decline(created.signer_token, "no")) == (
        "ALREADY_ANSWERED"
    )


def test_sign_rejects_what_is_not_a_pdf(cases):
    created = send(cases)
    assert code_of(lambda: cases.use_cases.sign.sign(created.signer_token, b"hola", consent=True)) == (
        "BAD_DOCUMENT"
    )
    assert cases.use_cases.find_for_signer.find(created.signer_token).status == "waiting"


def test_decline_keeps_reason_for_the_sender_only(cases):
    created = send(cases)
    cases.use_cases.decline.decline(created.signer_token, "No es lo acordado")
    view = cases.use_cases.find_for_sender.find(created.sender_token)
    assert (view.status, view.reason, view.record) == ("declined", "No es lo acordado", None)
    assert code_of(
        lambda: cases.use_cases.find_for_sender.find_signed_document(created.sender_token)
    ) == "NOT_SIGNED"


def test_signed_document_before_signing_is_not_signed(cases):
    created = send(cases)
    assert code_of(
        lambda: cases.use_cases.find_for_sender.find_signed_document(created.sender_token)
    ) == "NOT_SIGNED"


def test_send_rejects_bad_and_large_documents(cases):
    assert code_of(lambda: send(cases, document=b"texto")) == "BAD_DOCUMENT"
    assert code_of(lambda: send(cases, document=PDF + b"0" * (10 * 1024 * 1024))) == "TOO_LARGE"
    assert cases.store.remove_by_client(digest("cliente-1")) == 0


def test_creation_limit_per_client_and_per_ip():
    cases = Cases(limit=2)
    send(cases)
    send(cases, ip="9.9.9.1")
    assert code_of(lambda: send(cases, ip="9.9.9.2")) == "RATE_LIMITED"
    send(cases, client_id="otro", ip="9.9.9.3")
    send(cases, client_id="otro2", ip="9.9.9.3")
    assert code_of(lambda: send(cases, client_id="otro3", ip="9.9.9.3")) == "RATE_LIMITED"


def test_invalid_documents_do_not_use_up_the_limit():
    cases = Cases(limit=1)
    assert code_of(lambda: send(cases, document=b"x")) == "BAD_DOCUMENT"
    send(cases)


def test_limit_resets_the_next_day():
    cases = Cases(limit=1)
    send(cases)
    cases.clock.advance(timedelta(days=1))
    send(cases)


def test_unanswered_send_is_gone_after_thirty_days(cases):
    created = send(cases)
    cases.clock.advance(timedelta(days=30, seconds=1))
    assert code_of(lambda: cases.use_cases.find_for_signer.find(created.signer_token)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.find_for_sender.find(created.sender_token)) == "NOT_FOUND"


def test_answered_send_is_gone_seven_days_after_the_answer(cases):
    created = send(cases)
    cases.clock.advance(timedelta(days=20))
    cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    cases.clock.advance(timedelta(days=6, hours=23))
    assert cases.use_cases.find_for_sender.find(created.sender_token).status == "signed"
    cases.clock.advance(timedelta(hours=2))
    assert code_of(lambda: cases.use_cases.find_for_sender.find(created.sender_token)) == "NOT_FOUND"


def test_every_use_case_clears_what_is_gone(cases):
    send(cases)
    cases.clock.advance(timedelta(days=31))
    send(cases, client_id="otro")
    assert cases.store.remove_by_client(digest("cliente-1")) == 0


def test_phone_signature_flow_collects_once(cases):
    created = cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    assert created.expires_at == cases.clock.now() + timedelta(minutes=15)
    assert cases.use_cases.find_for_signer.find(created.signer_token).kind == "signature"
    assert code_of(lambda: cases.use_cases.collect_phone.collect(created.sender_token)) == (
        "NOT_SIGNED"
    )
    cases.use_cases.give_phone.give(created.signer_token, PNG)
    assert code_of(lambda: cases.use_cases.give_phone.give(created.signer_token, PNG)) == (
        "ALREADY_ANSWERED"
    )
    assert cases.use_cases.collect_phone.collect(created.sender_token) == PNG
    assert code_of(lambda: cases.use_cases.collect_phone.collect(created.sender_token)) == (
        "NOT_FOUND"
    )


def test_phone_signature_expires_in_fifteen_minutes(cases):
    created = cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    cases.clock.advance(timedelta(minutes=16))
    assert code_of(lambda: cases.use_cases.give_phone.give(created.signer_token, PNG)) == (
        "NOT_FOUND"
    )


def test_phone_signature_rejects_bad_png(cases):
    created = cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    assert code_of(lambda: cases.use_cases.give_phone.give(created.signer_token, b"x")) == (
        "BAD_DOCUMENT"
    )


def test_phone_and_document_tokens_do_not_cross(cases):
    document = send(cases)
    phone = cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    assert code_of(lambda: cases.use_cases.give_phone.give(document.signer_token, PNG)) == (
        "NOT_FOUND"
    )
    assert code_of(lambda: cases.use_cases.sign.sign(phone.signer_token, SIGNED_PDF, consent=True)) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.decline.decline(phone.signer_token, "")) == "NOT_FOUND"
    assert code_of(lambda: cases.use_cases.collect_phone.collect(document.sender_token)) == (
        "NOT_FOUND"
    )


def test_forget_removes_only_that_client(cases):
    send(cases)
    cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    other = send(cases, client_id="cliente-2")
    assert cases.use_cases.forget.forget("cliente-1") == 2
    assert cases.use_cases.forget.forget("cliente-1") == 0
    assert cases.use_cases.find_for_signer.find(other.signer_token).status == "waiting"


def test_forget_expired_removes_only_what_is_gone(cases):
    unanswered = send(cases, client_id="a")
    answered = send(cases, client_id="b")
    cases.use_cases.sign.sign(answered.signer_token, SIGNED_PDF, consent=True)
    cases.clock.advance(timedelta(days=7, seconds=1))
    # Lo respondido venció a los 7 días; lo que no tiene respuesta sigue vivo hasta los 30.
    assert cases.use_cases.forget.forget_expired() == 1
    assert cases.store.find_by_sender(digest(unanswered.sender_token)) is not None
    assert cases.store.find_by_sender(digest(answered.sender_token)) is None
    cases.clock.advance(timedelta(days=23))
    assert cases.use_cases.forget.forget_expired() == 1
    assert cases.use_cases.forget.forget_expired() == 0


def test_purge_runs_at_most_once_every_six_hours(cases):
    calls = []
    cleanup = ExpiredCleanup(lambda: calls.append(1) or 3, cases.clock.now)
    assert cleanup.run_if_due() == 3
    assert cleanup.run_if_due() is None
    cases.clock.advance(timedelta(hours=5, minutes=59, seconds=59))
    assert cleanup.run_if_due() is None
    assert len(calls) == 1
    cases.clock.advance(timedelta(seconds=1))
    assert cleanup.run_if_due() == 3
    assert len(calls) == 2


def test_run_now_ignores_the_interval_and_restarts_the_hour(cases):
    calls = []
    cleanup = ExpiredCleanup(lambda: calls.append(1) or 0, cases.clock.now)
    cleanup.run_if_due()
    assert cleanup.run_now() == 0
    assert len(calls) == 2
    cases.clock.advance(timedelta(minutes=30))
    assert cleanup.run_if_due() is None


def test_a_failing_store_is_logged_and_does_not_escape(cases, caplog):
    def boom() -> int:
        raise RuntimeError("secreto-del-almacen")

    cleanup = ExpiredCleanup(boom, cases.clock.now)
    with caplog.at_level(logging.WARNING):
        assert cleanup.run_if_due() is None
        assert cleanup.run_now() is None
    assert "RuntimeError" in caplog.text
    assert "secreto-del-almacen" not in caplog.text
    # Un fallo también cuenta como intento: no reintenta antes de la hora.
    assert cleanup.run_if_due() is None


def test_a_not_configured_store_is_not_logged_again_by_the_cleanup(cases, caplog):
    from api.sign_requests.application import SignNotConfigured

    def not_configured() -> int:
        raise SignNotConfigured("x")

    with caplog.at_level(logging.WARNING):
        assert ExpiredCleanup(not_configured, cases.clock.now).run_now() is None
    assert caplog.text == ""


def test_sign_adds_the_timestamp_to_the_record(stamped_cases):
    created = send(stamped_cases)
    signed = stamped_cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    assert signed.stamp == STAMP
    assert stamped_cases.timestamper.calls == [bytes.fromhex(digest_bytes(SIGNED_PDF))]
    view = stamped_cases.use_cases.find_for_sender.find(created.sender_token)
    assert view.record.stamp == STAMP


def test_the_stamp_is_stored_sealed(stamped_cases):
    created = send(stamped_cases)
    stamped_cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    stored = stamped_cases.store.find_by_signer(digest(created.signer_token))
    assert b"tsa.example.test" not in b"".join(stored.sealed.values())
    assert b"token-der" not in b"".join(stored.sealed.values())


def test_sign_without_timestamp_when_the_authority_fails(caplog):
    cases = Cases(timestamper=FakeTimestamper(error=RuntimeError("detalle de la autoridad")))
    created = send(cases)
    with caplog.at_level(logging.WARNING):
        signed = cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    assert signed.stamp is None
    assert signed.signed_sha256 == digest_bytes(SIGNED_PDF)
    view = cases.use_cases.find_for_sender.find(created.sender_token)
    assert (view.status, view.record.stamp) == ("signed", None)
    assert cases.use_cases.find_for_sender.find_signed_document(created.sender_token) == SIGNED_PDF
    assert "RuntimeError" in caplog.text
    assert "detalle de la autoridad" not in caplog.text


def test_sign_without_a_timestamper_has_no_stamp(cases):
    created = send(cases)
    assert cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True).stamp is None
    assert cases.use_cases.find_for_sender.find(created.sender_token).record.stamp is None


def test_a_rejected_document_is_not_sent_to_the_authority(stamped_cases):
    created = send(stamped_cases)
    assert code_of(lambda: stamped_cases.use_cases.sign.sign(created.signer_token, b"hola", consent=True)) == (
        "BAD_DOCUMENT"
    )
    assert stamped_cases.timestamper.calls == []


PHONE = Visit("5.6.7.8", "Mozilla/5.0 (iPhone) Safari")


def types_of(events) -> list[str]:
    return [e.type for e in events]


def test_history_records_sent_first_open_consent_and_signature(cases):
    created = send(cases)
    sent_at = cases.clock.now()
    cases.clock.advance(timedelta(minutes=5))
    cases.use_cases.find_for_signer.find(created.signer_token, PHONE)
    opened_at = cases.clock.now()
    cases.clock.advance(timedelta(minutes=5))
    cases.use_cases.find_for_signer.find(created.signer_token, Visit("9.9.9.9", "otro"))
    cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True, visit=PHONE)
    events = cases.use_cases.find_for_sender.find(created.sender_token).record.events
    assert types_of(events) == ["sent", "opened", "consent", "signed"]
    assert (events[0].at, events[0].ip, events[0].user_agent) == (sent_at, "", "")
    assert (events[1].at, events[1].ip) == (opened_at, "5.6.7.8")
    assert {(e.ip, e.user_agent) for e in events[1:]} == {("5.6.7.8", "Mozilla/5.0 (iPhone) Safari")}
    assert events[2].at == events[3].at == cases.clock.now()


def test_history_is_sealed_like_the_rest(cases):
    created = send(cases)
    cases.use_cases.find_for_signer.find(created.signer_token, PHONE)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    dump = b"".join(stored.sealed.values()) + repr(stored).encode()
    assert b"5.6.7.8" not in dump
    assert b"iPhone" not in dump
    assert b"5.6.7.8" in cases.cipher.open(stored.sealed["events"])


def test_signing_needs_consent(cases):
    created = send(cases)
    signing = cases.use_cases.sign
    assert code_of(lambda: signing.sign(created.signer_token, SIGNED_PDF, consent=False)) == (
        "CONSENT_REQUIRED"
    )
    assert cases.use_cases.find_for_sender.find(created.sender_token).status == "waiting"


def test_decline_goes_into_the_history(cases):
    created = send(cases)
    cases.use_cases.decline.decline(created.signer_token, "No", PHONE)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    text = cases.cipher.open(stored.sealed["events"]).decode()
    assert '"declined"' in text and "5.6.7.8" in text


def test_opening_after_the_answer_adds_nothing(cases):
    created = send(cases)
    cases.use_cases.decline.decline(created.signer_token, "", PHONE)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    cases.use_cases.find_for_signer.find(created.signer_token, Visit("9.9.9.9", "otro"))
    assert cases.store.find_by_signer(digest(created.signer_token)) == stored


def test_user_agent_is_capped(cases):
    created = send(cases)
    cases.use_cases.find_for_signer.find(created.signer_token, Visit("1.1.1.1", "x" * 5000))
    cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True)
    events = cases.use_cases.find_for_sender.find(created.sender_token).record.events
    assert len(events[1].user_agent) == MAX_USER_AGENT


def test_phone_signature_requests_keep_no_history(cases):
    phone = cases.use_cases.request_phone.request("cliente-1", "1.2.3.4")
    cases.use_cases.find_for_signer.find(phone.signer_token, PHONE)
    stored = cases.store.find_by_signer(digest(phone.signer_token))
    assert "events" not in stored.sealed


def test_requests_from_before_the_history_have_an_empty_one(cases):
    created = send(cases)
    stored = cases.store.find_by_signer(digest(created.signer_token))
    legacy = {k: v for k, v in stored.sealed.items() if k != "events"}
    cases.store.add(type(stored)(**{**stored.__dict__, "sealed": legacy}))
    cases.use_cases.sign.sign(created.signer_token, SIGNED_PDF, consent=True, visit=PHONE)
    events = cases.use_cases.find_for_sender.find(created.sender_token).record.events
    assert types_of(events) == ["consent", "signed"]
