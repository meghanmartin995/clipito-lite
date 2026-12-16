from pathlib import Path

import pytest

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


# Nombres, lugares, direcciones, tarjetas y matrículas.



def _round_trip(text: str) -> tuple[str, dict[str, str]]:
    masked, mapping = mask(text)
    assert unmask(masked, mapping) == text
    for value in mapping.values():
        assert value not in masked
    return masked, mapping


@pytest.mark.parametrize(
    ("text", "kind", "value"),
    [
        (
            "Arrendador: Pedro Gómez Ruiz, mayor de edad.",
            "person",
            "Pedro Gómez Ruiz",
        ),
        ("Fdo.: María José López\nFecha: 3/2/2026", "person", "María José López"),
        ("Los juzgados de Valladolid resolverán.", "place", "Valladolid"),
        (
            "Domicilio en C/ Mayor, 12, 2º A, 28001 Madrid, desde hoy.",
            "address",
            "C/ Mayor, 12, 2º A, 28001 Madrid",
        ),
        (
            "Vive en Avda. de la Constitución, nº 12, piso 2, puerta 4, 41001 Sevilla.",
            "address",
            "Avda. de la Constitución, nº 12, piso 2, puerta 4, 41001 Sevilla",
        ),
        ("Código postal: CP 08001.", "address", "08001"),
        (
            "Tarjeta 4111 1111 1111 1111 a nombre del titular.",
            "card",
            "4111 1111 1111 1111",
        ),
        ("El coche con matrícula 1234 BCD queda en la plaza 3.", "plate", "1234 BCD"),
        ("Matrícula antigua M-1234-AB.", "plate", "M-1234-AB"),
    ],
)
def test_round_trip_of_each_new_type(text, kind, value):
    _, mapping = _round_trip(text)
    assert mapping == {"{{" + f"{kind}_1" + "}}": value}


@pytest.mark.parametrize(
    "text",
    [
        "Fírmalo",
        "Rellénalo, fírmalo y pon la fecha",
        "Pon la fecha de hoy en la página 2",
        "¿Cuánto pago de renta?",
        "Clipito rellena el contrato de enero.",
        "El arrendatario pagará 850 € el 5 de marzo de 2026.",
        "Importe: 1.250,00 € al mes, el día 5 de cada mes, hasta 2027.",
        "Paga 12000 euros de fianza.",
        "En el plazo de 30 días. Fdo. El cliente   Fdo. El profesional",
        "Correo: ____ Teléfono: ____ Fecha: ____",
        "Se aplica la Ley de Arrendamientos Urbanos.",
        "Envíaselo a Reformas Levante S.L. para que firmen",
        "Añade el texto 'Cambio de domicilio' en la página 1",
        "CONTRATO DE PRESTACIÓN DE SERVICIOS",
        "{{name}}, con DNI {{dni}} y domicilio en {{address}}",
    ],
)
def test_dates_amounts_labels_and_roles_stay(text):
    assert mask(text) == (text, {})


def test_same_value_same_marker_in_request_and_document():
    text = "¿Quién es el arrendador?\n␞\nArrendador: Pedro Gómez Ruiz. Firma: Pedro Gómez Ruiz"
    masked, mapping = mask(text)
    assert masked.count("{{person_1}}") == 2
    assert mapping == {"{{person_1}}": "Pedro Gómez Ruiz"}


def test_a_first_name_alone_gets_the_marker_of_the_full_name():
    text = (
        "¿Ha firmado Laura?\n␞\nCONTRATO. Arrendataria: Laura Martín Ruiz. Firma: ____"
    )
    masked, mapping = mask(text)
    assert masked.startswith("¿Ha firmado {{person_1}}?")
    assert "Arrendataria: {{person_1}}." in masked
    assert mapping == {"{{person_1}}": "Laura Martín Ruiz"}


def test_your_details_markers_from_the_browser_stay_whole():
    text = "Entre {{name}}, con DNI {{dni}}, y Juan Pérez Gómez, con DNI 12345678Z."
    masked, mapping = mask(text)
    assert masked.startswith("Entre {{name}}, con DNI {{dni}}, y {{person_1}}")
    assert set(mapping.values()) == {"Juan Pérez Gómez", "12345678Z"}


# Texto de los PDF de docs/samples como lo saca pdf.js (getTextContent), igual que la web.
SAMPLE_TEXTS = Path(__file__).parent / "fixtures" / "samples"
SAMPLE_VALUES = {
    "alquiler-trastero-gnomos": {
        "Polígono El Cachivache, nave 3, 47008 Valladolid",
        "Remedios Ordóñez Gil",
        "12345678Z",
        "Sir Bigotes",
        "Valladolid",
    },
    "autorizacion-excursion-jamon": {
        "Calle del Recreo Largo 8, 37001 Salamanca",
        "923 000 000",
        "Ruta del Bocadillo Gigante",
        "Guijuelo",
    },
    "contrato-servicios": {"Juan Pérez Gómez", "12345678Z", "Madrid"},
    "domiciliacion-banco-siesta": set(),
    "formulario-domiciliacion": set(),
    "licencia-pasear-gato": {"Concejalía de Bienestar Felino"},
    "presupuesto-churreria-web": {"Agapito Churruca Masa", "87654321X", "Madrid"},
}
KEPT = (
    "Fdo.",
    "cliente",
    "€",
    "Fecha",
    "Teléfono",
    "Correo",
    "DNI",
    "IBAN",
    "S.L.",
)


@pytest.mark.parametrize("name", sorted(SAMPLE_VALUES))
def test_sample_documents_mask_only_people_places_and_numbers(name):
    text = (SAMPLE_TEXTS / f"{name}.txt").read_text()
    masked, mapping = _round_trip(text)
    assert set(mapping.values()) == SAMPLE_VALUES[name]
    for word in KEPT:
        assert masked.count(word) == text.count(word)


@pytest.mark.parametrize(
    ("text", "names"),
    [
        # #182: un verbo en minúscula parte el nombre en dos.
        ("donde pone Federico pon Paco", ["Federico", "Paco"]),
        ("cambia Federico por Paco en todo", ["Federico", "Paco"]),
        # Las palabras de enlace siguen dentro del nombre.
        ("Ludwig van Beethoven firma aquí", ["Ludwig van Beethoven"]),
    ],
)
def test_a_lowercase_word_that_is_not_a_joiner_splits_a_name(text, names):
    _, mapping = mask(text)
    assert sorted(mapping.values()) == sorted(names)
