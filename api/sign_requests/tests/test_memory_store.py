from datetime import timedelta

from api.sign_requests.domain import SignRequest
from api.sign_requests.infrastructure.memory_limit import MemoryCreationLimit
from api.sign_requests.infrastructure.memory_store import MemoryStore
from api.sign_requests.tests.conftest import START


def request(name: str, client: str = "c", now=START) -> SignRequest:
    return SignRequest.start("document", f"signer-{name}", f"sender-{name}", client, now)


def test_find_by_each_hash():
    store = MemoryStore()
    stored = request("a")
    store.add(stored)
    assert store.find_by_signer("signer-a") is stored
    assert store.find_by_sender("sender-a") is stored
    assert store.find_by_signer("sender-a") is None
    assert store.find_by_sender("signer-a") is None


def test_replace_only_while_waiting():
    store = MemoryStore()
    stored = request("a")
    store.add(stored)
    signed = stored.answer_with_signature(START, {})
    assert store.replace(signed) is True
    assert store.replace(signed) is False
    assert store.replace(request("missing")) is False
    assert store.find_by_signer("signer-a").status == "signed"


def test_remove_by_sender_gone_and_client():
    store = MemoryStore()
    store.add(request("a", "c1"))
    store.add(request("b", "c1"))
    store.add(request("c", "c2", now=START - timedelta(days=40)))
    assert store.remove_gone(START) == 1
    assert store.remove("sender-a") is True
    assert store.remove("sender-a") is False
    assert store.remove_by_client("c1") == 1
    assert store.remove_by_client("c1") == 0


def test_limit_counts_per_client_and_per_ip_and_rolls_over():
    limit = MemoryCreationLimit(2)
    day = START.date()
    assert limit.allow(day, "c1", "ip1")
    assert limit.allow(day, "c1", "ip2")
    assert not limit.allow(day, "c1", "ip3")
    assert limit.allow(day, "c2", "ip1")
    assert not limit.allow(day, "c3", "ip1")
    assert limit.allow(day + timedelta(days=1), "c1", "ip1")
