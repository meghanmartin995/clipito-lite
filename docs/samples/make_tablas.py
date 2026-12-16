"""Makes two fictitious host documents in docs/samples whose blanks are table cells, labelled boxes and titled blocks,
as the Pages and Word documents of holiday and seasonal rentals have them. Every name, ID and address is made up.

- reserva-corta-ficticia.docx / .pdf: a short-stay booking. A table of the host's data (filled in), a table «Ficha particular»
  with a shaded label column and an empty value column, and two signature lines.
- alquiler-temporada-ficticio.docx / .pdf: a seasonal let. The landlord's data printed in the text, a bordered box with
  «ARRENDATARIO/A: Nombre y apellidos:», «DNI/NIE/pasaporte:», «Domicilio habitual:» and «Email:», titled blocks in bold
  ending in «:» with empty space under them, and two signature lines.

The PDFs are converted by Gotenberg, as the app's /api/convert does. Run from the repository root, with Gotenberg up
(docker compose up -d gotenberg) and python-docx in a virtual environment:

    python3 -m venv /tmp/tablas && /tmp/tablas/bin/pip install python-docx
    /tmp/tablas/bin/python docs/samples/make_tablas.py
"""

import os
import urllib.request
import uuid
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

HERE = Path(__file__).resolve().parent
GOTENBERG = os.environ.get("GOTENBERG_URL", "http://127.0.0.1:3000")
NAVY = RGBColor(0x1F, 0x3A, 0x5F)
SHADE = "DCE8F5"
BORDER = "B7C4D4"


def base_document():
    doc = Document()
    for section in doc.sections:
        section.page_width, section.page_height = Cm(21), Cm(29.7)
        section.left_margin = section.right_margin = Cm(2)
        section.top_margin = section.bottom_margin = Cm(2)
    style = doc.styles["Normal"]
    style.font.name = "Times New Roman"
    style.font.size = Pt(10)
    style.paragraph_format.space_after = Pt(4)
    return doc


def heading(doc, text, size=14):
    p = doc.add_paragraph()
    run = p.add_run(text)
    run.bold = True
    run.font.size = Pt(size)
    run.font.color.rgb = NAVY
    p.paragraph_format.space_before = Pt(8)
    return p


def para(doc, *parts, justify=True):
    """parts: text, or (text, True) for bold."""
    p = doc.add_paragraph()
    for part in parts:
        text, bold = part if isinstance(part, tuple) else (part, False)
        p.add_run(text).bold = bold
    if justify:
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    return p


def set_borders(table, inside=True):
    tbl_pr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        visible = inside or edge in ("top", "left", "bottom", "right")
        el.set(qn("w:val"), "single" if visible else "nil")
        el.set(qn("w:sz"), "4")
        el.set(qn("w:color"), BORDER)
        borders.append(el)
    tbl_pr.append(borders)


def shade(cell, color=SHADE):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), color)
    tc_pr.append(shd)


def row_height(row, cm):
    tr_pr = row._tr.get_or_add_trPr()
    h = OxmlElement("w:trHeight")
    h.set(qn("w:val"), str(int(cm * 567)))
    h.set(qn("w:hRule"), "atLeast")
    tr_pr.append(h)


def label_cell(cell, label, hint=""):
    p = cell.paragraphs[0]
    p.add_run(label).bold = True
    if hint:
        p.add_run(f" {hint}")


def data_table(doc, rows):
    """rows: (label, hint, value, height in cm)."""
    table = doc.add_table(rows=len(rows), cols=2)
    set_borders(table)
    for row, (label, hint, value, height) in zip(table.rows, rows):
        row.cells[0].width, row.cells[1].width = Cm(8.5), Cm(8.5)
        label_cell(row.cells[0], label, hint)
        shade(row.cells[0])
        if value:
            row.cells[1].paragraphs[0].add_run(value)
        row_height(row, height)
    doc.add_paragraph()
    return table


def signatures(doc, left, right):
    doc.add_paragraph()
    table = doc.add_table(rows=1, cols=2)
    for cell, role in zip(table.rows[0].cells, (left, right)):
        cell.paragraphs[0].add_run(role)
        for _ in range(3):
            cell.add_paragraph()  # room to sign between the role and its line
        cell.add_paragraph("_" * 30)


def reserva():
    doc = base_document()
    title = doc.add_paragraph()
    run = title.add_run("DOCUMENTO DE RESERVA Y CONDICIONES")
    run.bold, run.font.size, run.font.color.rgb = True, Pt(18), NAVY
    heading(doc, "ALOJAMIENTO DE CORTA DURACIÓN", 12)
    para(doc, ("Gracias por interesarte en nuestro apartamento de la sierra. ", True),
         "Este documento recoge los datos de la estancia, el precio, la forma de pago y las condiciones de reserva. "
         "Para evitar dudas, deben completarse los campos de la ficha particular antes de confirmar la reserva.")
    para(doc, "1. DATOS DE LA PERSONA TITULAR Y DEL APARTAMENTO")
    data_table(doc, [
        ("Titular / explotador", "", "Lucía Ferrer Gómez", 0.8),
        ("Teléfono de contacto", "", "611 222 333", 0.8),
        ("Correo electrónico", "", "lucia.ferrer@example.com", 0.8),
        ("Dirección del alojamiento", "", "Calle del Pinar 7, apartamento 12, 28470 Cercedilla (Madrid)", 1.1),
    ])
    heading(doc, "2. FICHA PARTICULAR DE LA RESERVA")
    data_table(doc, [
        ("Huésped principal (nombre y apellidos)", "", "", 1.2),
        ("Documento identificativo (DNI / NIE / pasaporte)", "", "", 1.2),
        ("Domicilio habitual y procedencia", "", "", 1.6),
        ("Correo electrónico", "", "", 0.8),
        ("Teléfono", "", "", 0.8),
        ("Número total de huéspedes adultos y menores (xA + xM = xT)", "", "", 0.8),
        ("Capacidad máxima autorizada", "", "6 personas (no podrá superarse)", 0.8),
        ("Entrada", "(dd / mm / aaaa  a partir de las xx:xx h)", "", 0.8),
        ("Salida", "(dd / mm / aaaa  antes de las xx:xx h)", "", 0.8),
        ("Número de noches", "", "", 0.8),
        ("Precio por noche", "(€)", "", 0.8),
        ("Precio total de la estancia", "(€)", "", 0.8),
        ("Fecha límite para recibir el pago", "(dd / mm / aaaa)", "", 0.8),
        ("Depósito de daños", "(€)", "", 0.8),
    ])
    heading(doc, "3. OBJETO DE LA RESERVA")
    para(doc, "La titular reserva para el huésped el uso temporal del apartamento completo situado en la dirección indicada, "
              "durante las fechas especificadas en la ficha particular.")
    doc.add_paragraph()
    signatures(doc, "Fdo. La titular", "Fdo. El huésped")
    return doc


def alquiler():
    doc = base_document()
    title = doc.add_paragraph()
    run = title.add_run("ARRENDAMIENTO DE VIVIENDA TEMPORAL")
    run.bold, run.font.size = True, Pt(18)
    para(doc, "En Cercedilla (Madrid), a 15 de octubre de 2026.")
    heading(doc, "REUNIDOS")
    para(doc, "De una parte, Lucía Ferrer Gómez, con DNI 11111111H, en adelante, el ARRENDADOR.")
    para(doc, "Domicilio a efectos de notificaciones: Calle Mayor 1, 2.º B, 28013 Madrid.")
    para(doc, "Correo electrónico: lucia.ferrer@example.com · Teléfono: 611 222 333.")
    para(doc, "Y de otra parte, la persona que se identifica a continuación, mayor de edad, en adelante, el ARRENDATARIO:")
    box = doc.add_table(rows=1, cols=2)
    set_borders(box, inside=False)
    left, right = box.rows[0].cells
    left.paragraphs[0].add_run("ARRENDATARIO/A: Nombre y apellidos:")
    left.add_paragraph("Domicilio habitual:")
    right.paragraphs[0].add_run("DNI/NIE/pasaporte:")
    right.add_paragraph("Email:")
    for cell in (left, right):
        for p in cell.paragraphs:
            p.runs[0].font.size = Pt(9)
            p.paragraph_format.space_after = Pt(2)
    doc.add_paragraph()
    para(doc, "Ambas partes se reconocen capacidad legal suficiente para celebrar este contrato y, a tal efecto,")
    heading(doc, "EXPONEN")
    para(doc, "I. Que el ARRENDADOR es propietario de la vivienda situada en Calle del Pinar 7, apartamento 12, 28470 Cercedilla (Madrid).")
    para(doc, "II. Que las partes declaran que la finalidad y causa de la temporalidad son las que se describen a continuación.")
    for block in ("Domicilio habitual de cada ARRENDATARIO y municipio de residencia:",
                  "Causa concreta del desplazamiento temporal y relación con la estancia en la sierra:",
                  "Documentos acreditativos que se adjuntan (si procede):"):
        para(doc, (block, True), justify=False)
        doc.add_paragraph()
        doc.add_paragraph()
    para(doc, "En virtud de lo anterior, las partes acuerdan las siguientes cláusulas:")
    heading(doc, "PRIMERA. Objeto y alcance del arrendamiento")
    para(doc, "1.1. ", ("Vivienda completa. ", True), "El ARRENDADOR arrienda al ARRENDATARIO la totalidad de la vivienda identificada "
              "en el apartado EXPONEN, para su uso exclusivo durante la vigencia del contrato.")
    doc.add_paragraph()
    signatures(doc, "Fdo. El ARRENDADOR", "Fdo. El ARRENDATARIO")
    return doc


def convert(docx_path, pdf_path):
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{docx_path.name}\"\r\n"
            "Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n").encode()
    body += docx_path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    request = urllib.request.Request(f"{GOTENBERG}/forms/libreoffice/convert", data=body,
                                     headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(request, timeout=60) as response:
        pdf_path.write_bytes(response.read())


def main():
    for name, make in (("reserva-corta-ficticia", reserva), ("alquiler-temporada-ficticio", alquiler)):
        docx_path = HERE / f"{name}.docx"
        make().save(docx_path)
        convert(docx_path, HERE / f"{name}.pdf")
        print(f"{name}.pdf")


if __name__ == "__main__":
    main()
