import pytest

from api.sign_requests.application import SignStoreUnavailable
from api.sign_requests.infrastructure.fernet_cipher import FernetCipher
from api.sign_requests.infrastructure.system import SecretTokens, SystemClock


def test_seal_and_open_round_trip_without_plaintext():
    cipher = FernetCipher(FernetCipher.generate_key())
    sealed = cipher.seal(b"contrato de Laura")
    assert b"Laura" not in sealed
    assert cipher.open(sealed) == b"contrato de Laura"


def test_invalid_key_raises_value_error():
    for key in ("", "corta", "ñ" * 44):
        with pytest.raises((ValueError, UnicodeEncodeError)):
            FernetCipher(key)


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
