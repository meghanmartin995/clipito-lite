import base64

import pytest

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.infrastructure.fernet_cipher import (
    FernetCipher,
    derive_fernet_key,
)
from api.sign_requests.infrastructure.system import SecretTokens, SystemClock


def test_seal_and_open_round_trip_without_plaintext():
    cipher = FernetCipher(FernetCipher.generate_key())
    sealed = cipher.seal(b"contrato de Laura")
    assert b"Laura" not in sealed
    assert cipher.open(sealed) == b"contrato de Laura"


def test_empty_key_raises_value_error():
    with pytest.raises(ValueError):
        FernetCipher("")


@pytest.mark.parametrize(
    "secret",
    ["corta", "ñ" * 44, "a+b/c=" * 8, "xK3+/9qLw0Zr8B5eT1u2VnYhJdCmPoA7sGfIk4RtU6E="],
)
def test_any_non_empty_string_is_a_key_including_render_base64(secret):
    cipher = FernetCipher(secret)
    assert FernetCipher(secret).open(cipher.seal(b"x")) == b"x"


def test_derived_key_is_a_fernet_key_and_depends_on_the_secret():
    first = derive_fernet_key("uno")
    assert first == derive_fernet_key("uno")
    assert first != derive_fernet_key("dos")
    assert len(base64.urlsafe_b64decode(first)) == 32


def test_another_key_cannot_open_and_says_nothing_about_the_content():
    sealed = FernetCipher(FernetCipher.generate_key()).seal(b"secreto")
    with pytest.raises(SignStoreUnavailable) as caught:
        FernetCipher(FernetCipher.generate_key()).open(sealed)
    assert "secreto" not in str(caught.value)
    assert caught.value.__cause__ is not None


def test_tokens_are_random_and_long_enough():
    tokens = SecretTokens()
    first, second = tokens.new(), tokens.new()
    assert first != second
    assert len(first) >= 43


def test_clock_is_timezone_aware():
    assert SystemClock().now().tzinfo is not None
