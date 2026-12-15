"""Makes the test corpus in docs/samples/corpus: one small file per kind of PDF people bring to Clipito Lite.

Each file is the hard case of its kind, built here so it can be made again:

- formulario-acroform.pdf: AcroForm with text fields, DNI/NIE check boxes, a date field and an empty signature field.
- xfa-dinamico.pdf: dynamic XFA form (NeedsRendering); the page only holds the placeholder text.
- xfa-hibrido.pdf: static XFA form that also has the AcroForm fields.
- escaneado.pdf: a scanned form, one JPEG per page and no text layer.
- foto-papel.jpg: a phone photo of a paper form, in perspective, with shade and grain.
- con-contrasena.pdf: AES-256 with an open password (clipito).
- solo-propietario.pdf: AES-128 with only an owner password; printing allowed, changes not.
- truncado.pdf: cut in the middle of its last page, as an interrupted download.
- ilegible.pdf: a PDF header followed by bytes that are no PDF.
- xref-roto.pdf: every offset of its cross-reference table and startxref is wrong.
- pdfa.pdf: PDF/A-2b markers (XMP pdfaid, sRGB output intent) and an embedded font.
- largo-150.pdf: 150 pages.
- girado-apaisado.pdf: a page turned 90 degrees, a landscape page and a page turned 180 degrees with an offset crop box.
- no-latino.pdf: Cyrillic in an embedded font and Japanese in a CID font that is not embedded.
- firmado.pdf: a real PAdES signature (self-signed test certificate).
- actualizaciones.pdf: an original plus two incremental updates (a page changed, a page added).

Run from the repository root with a virtual environment that has the libraries
(matplotlib only provides DejaVuSans.ttf, a free font with Cyrillic):

    uv venv /tmp/corpus && uv pip install --python /tmp/corpus/bin/python pikepdf pypdf pyhanko reportlab pillow matplotlib
    /tmp/corpus/bin/python docs/samples/corpus/make_corpus.py
"""

import datetime
import io
import os
import random
import re
from pathlib import Path

import matplotlib
import pikepdf
from PIL import Image, ImageCms, ImageDraw, ImageFilter, ImageFont
from pypdf import PdfReader, PdfWriter
from reportlab.lib.colors import black, white
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

OUT = Path(__file__).resolve().parent
FONT = Path(matplotlib.__file__).parent / "mpl-data" / "fonts" / "ttf" / "DejaVuSans.ttf"
W, H = A4
FIXED_DATE = "D:20261201120000+01'00'"
FORM_ROWS = ["Nombre y apellidos:", "DNI/NIE:", "Domicilio:", "Correo electrónico:", "Fecha:"]

pdfmetrics.registerFont(TTFont("DejaVu", str(FONT)))
pdfmetrics.registerFont(UnicodeCIDFont("HeiseiKakuGo-W5"))


def new_canvas(target, size=A4, compress=1):
    c = canvas.Canvas(target, pagesize=size, pageCompression=compress, invariant=1)
    c.setCreator("Clipito Lite corpus")
    return c


def title(c, text, y=H - 70, size=18, font="Helvetica-Bold"):
    c.setFont(font, size)
    c.drawString(60, y, text)


def blank_rows(c, rows, top, gap=40, font="Helvetica", size=12, width=None):
    """Labels followed by a ruled blank drawn with underscores, the way a printed form leaves room."""
    c.setFont(font, size)
    page_w = width or W
    for i, label in enumerate(rows):
        y = top - i * gap
        c.drawString(60, y, f"{label} {'_' * 34}" if page_w > 500 else label)


def save_bytes(path, data):
    path.write_bytes(data)
    print(f"{path.name}: {len(data)} bytes")


def acroform():
    """Text fields next to their labels, two check boxes for the kind of ID, a date field with its format and a signature field."""
    buf = io.BytesIO()
    c = new_canvas(buf)
    title(c, "Solicitud de inscripción")
    c.setFont("Helvetica", 11)
    c.drawString(60, H - 95, "Taller de cerámica · Centro Cultural")
    form = c.acroForm
    rows = [("Nombre y apellidos:", "nombre"), ("Domicilio:", "domicilio"), ("Correo electrónico:", "correo")]
    y = H - 150
    for label, name in rows:
        c.setFont("Helvetica", 12)
        c.drawString(60, y + 6, label)
        form.textfield(name=name, x=200, y=y, width=320, height=20, borderWidth=0.5, borderColor=black,
                       fillColor=white, textColor=black, forceBorder=True, fontSize=11)
        y -= 40
    c.setFont("Helvetica", 12)
    c.drawString(60, y + 6, "DNI/NIE:")
    form.textfield(name="dni", x=200, y=y, width=160, height=20, borderWidth=0.5, borderColor=black,
                   fillColor=white, textColor=black, forceBorder=True, fontSize=11)
    y -= 40
    c.drawString(60, y + 4, "Documento:")
    for i, (label, name) in enumerate([("DNI", "tipo_dni"), ("NIE", "tipo_nie"), ("Pasaporte", "tipo_pasaporte")]):
        x = 200 + i * 90
        form.checkbox(name=name, x=x, y=y, size=14, buttonStyle="cross", borderColor=black, fillColor=white,
                      textColor=black, forceBorder=True, checked=False)
        c.drawString(x + 20, y + 3, label)
    y -= 40
    c.drawString(60, y + 6, "Fecha:")
    form.textfield(name="fecha", x=200, y=y, width=120, height=20, borderWidth=0.5, borderColor=black,
                   fillColor=white, textColor=black, forceBorder=True, fontSize=11)
    y -= 60
    c.drawString(60, y + 30, "Firma:")
    c.rect(200, y, 200, 50)
    c.showPage()
    c.save()

    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    page = pdf.pages[0]
    for annot in page.obj.Annots:
        if str(annot.get("/T", "")) == "fecha":
            annot.AA = pikepdf.Dictionary(
                F=pikepdf.Dictionary(S=pikepdf.Name.JavaScript, JS=pikepdf.String('AFDate_FormatEx("dd/mm/yyyy");')),
                K=pikepdf.Dictionary(S=pikepdf.Name.JavaScript, JS=pikepdf.String('AFDate_KeystrokeEx("dd/mm/yyyy");')),
            )
    sig = pdf.make_indirect(pikepdf.Dictionary(
        Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget, FT=pikepdf.Name.Sig, T=pikepdf.String("firma"),
        Rect=[200, y, 400, y + 50], F=4, P=page.obj,
    ))
    page.obj.Annots.append(sig)
    pdf.Root.AcroForm.Fields.append(sig)
    out = io.BytesIO()
    pdf.save(out, deterministic_id=True)
    save_bytes(OUT / "formulario-acroform.pdf", out.getvalue())


XFA_TEMPLATE = """<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/">
<subform name="form1" layout="tb" locale="es_ES"><pageSet><pageArea name="Page1"><contentArea x="0.25in" y="0.25in" w="8in" h="10.5in"/>
<medium stock="a4" short="210mm" long="297mm"/></pageArea></pageSet>
<subform w="8in" h="10.5in"><field name="nombre" y="1in" x="0.5in" w="5in" h="0.4in"><ui><textEdit/></ui>
<caption reserve="1.5in"><value><text>Nombre:</text></value></caption></field>
<field name="fecha" y="1.6in" x="0.5in" w="3in" h="0.4in"><ui><dateTimeEdit/></ui>
<caption reserve="1.5in"><value><text>Fecha:</text></value></caption></field></subform></subform></template>"""
XFA_DATASETS = """<xfa:datasets xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/"><xfa:data><form1><nombre/><fecha/></form1></xfa:data></xfa:datasets>"""


def xfa_array(pdf):
    parts = [
        ("preamble", '<?xml version="1.0" encoding="UTF-8"?><xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/">'),
        ("template", XFA_TEMPLATE),
        ("datasets", XFA_DATASETS),
        ("postamble", "</xdp:xdp>"),
    ]
    arr = pikepdf.Array()
    for name, xml in parts:
        arr.append(pikepdf.String(name))
        arr.append(pdf.make_stream(xml.encode("utf-8")))
    return arr


def xfa_dynamic():
    """A dynamic XFA form: the real form lives in the XFA streams; the page only says to wait, as Adobe LiveCycle leaves it."""
    buf = io.BytesIO()
    c = new_canvas(buf)
    c.setFont("Helvetica", 12)
    c.drawString(60, H - 80, "Espere...")
    c.drawString(60, H - 100, "Si este mensaje no se sustituye por el formulario, su visor de PDF no puede mostrarlo.")
    c.showPage()
    c.save()
    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    pdf.Root.NeedsRendering = True
    pdf.Root.AcroForm = pdf.make_indirect(pikepdf.Dictionary(Fields=pikepdf.Array(), XFA=xfa_array(pdf)))
    out = io.BytesIO()
    pdf.save(out, deterministic_id=True)
    save_bytes(OUT / "xfa-dinamico.pdf", out.getvalue())


def xfa_hybrid():
    """A static XFA form: the same fields as AcroForm fields too, so any reader can show and fill them."""
    buf = io.BytesIO()
    c = new_canvas(buf)
    title(c, "Formulario de alta")
    form = c.acroForm
    for i, (label, name) in enumerate([("Nombre:", "nombre"), ("Fecha:", "fecha")]):
        y = H - 150 - i * 40
        c.setFont("Helvetica", 12)
        c.drawString(60, y + 6, label)
        form.textfield(name=name, x=200, y=y, width=300, height=20, borderWidth=0.5, borderColor=black,
                       fillColor=white, textColor=black, forceBorder=True, fontSize=11)
    c.showPage()
    c.save()
    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    pdf.Root.AcroForm.XFA = xfa_array(pdf)
    out = io.BytesIO()
    pdf.save(out, deterministic_id=True)
    save_bytes(OUT / "xfa-hibrido.pdf", out.getvalue())


def form_image(width, height, scale, rnd):
    """A printed form as a grayscale image: what a scanner or a camera sees."""
    img = Image.new("L", (width, height), 250)
    d = ImageDraw.Draw(img)
    big = ImageFont.truetype(str(FONT), int(26 * scale))
    font = ImageFont.truetype(str(FONT), int(17 * scale))
    x = int(70 * scale)
    d.text((x, int(80 * scale)), "SOLICITUD DE INSCRIPCIÓN", font=big, fill=20)
    d.text((x, int(125 * scale)), "Datos de la persona solicitante", font=font, fill=40)
    for i, label in enumerate(FORM_ROWS):
        y = int((190 + i * 62) * scale)
        d.text((x, y), label, font=font, fill=25)
        lx = x + int(d.textlength(label, font=font)) + int(14 * scale)
        d.line([(lx, y + int(22 * scale)), (int(width - 70 * scale), y + int(22 * scale))], fill=120, width=max(1, int(scale)))
    d.text((x, int(560 * scale)), "Firma:", font=font, fill=25)
    for _ in range(width * height // 300):
        img.putpixel((rnd.randrange(width), rnd.randrange(height)), rnd.randrange(150, 235))
    return img


def scanned():
    """A scan: the page is one gray JPEG, slightly turned, with no text layer."""
    rnd = random.Random(11)
    img = form_image(1240, 1754, 1240 / 600, rnd).rotate(0.6, fillcolor=250, resample=Image.BICUBIC)
    jpg = io.BytesIO()
    img.save(jpg, "JPEG", quality=45, optimize=True)
    buf = io.BytesIO()
    c = new_canvas(buf)
    c.drawImage(ImageReader(io.BytesIO(jpg.getvalue())), 0, 0, W, H)
    c.showPage()
    c.save()
    save_bytes(OUT / "escaneado.pdf", buf.getvalue())


def phone_photo():
    """A phone photo of the form lying on a table: in perspective, lit unevenly, with grain, as a JPEG."""
    rnd = random.Random(5)
    paper = form_image(700, 990, 700 / 600, rnd).convert("RGB")
    photo = Image.new("RGB", (900, 1200), (132, 101, 74))
    d = ImageDraw.Draw(photo)
    for x in range(0, 900, 22):
        d.line([(x, 0), (x + 30, 1200)], fill=(126 + rnd.randrange(12), 96 + rnd.randrange(10), 70), width=9)
    # the four corners of the paper on the photo, clockwise from the top left
    quad = [(120, 130), (790, 160), (830, 1110), (80, 1080)]
    coeffs = perspective_coeffs(quad, [(0, 0), (700, 0), (700, 990), (0, 990)])
    warped = paper.transform((900, 1200), Image.PERSPECTIVE, coeffs, Image.BICUBIC, fillcolor=None)
    mask = Image.new("L", (900, 1200), 0)
    ImageDraw.Draw(mask).polygon(quad, fill=255)
    photo.paste(warped, (0, 0), mask)
    shade = Image.radial_gradient("L").resize((1800, 2400)).crop((300, 200, 1200, 1400))
    photo = Image.composite(photo, Image.new("RGB", photo.size, (40, 32, 26)), shade.point(lambda v: 255 - v // 3))
    photo = photo.filter(ImageFilter.GaussianBlur(0.6))
    out = io.BytesIO()
    photo.save(out, "JPEG", quality=72, optimize=True)
    save_bytes(OUT / "foto-papel.jpg", out.getvalue())


def perspective_coeffs(dst, src):
    """Coefficients PIL needs to map each point of dst back to src."""
    import numpy as np

    rows = []
    for (x, y), (u, v) in zip(dst, src):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    a = np.array(rows, dtype=float)
    b = np.array(src, dtype=float).reshape(8)
    return list(np.linalg.solve(a, b))


def simple_form(target_title="Contrato de servicios", pages=1, extra=None):
    buf = io.BytesIO()
    c = new_canvas(buf, compress=0)
    for n in range(pages):
        title(c, f"{target_title}" + (f" · página {n + 1}" if pages > 1 else ""))
        c.setFont("Helvetica", 11)
        c.drawString(60, H - 100, "Las partes acuerdan las condiciones de este documento.")
        blank_rows(c, ["Nombre:", "DNI/NIE:", "Fecha:"], H - 170)
        if extra:
            extra(c, n)
        c.showPage()
    c.save()
    return buf.getvalue()


def encrypted():
    base = simple_form("Documento protegido")
    pdf = pikepdf.open(io.BytesIO(base))
    out = io.BytesIO()
    pdf.save(out, encryption=pikepdf.Encryption(user="clipito", owner="clipito-propietario", R=6), static_id=True)
    save_bytes(OUT / "con-contrasena.pdf", out.getvalue())

    pdf = pikepdf.open(io.BytesIO(simple_form("Documento con permisos")))
    allow = pikepdf.Permissions(accessibility=True, extract=False, modify_annotation=False, modify_assembly=False,
                                modify_form=False, modify_other=False, print_lowres=True, print_highres=True)
    out = io.BytesIO()
    pdf.save(out, encryption=pikepdf.Encryption(user="", owner="clipito-propietario", R=4, aes=True, allow=allow),
             static_id=True)
    save_bytes(OUT / "solo-propietario.pdf", out.getvalue())


def damaged():
    """Three damaged files. truncado.pdf ends in the middle of the content of its second page, as an interrupted
    download: pdf.js gives up on it and pdf-lib can still read its objects. xref-roto.pdf has every offset wrong:
    pdf.js rebuilds the table. ilegible.pdf has a PDF header and nothing else that can be read."""
    whole = simple_form("Contrato dañado", pages=2)
    last = whole.rindex(b" 0 obj")
    save_bytes(OUT / "truncado.pdf", whole[:last + 300])
    rnd = random.Random(3)
    save_bytes(OUT / "ilegible.pdf", b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n" + bytes(rnd.randrange(256) for _ in range(600)) + b"\n%%EOF\n")

    def shift(match):
        return f"{int(match.group(1)) + 37:010d} {match.group(2)} n".encode()

    head, _, tail = whole.rpartition(b"xref")
    tail = re.sub(rb"(\d{10}) (\d{5}) n", shift, tail)
    tail = re.sub(rb"startxref\s+\d+", b"startxref\n" + str(len(head) + 99).encode(), tail)
    save_bytes(OUT / "xref-roto.pdf", head + b"xref" + tail)


def pdfa():
    """PDF/A-2b markers: every font embedded, the sRGB output intent and the pdfaid of the XMP metadata."""
    buf = io.BytesIO()
    c = new_canvas(buf)
    title(c, "Certificado de empadronamiento", font="DejaVu")
    c.setFont("DejaVu", 11)
    c.drawString(60, H - 100, "Documento archivado en PDF/A.")
    blank_rows(c, ["Nombre:", "DNI/NIE:", "Fecha:"], H - 170, font="DejaVu")
    c.showPage()
    c.save()
    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    profile = pdf.make_stream(icc)
    profile.N = 3
    pdf.Root.OutputIntents = pikepdf.Array([pikepdf.Dictionary(
        Type=pikepdf.Name.OutputIntent, S=pikepdf.Name.GTS_PDFA1, OutputConditionIdentifier=pikepdf.String("sRGB"),
        Info=pikepdf.String("sRGB IEC61966-2.1"), DestOutputProfile=profile,
    )])
    with pdf.open_metadata(set_pikepdf_as_editor=False) as meta:
        meta["pdfaid:part"] = "2"
        meta["pdfaid:conformance"] = "B"
        meta["dc:title"] = "Certificado de empadronamiento"
        meta["xmp:CreateDate"] = "2026-12-01T12:00:00+01:00"
    out = io.BytesIO()
    pdf.save(out, deterministic_id=True)
    save_bytes(OUT / "pdfa.pdf", out.getvalue())


def long_document():
    buf = io.BytesIO()
    c = new_canvas(buf)
    for n in range(150):
        title(c, f"Condiciones generales · página {n + 1}", size=14)
        c.setFont("Helvetica", 10)
        for k in range(6):
            c.drawString(60, H - 110 - k * 16, f"Cláusula {n * 6 + k + 1}. Texto de la cláusula de este contrato largo.")
        if n == 149:
            blank_rows(c, ["Nombre:", "Fecha:"], H - 260)
            c.drawString(60, H - 360, "Firma:")
        c.showPage()
    c.save()
    save_bytes(OUT / "largo-150.pdf", buf.getvalue())


def rotated():
    """Page 1 turned 90 degrees, page 2 landscape, page 3 turned 180 degrees with a crop box that does not start at 0."""
    buf = io.BytesIO()
    c = new_canvas(buf)
    for n, size in enumerate([A4, landscape(A4), A4]):
        c.setPageSize(size)
        pw, ph = size
        c.setFont("Helvetica-Bold", 18)
        c.drawString(60, ph - 70, f"Página {n + 1}")
        blank_rows(c, ["Nombre:", "Fecha:"], ph - 130, width=pw)
        c.showPage()
    c.save()
    pdf = pikepdf.open(io.BytesIO(buf.getvalue()))
    pdf.pages[0].obj.Rotate = 90
    pdf.pages[2].obj.Rotate = 180
    pdf.pages[2].obj.CropBox = [20, 20, W - 20, H - 20]
    out = io.BytesIO()
    pdf.save(out, deterministic_id=True)
    save_bytes(OUT / "girado-apaisado.pdf", out.getvalue())


def non_latin():
    buf = io.BytesIO()
    c = new_canvas(buf)
    c.setFont("DejaVu", 18)
    c.drawString(60, H - 70, "Заявление о регистрации")
    c.setFont("DejaVu", 12)
    c.drawString(60, H - 100, "Фамилия, имя: Иванова Мария")
    c.setFont("HeiseiKakuGo-W5", 16)
    c.drawString(60, H - 140, "申込書（日本語）")
    c.setFont("HeiseiKakuGo-W5", 12)
    c.drawString(60, H - 165, "氏名：山田 花子")
    blank_rows(c, ["Nombre:", "Fecha:"], H - 230)
    c.showPage()
    c.save()
    save_bytes(OUT / "no-latino.pdf", buf.getvalue())


def signed():
    """A one-page contract with a real PAdES signature made with a self-signed test certificate."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Persona de prueba Clipito")])
    now = datetime.datetime(2026, 12, 1, tzinfo=datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(1061).not_valid_before(now).not_valid_after(now + datetime.timedelta(days=3650))
            .sign(key, hashes.SHA256()))
    tmp = OUT / ".firma-tmp"
    tmp.mkdir(exist_ok=True)
    (tmp / "key.pem").write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                                    serialization.NoEncryption()))
    (tmp / "cert.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    try:
        signer = signers.SimpleSigner.load(str(tmp / "key.pem"), str(tmp / "cert.pem"))
        writer = IncrementalPdfFileWriter(io.BytesIO(simple_form("Contrato firmado")))
        fields.append_signature_field(writer, fields.SigFieldSpec("Firma1", box=(60, 60, 260, 120)))
        out = io.BytesIO()
        signers.sign_pdf(writer, signers.PdfSignatureMetadata(field_name="Firma1", reason="Prueba"), signer=signer, output=out)
        save_bytes(OUT / "firmado.pdf", out.getvalue())
    finally:
        for f in tmp.iterdir():
            f.unlink()
        tmp.rmdir()


def incremental():
    """The original, then an update that changes page 1, then an update that adds page 2. Each one appended to the file."""
    base = simple_form("Acuerdo · versión 1")
    first = io.BytesIO()
    writer = PdfWriter(PdfReader(io.BytesIO(base)), incremental=True)
    page = writer.pages[0]
    extra = io.BytesIO()
    c = new_canvas(extra, compress=0)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(60, H - 300, "Versión 2: añadida la cláusula de protección de datos.")
    c.showPage()
    c.save()
    page.merge_page(PdfReader(extra).pages[0])
    writer.write(first)
    second = io.BytesIO()
    writer = PdfWriter(PdfReader(io.BytesIO(first.getvalue())), incremental=True)
    annex = io.BytesIO()
    c = new_canvas(annex, compress=0)
    title(c, "Anexo · versión 3")
    blank_rows(c, ["Nombre:", "Fecha:"], H - 170)
    c.showPage()
    c.save()
    writer.add_page(PdfReader(annex).pages[0])
    writer.write(second)
    data = second.getvalue()
    assert data.startswith(first.getvalue()) and first.getvalue().startswith(base), "the updates must be appended"
    save_bytes(OUT / "actualizaciones.pdf", data)


if __name__ == "__main__":
    os.environ.setdefault("SOURCE_DATE_EPOCH", "1796122800")
    acroform()
    xfa_dynamic()
    xfa_hybrid()
    scanned()
    phone_photo()
    encrypted()
    damaged()
    pdfa()
    long_document()
    rotated()
    non_latin()
    signed()
    incremental()
