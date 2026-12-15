"""Pide un sello real a `TIMESTAMP_URL`. Se salta si la variable no está definida."""

import hashlib
import os

import pytest
from asn1crypto import cms, tsp

from api.timestamp.infrastructure.rfc3161_authority import Rfc3161Authority

URL = os.environ.get("TIMESTAMP_URL", "").strip()

pytestmark = pytest.mark.skipif(not URL, reason="TIMESTAMP_URL no está definida")


def test_real_authority_stamps_a_hash():
    digest = hashlib.sha256(b"clipito timestamp smoke test").digest()
    token = Rfc3161Authority(URL).timestamp(digest)
    info = cms.ContentInfo.load(token)["content"]["encap_content_info"]["content"]
    assert (
        tsp.TSTInfo.load(info.contents)["message_imprint"]["hashed_message"].native
        == digest
    )
