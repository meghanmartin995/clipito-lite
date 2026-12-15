"""pyHanko valida el PDF firmado por `pdf-signer.js` con el sello de una autoridad de prueba, sin red.

Es lo que se comprueba de la firma digital en cada CI: integridad, cadena de confianza, cobertura,
sello de tiempo y datos del certificado. La validación en Adobe Acrobat y en VALIDe con un
certificado real es una comprobación a mano (`docs/validacion-firma.md`).

El fixture sale de `node scripts/timestamp-fixture.mjs` (desde `web/`): un PDF firmado con un
certificado de prueba y un `TimeStampToken` de la autoridad de prueba de `web/src/test-support/`.
Solo hay certificados raíz en PEM: las claves privadas no salen del script.
"""

from __future__ import annotations

import io
from pathlib import Path

from pyhanko.keys import load_cert_from_pemder
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko.sign.validation.settings import KeyUsageConstraints
from pyhanko.sign.validation.status import SignatureCoverageLevel
from pyhanko_certvalidator import ValidationContext

FIXTURES = Path(__file__).parent / "fixtures"


def _trust() -> ValidationContext:
    roots = [
        load_cert_from_pemder(str(FIXTURES / "signer-root.pem")),
        load_cert_from_pemder(str(FIXTURES / "tsa-root.pem")),
    ]
    return ValidationContext(trust_roots=roots, allow_fetching=False)


def _validate(pdf: bytes | None = None):
    data = (
        pdf if pdf is not None else (FIXTURES / "signed-timestamped.pdf").read_bytes()
    )
    reader = PdfFileReader(io.BytesIO(data))
    assert len(reader.embedded_signatures) == 1
    # El certificado de prueba no declara keyUsage; no se exige no repudio en la prueba.
    return validate_pdf_signature(
        reader.embedded_signatures[0],
        _trust(),
        key_usage_settings=KeyUsageConstraints(key_usage=set()),
    )


def test_pyhanko_validates_signature_and_timestamp():
    status = _validate()
    assert status.intact
    assert status.valid
    assert status.trusted
    assert status.coverage == SignatureCoverageLevel.ENTIRE_FILE
    assert status.timestamp_validity is not None, (
        "pyHanko no encuentra el sello de tiempo"
    )
    assert status.timestamp_validity.intact
    assert status.timestamp_validity.valid
    assert status.timestamp_validity.trusted


def test_a_modified_pdf_is_no_longer_intact():
    data = bytearray((FIXTURES / "signed-timestamped.pdf").read_bytes())
    data[data.index(b"/MediaBox") + 1] ^= 0x01  # dentro de lo que cubre la firma
    status = _validate(bytes(data))
    assert not status.intact


def test_pyhanko_reads_the_certificate_details():
    reader = PdfFileReader(
        io.BytesIO((FIXTURES / "signed-timestamped.pdf").read_bytes())
    )
    signature = reader.embedded_signatures[0]
    # PAdES: CAdES separada, con resumen SHA-256 y el atributo signing-certificate-v2.
    assert signature.sig_object["/Filter"] == "/Adobe.PPKLite"
    assert signature.sig_object["/SubFilter"] == "/ETSI.CAdES.detached"
    assert signature.md_algorithm == "sha256"
    signed_attrs = [
        attribute["type"].native for attribute in signature.signer_info["signed_attrs"]
    ]
    assert "signing_certificate_v2" in signed_attrs
    # El firmante es el certificado de prueba, emitido por la cadena de `signer-root.pem`.
    root = load_cert_from_pemder(str(FIXTURES / "signer-root.pem"))
    assert signature.signer_cert.subject.native["common_name"] == "Ada Prueba"
    assert signature.signer_cert.subject.native["country_name"] == "ES"
    chain = [cert.subject for cert in signature.other_embedded_certs]
    assert signature.signer_cert.issuer in chain
    assert root.subject in chain
    status = _validate()
    assert status.signing_cert.subject == signature.signer_cert.subject
