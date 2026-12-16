import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';

/* One test per kind of file of docs/samples/corpus (made by make_corpus.py): it opens without errors in the console and takes
   the path the app promises for it: filled and signed, or the one line that says what is wrong and what to do. */

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: drawing a page for the OCR and the OCR itself are doubles; reading, repairing and writing are real
vi.mock('./pdf/reader.js', async importActual => ({ ...(await importActual()), drawPage: vi.fn(async () => ({ width: 100, height: 100 })) }));
vi.mock('./ocr/index.js', async importActual => ({ ...(await importActual()), findImageText: vi.fn() }));

const CORPUS = resolve(process.cwd(), '../docs/samples/corpus');
const bytesOf = name => new Uint8Array(readFileSync(join(CORPUS, name)));
const fileOf = name => new File([bytesOf(name)], name, { type: name.endsWith('.jpg') ? 'image/jpeg' : 'application/pdf' });
const DETAILS = { name: 'Ana García López', dni: '12345678Z', address: 'Calle Mayor 1, Madrid', email: 'ana@example.com', phone: '600123123', iban: 'ES9121000418450200051332' };
const DAY = new Date(2026, 11, 15);
const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

/* What Tesseract reads on the scanned form and on the photo (they have the same labels), in points of the page. */
const OCR_ITEMS = ['Nombre y apellidos:', 'DNI/NIE:', 'Domicilio:', 'Correo electrónico:', 'Fecha:', 'Firma:']
  .map((str, i) => ({ str, x: 70, y: 650 - i * 62, w: str.length * 6, h: 12, size: 12 }));

let api;
let reader;
let service;
let ocr;
let files;
let strings;
let consoleErrors;

beforeAll(async () => {
  api = await import('./pdf/index.js');
  reader = await import('./pdf/reader.js');
  service = await import('./fill/service.js');
  ocr = await import('./ocr/index.js');
  files = await import('./files/index.js');
  strings = await import('./pdf/strings.js');
});

beforeEach(() => {
  consoleErrors = vi.spyOn(console, 'error');
  ocr.findImageText.mockReset();
  ocr.findImageText.mockResolvedValue({ items: OCR_ITEMS, blurry: false });
});

afterEach(() => {
  expect(consoleErrors).not.toHaveBeenCalled();
  consoleErrors.mockRestore();
});

/* What Rellenar por mí does on each page: reads its text (OCR on an image-only page) and fields, finds its spots and fills them. */
async function fillAll(pages, details = DETAILS) {
  const fills = {};
  for (const page of pages) {
    const items = await api.findPageText(page);
    const fields = (await api.findFormFields(page.src)).filter(f => f.n === page.n);
    const { w, h } = api.pageGeometry(page);
    fills[page.id] = service.fillSpots(service.findSpots({ fields, text: items, size: { w, h }, measure: api.textWidth }), details, [], DAY);
  }
  return { fills, marks: service.toMarks({ pages, fills }, api.textWidth) };
}

/* A signature image where Firmar por mí puts it: the first site found, or low on the last page. */
async function signItems(pages) {
  const { spots } = await api.findSignSpots(pages);
  const site = spots[0] ?? { page: pages.length - 1, x: 50, y: 85 };
  return pages.map((_, k) => (k === site.page ? [{ kind: 'image', x: site.x / 100, y: site.y / 100, w: 0.25, h: 0.06, png: PNG }] : []));
}

/* Fills, signs and writes the document: { bytes, skipped, fills, site } with the page the signature went to. */
async function fillAndSign(pages, details) {
  const { fills, marks } = await fillAll(pages, details);
  const items = await signItems(pages);
  const { bytes, skipped } = await api.buildPdfBytes(pages, { ...marks, items });
  return { bytes, skipped, fills, site: items.findIndex(list => list.length) };
}

const values = fills => Object.values(fills).flat().map(f => f.value).filter(Boolean);
const imagesOn = (doc, k) => doc.getPage(k).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0;

/* Text of each page of a PDF, as pdf.js reads it. */
async function textOf(bytes) {
  const { pdf } = await reader.loadPdf(bytes);
  const out = [];
  for (let n = 0; n < pdf.numPages; n++) out.push((await reader.readText(pdf, n)).map(t => t.str).join(' '));
  return out;
}

/* The written PDF opens without a password, has the signature drawn on its page and the filled values in its text or fields. */
async function expectFilledAndSigned(bytes, { pages, site, fills }) {
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(pages);
  expect(imagesOn(doc, site)).toBeGreaterThan(0);
  const text = (await textOf(bytes)).join(' ');
  const fieldText = doc.getForm().getFields().map(f => f.getText?.() ?? '').join(' ');
  for (const value of values(fills).filter(v => v !== 'X')) expect(`${text} ${fieldText}`).toContain(value);
  return doc;
}

describe('corpus: every kind of PDF opens, fills and signs, or says why not', () => {
  test('AcroForm: text, date and DNI/NIE boxes are filled in their own fields, the signature goes in its field', async () => {
    const r = await api.openPdf(fileOf('formulario-acroform.pdf'));
    expect(r).toMatchObject({ xfa: null, repaired: false, notice: null, signed: false, scanned: false });
    const { bytes, fills, site } = await fillAndSign(r.pages);
    const filled = Object.fromEntries(fills[r.pages[0].id].map(f => [f.name ?? f.key, f.value]));
    expect(filled).toMatchObject({ nombre: DETAILS.name, dni: DETAILS.dni, domicilio: DETAILS.address, correo: DETAILS.email, fecha: '15/12/2026', tipo_dni: 'X' });
    expect(filled).not.toHaveProperty('tipo_nie');
    expect(filled).not.toHaveProperty('tipo_pasaporte');

    const doc = await PDFDocument.load(bytes);
    const form = doc.getForm();
    expect(Object.fromEntries(['nombre', 'dni', 'domicilio', 'correo', 'fecha'].map(n => [n, form.getTextField(n).getText()]))).toEqual({
      nombre: DETAILS.name, dni: DETAILS.dni, domicilio: DETAILS.address, correo: DETAILS.email, fecha: '15/12/2026',
    });
    const boxes = Object.fromEntries(form.getFields().filter(f => f instanceof PDFCheckBox).map(f => [f.getName(), f.isChecked()]));
    expect(boxes).toEqual({ tipo_dni: true, tipo_nie: false, tipo_pasaporte: false });
    expect(site).toBe(0);
    expect(imagesOn(doc, 0)).toBeGreaterThan(0);
    // «Firma:» labels the signature field: one site, the field, so Firmar por mí does not ask where
    expect((await api.findSignSpots(r.pages)).spots.map(s => [s.kind, s.label])).toEqual([['field', 'firma']]);
  });

  test('a NIE ticks the NIE box and leaves the DNI box alone', async () => {
    const r = await api.openPdf(fileOf('formulario-acroform.pdf'));
    const { bytes } = await fillAndSign(r.pages, { ...DETAILS, dni: 'X1234567L' });
    const form = (await PDFDocument.load(bytes)).getForm();
    expect([form.getCheckBox('tipo_dni').isChecked(), form.getCheckBox('tipo_nie').isChecked()]).toEqual([false, true]);
  });

  test('XFA dinámico: opens showing its page and says how to get a PDF that can be filled', async () => {
    const r = await api.openPdf(fileOf('xfa-dinamico.pdf'));
    expect(r).toMatchObject({ xfa: 'dynamic', notice: strings.XFA_DYNAMIC });
    expect(strings.PDF_EN[strings.XFA_DYNAMIC]).toMatch(/print it to PDF/);
    expect((await api.findPageText(r.pages[0])).map(t => t.str).join(' ')).toContain('Espere');
    expect(await api.findFormFields(r.srcId)).toEqual([]);
    const { bytes } = await api.buildPdfBytes(r.pages);
    const doc = await PDFDocument.load(bytes, { preserveXFA: true });
    expect(doc.catalog.has(PDFName.of('NeedsRendering'))).toBe(false);
    expect(doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.has(PDFName.of('XFA')) ?? false).toBe(false);
  });

  test('XFA híbrido: its AcroForm fields are filled and the written PDF has no XFA, without a warning in the console', async () => {
    const warn = vi.spyOn(console, 'warn');
    const r = await api.openPdf(fileOf('xfa-hibrido.pdf'));
    expect(r).toMatchObject({ xfa: 'static', notice: null });
    const { bytes, site } = await fillAndSign(r.pages);
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/XFA/);
    warn.mockRestore();
    const doc = await PDFDocument.load(bytes, { preserveXFA: true });
    expect(doc.getForm().hasXFA()).toBe(false);
    expect(doc.getForm().getTextField('nombre').getText()).toBe(DETAILS.name);
    expect(doc.getForm().getTextField('fecha').getText()).toBe('15/12/2026');
    expect(imagesOn(doc, site)).toBeGreaterThan(0);
  });

  test('escaneado: an image-only page is read with OCR when filling, and the values are written in its blanks', async () => {
    const r = await api.openPdf(fileOf('escaneado.pdf'));
    expect(r).toMatchObject({ scanned: true, notice: null });
    const written = await fillAndSign(r.pages);
    expect(ocr.findImageText).toHaveBeenCalledTimes(1); // filling and signing share one reading
    expect((await api.findSignSpots(r.pages)).spots.map(s => [s.label, s.align])).toEqual([['Firma:', 'start']]);
    expect(values(written.fills)).toEqual(expect.arrayContaining([DETAILS.name, DETAILS.dni, DETAILS.address, DETAILS.email, '15/12/2026']));
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('foto de papel: the photo becomes one page, is read with OCR, filled and signed', async () => {
    const r = await api.openPdf(fileOf('foto-papel.jpg'));
    expect(r).toMatchObject({ name: 'foto-papel', scanned: true, notice: null });
    const written = await fillAndSign(r.pages);
    expect(ocr.findImageText).toHaveBeenCalledTimes(1); // filling and signing share one reading
    expect((await api.findSignSpots(r.pages)).spots.map(s => [s.label, s.align])).toEqual([['Firma:', 'start']]);
    expect(values(written.fills)).toContain(DETAILS.name);
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('con contraseña: asks for it, asks again when it is wrong and opens with the right one; the written PDF has none', async () => {
    const answers = ['mal', 'clipito'];
    const asked = [];
    const r = await api.openPdf(fileOf('con-contrasena.pdf'), { askPassword: async reason => { asked.push(reason); return answers.shift(); } });
    expect(asked).toEqual(['needed', 'incorrect']);
    const written = await fillAndSign(r.pages);
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('con contraseña: cancelling opens nothing and repairs nothing', async () => {
    const before = (await files.listFiles()).length;
    await expect(api.openPdf(fileOf('con-contrasena.pdf'), { askPassword: async () => null })).rejects.toMatchObject({ code: api.PASSWORD_CANCELLED });
    expect((await files.listFiles()).length).toBe(before);
  });

  test('solo propietario: opens without asking, and the filled and signed PDF opens without a password', async () => {
    const askPassword = vi.fn();
    const r = await api.openPdf(fileOf('solo-propietario.pdf'), { askPassword });
    expect(askPassword).not.toHaveBeenCalled();
    expect(r.notice).toBeNull();
    const written = await fillAndSign(r.pages);
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('truncado: pdf.js cannot open it, pdf-lib repairs it, the app says so and keeps the repaired copy', async () => {
    const original = bytesOf('truncado.pdf');
    await expect(reader.loadPdf(original.slice(), {}).then(l => l.repaired)).resolves.toBe(true);
    const r = await api.openPdf(fileOf('truncado.pdf'));
    expect(r).toMatchObject({ repaired: true, notice: strings.REPAIRED });
    expect(r.pages).toHaveLength(2);
    const kept = await files.findSource(r.srcId);
    expect(kept.bytes.length).not.toBe(original.length);
    expect((await reader.loadPdf(kept.bytes)).repaired).toBe(false);
    const written = await fillAndSign(r.pages);
    expect((await textOf(written.bytes))[0]).toContain('Contrato dañado');
    await expectFilledAndSigned(written.bytes, { pages: 2, ...written });
  });

  test('xref roto: pdf.js rebuilds the table, so it opens as it is, fills and signs', async () => {
    const r = await api.openPdf(fileOf('xref-roto.pdf'));
    expect(r).toMatchObject({ repaired: false, notice: null });
    const written = await fillAndSign(r.pages);
    await expectFilledAndSigned(written.bytes, { pages: 2, ...written });
  });

  test('ilegible: cannot be opened nor repaired; the app says it is damaged and to ask for another copy, and saves nothing', async () => {
    const before = (await files.listFiles()).length;
    const error = await api.openPdf(fileOf('ilegible.pdf')).catch(e => e);
    expect(error).toMatchObject({ code: api.DAMAGED });
    expect(error.cause).toBeInstanceOf(Error);
    expect((await files.listFiles()).length).toBe(before);
    expect(strings.DAMAGED_OPEN).toMatch(/dañado.*otra copia/);
    expect(strings.PDF_EN[strings.DAMAGED_OPEN]).toMatch(/another copy/);
  });

  test('PDF/A: filled and signed, and the written PDF keeps its output intent and XMP', async () => {
    const r = await api.openPdf(fileOf('pdfa.pdf'));
    const written = await fillAndSign(r.pages);
    const doc = await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
    expect(doc.catalog.lookupMaybe(PDFName.of('OutputIntents'), PDFArray)?.size()).toBe(1);
    expect(doc.catalog.has(PDFName.of('Metadata'))).toBe(true);
  });

  test('largo: 150 pages open in a moment and the last page fills and signs', async () => {
    const t0 = performance.now();
    const r = await api.openPdf(fileOf('largo-150.pdf'));
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(r.pages).toHaveLength(150);
    const last = [r.pages[149]];
    const written = await fillAndSign(last);
    expect(values(written.fills)).toEqual(expect.arrayContaining([DETAILS.name, '15/12/2026']));
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('girado y apaisado: each page keeps its size and giro, and the fill lands next to its label, also with an offset box', async () => {
    const r = await api.openPdf(fileOf('girado-apaisado.pdf'));
    expect(r.pages.map(p => api.pageSize(p))).toEqual([
      { w: 841.8898, h: 595.2756 }, { w: 841.8898, h: 595.2756 }, { w: 555.2756, h: 801.8898 },
    ].map(s => ({ w: expect.closeTo(s.w, 2), h: expect.closeTo(s.h, 2) })));
    // the text of page 3 is read from the corner of its crop box, which starts at 20, 20
    const label = (await api.findPageText(r.pages[2])).find(t => t.str.startsWith('Nombre:'));
    expect(label.x).toBeCloseTo(40, 0);
    const written = await fillAndSign(r.pages);
    const doc = await expectFilledAndSigned(written.bytes, { pages: 3, ...written });
    expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([90, 0, 180]);
    const { pdf } = await reader.loadPdf(written.bytes);
    const items = await reader.readText(pdf, 2);
    const name = items.find(t => t.str === DETAILS.name);
    const nombre = items.find(t => t.str.startsWith('Nombre:'));
    expect(name.y).toBeCloseTo(nombre.y, 0);
    expect(name.x).toBeGreaterThan(nombre.x);
  });

  test('no latino: Cyrillic text is read, and a name the PDF font cannot write is counted as skipped', async () => {
    const r = await api.openPdf(fileOf('no-latino.pdf'));
    expect((await api.findPageText(r.pages[0])).map(t => t.str).join(' ')).toContain('Заявление');
    const latin = await fillAndSign(r.pages);
    expect(latin.skipped).toBe(0);
    await expectFilledAndSigned(latin.bytes, { pages: 1, ...latin });
    const cyrillic = await fillAndSign(r.pages, { ...DETAILS, name: 'Мария Иванова' });
    expect(cyrillic.skipped).toBeGreaterThan(0);
  });

  test('firmado: the app knows it has a digital signature (it warns before changing it), and it can still be filled and signed', async () => {
    const r = await api.openPdf(fileOf('firmado.pdf'));
    expect(r).toMatchObject({ signed: true, notice: null });
    const written = await fillAndSign(r.pages);
    await expectFilledAndSigned(written.bytes, { pages: 1, ...written });
  });

  test('actualizaciones: the last version of each page is shown and written', async () => {
    const r = await api.openPdf(fileOf('actualizaciones.pdf'));
    expect(r.pages).toHaveLength(2);
    const before = [await api.findPageText(r.pages[0]), await api.findPageText(r.pages[1])].map(items => items.map(t => t.str).join(' '));
    expect(before[0]).toContain('Versión 2');
    expect(before[1]).toContain('Anexo');
    const written = await fillAndSign(r.pages);
    const after = await textOf(written.bytes);
    expect(after[0]).toContain('Versión 2');
    expect(after[1]).toContain('Anexo');
    await expectFilledAndSigned(written.bytes, { pages: 2, ...written });
  });
});
