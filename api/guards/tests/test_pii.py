from api.guards.pii import mask, unmask

TEXT = (
    "DNI 12345678Z, NIE X1234567L, IBAN ES9121000418450200051332, "
    "correo ana.perez@example.com, teléfono 612 345 678."
)


def test_mask_and_unmask_spanish_pii():
    masked, mapping = mask(TEXT)
    for value in mapping.values():
        assert value not in masked
    for marker in (
        "{{dni_1}}",
        "{{nie_1}}",
        "{{iban_1}}",
        "{{email_1}}",
        "{{phone_1}}",
    ):
        assert marker in masked
    assert unmask(masked, mapping) == TEXT


def test_repeated_value_same_marker():
    masked, mapping = mask("Mail a@b.com y otra vez a@b.com, luego c@d.com")
    assert masked.count("{{email_1}}") == 2
    assert "{{email_2}}" in masked
    assert len(mapping) == 2


def test_empty_and_plain_text():
    assert mask("") == ("", {})
    assert mask("Nada personal aquí") == ("Nada personal aquí", {})


def test_unmask_keeps_unknown_markers():
    assert unmask("{{dni_1}} y {{dni_2}}", {"{{dni_1}}": "X"}) == "X y {{dni_2}}"


def test_overlap_keeps_single_marker():
    masked, _ = mask("IBAN ES9121000418450200051332")
    assert masked.count("{{") == 1
