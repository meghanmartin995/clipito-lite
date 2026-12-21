import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PDFDocument, PDFDict, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import { buildPdf, AI_DESCRIPTION, AI_XMP_NS } from './writer.js';
import { vi } from 'vitest';
import '../test-support/test-env.js';
import { makePdf, readFields, pageSizes } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

const pg = (src, n, rot = 0) => ({ id: `${src}:${n}`, src, n, rot });
const fixture = name => new Uint8Array(readFileSync(resolve(process.cwd(), `src/pdf/__fixtures__/${name}`)));

/* Every object stored in the file, object streams included: { dict, text }, text being the decoded stream (latin1). */
async function objectsOf(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context.enumerateIndirectObjects().map(([, obj]) => {
    let text = '';
    if (obj instanceof PDFRawStream) {
      try { text = new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()); } catch { /* an undecodable stream has no text */ }
    }
    return { dict: obj instanceof PDFDict ? obj : obj?.dict, text };
  });
}
const pageObjects = objects => objects.filter(o => o.dict instanceof PDFDict && o.dict.get(PDFName.of('Type')) === PDFName.of('Page'));
const hex = text => [...text].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
/* pdf-lib writes the text of a page as a hex string; a text counts whether it is plain or in hex. */
const mentions = (objects, text) => objects.some(o => o.text.includes(text) || o.text.toLowerCase().includes(hex(text)));

describe('writer', () => {
  test('keeps order, rotation and form fields', async () => {
    const bytes = await makePdf({ pages: 3, size: [300, 400], fields: [{ name: 'nombre', page: 0, value: 'Ana' }, { name: 'ciudad', page: 1, value: 'Lugo' }] });
    // moves page 3 first, rotates page 2, keeps page 1
    const out = await buildPdf([pg('a', 2), pg('a', 1, 90), pg('a', 0)], { a: { bytes } });
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(3);
    expect((await pageSizes(out)).map(s => s.rot)).toEqual([0, 90, 0]);
    expect(await readFields(out)).toEqual([
      { name: 'ciudad', type: 'PDFTextField', value: 'Lugo' },
      { name: 'nombre', type: 'PDFTextField', value: 'Ana' },
    ]);
  });

  test('page order follows the list', async () => {
    const a = await makePdf({ pages: 3, size: [300, 400] });
    const out = await buildPdf([pg('a', 2), pg('a', 0)], { a: { bytes: a } });
    expect((await pageSizes(out)).map(s => s.w)).toEqual([320, 300]);
  });

  test('adds the given rotation to the rotation the page already has', async () => {
    const bytes = await makePdf({ pages: 1 });
    const once = await buildPdf([pg('a', 0, 90)], { a: { bytes } });
    const twice = await buildPdf([pg('b', 0, 270)], { b: { bytes: once } });
    expect((await pageSizes(twice))[0].rot).toBe(0);
  });

  test('drops fields that only lived on removed pages', async () => {
    const bytes = await makePdf({ pages: 2, fields: [{ name: 'uno', page: 0, value: 'x' }, { name: 'dos', page: 1, value: 'y' }] });
    const out = await buildPdf([pg('a', 0)], { a: { bytes } });
    expect((await readFields(out)).map(f => f.name)).toEqual(['uno']);
  });

  test('adds pages from another pdf with its fields', async () => {
    const a = await makePdf({ pages: 2, fields: [{ name: 'alfa', page: 0, value: 'A' }] });
    const b = await makePdf({ pages: 3, fields: [{ name: 'beta', page: 2, value: 'B' }] });
    const out = await buildPdf([pg('a', 0), pg('a', 1), pg('b', 0), pg('b', 1), pg('b', 2)], { a: { bytes: a }, b: { bytes: b } });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(5);
    expect(await readFields(out)).toEqual([
      { name: 'alfa', type: 'PDFTextField', value: 'A' },
      { name: 'beta', type: 'PDFTextField', value: 'B' },
    ]);
  });

  test('renames a clashing field', async () => {
    const a = await makePdf({ pages: 1, fields: [{ name: 'dato', page: 0, value: 'uno' }] });
    const b = await makePdf({ pages: 1, fields: [{ name: 'dato', page: 0, value: 'dos' }] });
    const out = await buildPdf([pg('a', 0), pg('b', 0)], { a: { bytes: a }, b: { bytes: b } });
    const fields = await readFields(out);
    expect(fields).toHaveLength(2);
    expect(new Set(fields.map(f => f.name)).size).toBe(2);
    expect(fields.map(f => f.value).sort()).toEqual(['dos', 'uno']);
    expect(fields.map(f => f.name)).toContain('dato');
    expect(fields.find(f => f.value === 'dos').name).toMatch(/^dato.+/);
  });

  test('builds from an encrypted source with its password', async () => {
    const bytes = await makePdf({ pages: 2, password: 'clave' });
    const out = await buildPdf([pg('a', 1), pg('a', 0)], { a: { bytes, password: 'clave' } });
    expect(out.length).toBeGreaterThan(0);
  });

  test('download of an encrypted original has no Encrypt', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'src/pdf/__fixtures__/con-contrasena.pdf')));
    const password = 'abrir123';
    const before = await PDFDocument.load(bytes, { password });
    const names = before.getForm().getFields().map(f => f.getName()).sort();
    const out = await buildPdf([pg('a', 1, 90), pg('a', 0)], { a: { bytes, password } });
    expect(new TextDecoder('latin1').decode(out)).not.toContain('/Encrypt');
    const doc = await PDFDocument.load(out); // no password, no ignoreEncryption
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields().map(f => f.getName()).sort()).toEqual(names);
    expect((await pageSizes(out)).map(s => s.rot)).toEqual([90, 0]);
  });

  test('writes a pdf that only has an owner password', async () => {
    const bytes = fixture('solo-propietario.pdf');
    for (const password of ['', undefined]) {
      const out = await buildPdf([pg('a', 1), pg('a', 0)], { a: { bytes, password } }, { fields: { a: { nombre: 'Ana Pérez' } } });
      expect(new TextDecoder('latin1').decode(out)).not.toContain('/Encrypt');
      expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
      expect(await readFields(out)).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana Pérez' }]);
    }
  });

  test('does not change the source bytes', async () => {
    const bytes = await makePdf({ pages: 2 });
    const copy = bytes.slice();
    await buildPdf([pg('a', 1, 90)], { a: { bytes } });
    expect(bytes).toEqual(copy);
  });
});

describe('writer: removed pages', () => {
  test('a removed page leaves no page object or content in the file', async () => {
    const bytes = await makePdf({ pages: 3, label: 'HOJA', lines: [{ text: 'IBAN ES9121000418450200051332', page: 1, x: 20, y: 100 }] });
    const before = await objectsOf(bytes);
    expect(pageObjects(before)).toHaveLength(3);
    expect(mentions(before, 'ES9121000418450200051332')).toBe(true);
    const after = await objectsOf(await buildPdf([pg('a', 0), pg('a', 2)], { a: { bytes } }));
    expect(pageObjects(after)).toHaveLength(2);
    expect(mentions(after, 'ES9121000418450200051332')).toBe(false);
    expect(mentions(after, 'HOJA2')).toBe(false);
    expect(mentions(after, 'HOJA1')).toBe(true);
    expect(mentions(after, 'HOJA3')).toBe(true);
  });

  test('a page removed from an encrypted original is not left decrypted in the file', async () => {
    const bytes = await makePdf({ pages: 2, label: 'HOJA', password: 'clave' });
    const after = await objectsOf(await buildPdf([pg('a', 0)], { a: { bytes, password: 'clave' } }));
    expect(pageObjects(after)).toHaveLength(1);
    expect(mentions(after, 'HOJA1')).toBe(true);
    expect(mentions(after, 'HOJA2')).toBe(false);
  });

  test('a page reached only through a shared field, a link or the open action is left out', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const [p0, p1] = [doc.addPage([300, 400]), doc.addPage([310, 400])];
    p0.drawText('HOJA1', { x: 20, y: 360, size: 24, font });
    p1.drawText('HOJA2', { x: 20, y: 360, size: 24, font });
    const field = doc.getForm().createTextField('compartido');
    field.setText('Ana');
    field.addToPage(p0, { x: 20, y: 100, width: 150, height: 20 });
    field.addToPage(p1, { x: 20, y: 100, width: 150, height: 20 });
    p0.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 20, 120, 40], Dest: [p1.ref, 'Fit'] })));
    doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj([p1.ref, 'Fit']));
    const out = await buildPdf([pg('a', 0)], { a: { bytes: await doc.save() } });
    const after = await objectsOf(out);
    expect(pageObjects(after)).toHaveLength(1);
    expect(mentions(after, 'HOJA2')).toBe(false);
    expect(await readFields(out)).toEqual([{ name: 'compartido', type: 'PDFTextField', value: 'Ana' }]);
    const { loadPdf } = await import('./reader.js');
    expect((await loadPdf(out, {})).pageCount).toBe(1);
  });

  test('a repeated page and a page of another file stay; the other pages of that file do not come along', async () => {
    const a = await makePdf({ pages: 2, label: 'ALFA' });
    const b = await makePdf({ pages: 3, label: 'BETA' });
    const after = await objectsOf(await buildPdf([pg('a', 0), pg('b', 1), pg('a', 0)], { a: { bytes: a }, b: { bytes: b } }));
    expect(pageObjects(after)).toHaveLength(3);
    expect(mentions(after, 'ALFA1')).toBe(true);
    expect(mentions(after, 'BETA2')).toBe(true);
    for (const gone of ['ALFA2', 'BETA1', 'BETA3']) expect(mentions(after, gone)).toBe(false);
  });
});

/* Info entries and XMP packet of a written file. */
async function metadataOf(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const info = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict);
  const text = key => info?.lookup(PDFName.of(key))?.decodeText?.() ?? null;
  const stream = doc.catalog.lookup(PDFName.of('Metadata'));
  const xmp = stream instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(stream).decode()) : '';
  return { assisted: text('ClipitoAIAssisted'), model: text('ClipitoAIModel'), description: text('ClipitoAIDescription'), xmp };
}

describe('writer: AI mark (AI Act art. 50.2)', () => {
  test('a file changed with AI carries the mark in its Info and its XMP', async () => {
    const bytes = await makePdf({ pages: 1, fields: [{ name: 'nombre', page: 0, value: '' }] });
    const out = await buildPdf([pg('a', 0)], { a: { bytes } }, { fields: { a: { nombre: 'Ana' } } }, {}, { ai: { model: 'claude-haiku-5-5' } });
    const meta = await metadataOf(out);
    expect(meta).toMatchObject({ assisted: 'true', model: 'claude-haiku-5-5', description: AI_DESCRIPTION });
    expect(meta.xmp).toContain(`xmlns:clipito="${AI_XMP_NS}"`);
    expect(meta.xmp).toContain('<clipito:aiAssisted>true</clipito:aiAssisted>');
    expect(meta.xmp).toContain('<clipito:aiModel>claude-haiku-5-5</clipito:aiModel>');
    expect(meta.xmp).toContain('digitalsourcetype/compositeWithTrainedAlgorithmicMedia');
    expect(new DOMParser().parseFromString(meta.xmp.replace(/^<\?xpacket[^>]*\?>/, '').replace(/<\?xpacket[^>]*\?>$/, ''), 'application/xml').querySelector('parsererror')).toBeNull();
    expect(await readFields(out)).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana' }]);
  });

  test('a file without AI changes has no mark', async () => {
    const meta = await metadataOf(await buildPdf([pg('a', 0)], { a: { bytes: await makePdf({ pages: 1 }) } }, { fields: {} }));
    expect(meta).toMatchObject({ assisted: null, model: null });
    expect(meta.xmp).not.toContain('clipito');
  });

  test('keeps the XMP the file had and replaces an earlier Clipito mark', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 400]);
    const xmp = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:format>application/pdf</dc:format></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.flateStream(xmp, { Type: 'Metadata', Subtype: 'XML' })));
    const once = await buildPdf([pg('a', 0)], { a: { bytes: await doc.save() } }, undefined, {}, { ai: { model: 'qwen2.5:1.5b' } });
    const twice = await buildPdf([pg('b', 0)], { b: { bytes: once } }, undefined, {}, { ai: { model: 'claude-haiku-5-5' } });
    const meta = await metadataOf(twice);
    expect(meta.xmp).toContain('<dc:format>application/pdf</dc:format>');
    expect(meta.xmp.match(/xmlns:clipito=/g)).toHaveLength(1);
    expect(meta.xmp).toContain('<clipito:aiModel>claude-haiku-5-5</clipito:aiModel>');
    expect(meta.model).toBe('claude-haiku-5-5');
    const objects = await objectsOf(twice);
    expect(objects.filter(o => o.dict?.get(PDFName.of('Type')) === PDFName.of('Metadata'))).toHaveLength(1);
  });

  test('a file written again without AI keeps the mark it already had', async () => {
    const marked = await buildPdf([pg('a', 0)], { a: { bytes: await makePdf({ pages: 1 }) } }, undefined, {}, { ai: { model: 'm' } });
    expect((await metadataOf(await buildPdf([pg('b', 0)], { b: { bytes: marked } }))).assisted).toBe('true');
  });
});

describe('writer marks', () => {
  const textOf = async bytes => {
    const { loadPdf, readText } = await import('./reader.js');
    const { pdf } = await loadPdf(bytes, {});
    return (await readText(pdf, 0)).map(i => i.str).join(' ');
  };

  test('puts field values in the downloaded form', async () => {
    const bytes = await makePdf({ pages: 1, fields: [{ name: 'nombre', page: 0, value: '' }] });
    const out = await buildPdf([pg('a', 0)], { a: { bytes } }, { fields: { a: { nombre: 'Ana López' } } });
    expect(await readFields(out)).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana López' }]);
  });

  /* A form with one text field of 150 × 20 pt and a fixed 12 pt font (multiline when asked); the written widget's /DA size. */
  const sizedForm = async ({ multiline = false, size = 12 } = {}) => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([300, 400]);
    const field = doc.getForm().createTextField('domicilio');
    if (multiline) field.enableMultiline();
    field.addToPage(page, { x: 20, y: 100, width: 150, height: 20 });
    field.setFontSize(size);
    return doc.save();
  };
  const fieldSize = async bytes => {
    const doc = await PDFDocument.load(bytes);
    const field = doc.getForm().getTextField('domicilio');
    const da = field.acroField.getWidgets()[0].getDefaultAppearance() ?? field.acroField.getDefaultAppearance();
    return { size: Number(/(\d*\.?\d+)\s+Tf/.exec(da)[1]), text: field.getText(), font: await doc.embedFont(StandardFonts.Helvetica) };
  };
  const LONG = 'Calle de la Reina Mercedes de las Nieves y del Valle de los Gnomos 123, 47008 Valladolid';
  const MEDIUM = 'Calle de la Reina Mercedes 123, 47008 Valladolid';

  test('a long value in a one-line field gets the font size that fits, whole', async () => {
    const out = await buildPdf([pg('a', 0)], { a: { bytes: await sizedForm() } }, { fields: { a: { domicilio: MEDIUM } } });
    const { size, text, font } = await fieldSize(out);
    expect(text).toBe(MEDIUM);
    expect(size).toBeLessThan(12);
    expect(size).toBeGreaterThan(4);
    expect(font.widthOfTextAtSize(MEDIUM, size)).toBeLessThanOrEqual(150 - 4);
    // one too long even for that goes down to 4 pt, the smallest size, as a viewer's automatic size
    const longest = await buildPdf([pg('a', 0)], { a: { bytes: await sizedForm() } }, { fields: { a: { domicilio: LONG } } });
    expect((await fieldSize(longest)).size).toBe(4);
  });

  test('a value that fits, a field of several lines and an automatic size keep their size', async () => {
    const short = await buildPdf([pg('a', 0)], { a: { bytes: await sizedForm() } }, { fields: { a: { domicilio: 'Calle Mayor 1' } } });
    expect((await fieldSize(short)).size).toBe(12);
    const lines = await buildPdf([pg('a', 0)], { a: { bytes: await sizedForm({ multiline: true }) } }, { fields: { a: { domicilio: LONG } } });
    expect((await fieldSize(lines)).size).toBe(12);
    const auto = await buildPdf([pg('a', 0)], { a: { bytes: await sizedForm({ size: 0 }) } }, { fields: { a: { domicilio: LONG } } });
    expect((await fieldSize(auto)).text).toBe(LONG);
  });

  test('fields of two files are written with a font of their own file', async () => {
    const a = await makePdf({ pages: 1, fields: [{ name: 'nombre', page: 0, value: '' }] });
    const b = await makePdf({ pages: 1, fields: [{ name: 'dni', page: 0, value: '' }] });
    const out = await buildPdf([pg('a', 0), pg('b', 0)], { a: { bytes: a }, b: { bytes: b } }, { fields: { a: { nombre: 'Ana' }, b: { dni: '12345678Z' } } });
    const doc = await PDFDocument.load(out);
    const fonts = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      const dict = obj?.dict;
      if (!(dict instanceof PDFDict) || dict.get(PDFName.of('Subtype')) !== PDFName.of('Form')) continue;
      const used = dict.lookupMaybe(PDFName.of('Resources'), PDFDict)?.lookupMaybe(PDFName.of('Font'), PDFDict);
      for (const [, ref] of used?.entries() ?? []) fonts.push(doc.context.lookup(ref));
    }
    expect(fonts.length).toBeGreaterThanOrEqual(2);
    for (const font of fonts) expect(font?.get(PDFName.of('Type'))).toBe(PDFName.of('Font'));
    expect(await readFields(out)).toEqual([
      { name: 'dni', type: 'PDFTextField', value: '12345678Z' },
      { name: 'nombre', type: 'PDFTextField', value: 'Ana' },
    ]);
  });

  test('a repeated page keeps its own copy of the value', async () => {
    const bytes = await makePdf({ pages: 1, fields: [{ name: 'nombre', page: 0, value: '' }] });
    const out = await buildPdf([pg('a', 0), pg('a', 0)], { a: { bytes } }, { fields: { a: { nombre: 'Ana' } } });
    const fields = await readFields(out);
    expect(fields).toHaveLength(2);
    expect(fields.every(f => f.value === 'Ana')).toBe(true);
  });

  test('draws text and a cover on the page, and counts what it cannot write', async () => {
    const bytes = await makePdf({ pages: 1, label: 'Q' });
    const report = {};
    const marks = { pages: { 'a:0': [{ kind: 'cover', x: 10, y: 10, w: 50, h: 20 }, { kind: 'text', x: 40, y: 200, size: 12, text: 'Hola ✓ Ana' }] } };
    const out = await buildPdf([pg('a', 0)], { a: { bytes } }, marks, report);
    expect(report.skipped).toBe(1);
    expect(await textOf(out)).toContain('Hola');
    expect(await textOf(out)).toContain('Ana');
  });

  test('a cover takes the colour it was given, or the patch of the page', async () => {
    const bytes = await makePdf({ pages: 1 });
    // a 1×1 grey PNG
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGO4BwAAvwC+6r9gOQAAAABJRU5ErkJggg==';
    const marks = { pages: { 'a:0': [{ kind: 'cover', x: 10, y: 10, w: 50, h: 20, color: [230, 230, 230] }, { kind: 'cover', x: 10, y: 40, w: 50, h: 20, color: [9, 9, 9], patch: png }] } };
    const out = await PDFDocument.load(await buildPdf([pg('a', 0)], { a: { bytes } }, marks));
    const contents = out.getPage(0).node.Contents();
    const streams = contents.asArray ? contents.asArray().map(r => out.context.lookup(r)) : [contents];
    const ops = streams.filter(s => s instanceof PDFRawStream).map(s => new TextDecoder('latin1').decode(decodePDFRawStream(s).decode())).join('\n');
    expect(ops).toMatch(/0\.9019\d* 0\.9019\d* 0\.9019\d* rg/);
    expect(ops).toMatch(/\/Image-\S+ Do/);
    expect(ops).not.toMatch(/0\.0352\d* 0\.0352\d* 0\.0352\d* rg/);
  });

  test('an edited text is written in the kind of font of the text it replaces', async () => {
    const bytes = await makePdf({ pages: 1 });
    const marks = { pages: { 'a:0': [{ kind: 'text', x: 40, y: 200, size: 12, text: 'Serifa', font: 'serif' }, { kind: 'text', x: 40, y: 180, size: 12, text: 'Fija', font: 'monospace' }, { kind: 'text', x: 40, y: 160, size: 12, text: 'Sin' }] } };
    const out = await buildPdf([pg('a', 0)], { a: { bytes } }, marks);
    const { loadPdf, readText } = await import('./reader.js');
    const { pdf } = await loadPdf(out, {});
    const kinds = Object.fromEntries((await readText(pdf, 0)).filter(i => ['Serifa', 'Fija', 'Sin'].includes(i.str)).map(i => [i.str, i.font]));
    expect(kinds).toEqual({ Serifa: 'serif', Fija: 'monospace', Sin: 'sans-serif' });
  });

  test('marks go on the copy that carries the id, not on other pages', async () => {
    const bytes = await makePdf({ pages: 2 });
    const out = await buildPdf([pg('a', 0), pg('a', 1)], { a: { bytes } }, { pages: { 'a:1': [{ kind: 'text', x: 20, y: 100, size: 12, text: 'Marca' }] } });
    const { loadPdf, readText } = await import('./reader.js');
    const { pdf } = await loadPdf(out, {});
    expect((await readText(pdf, 0)).some(i => i.str.includes('Marca'))).toBe(false);
    expect((await readText(pdf, 1)).some(i => i.str.includes('Marca'))).toBe(true);
  });

  test('without marks the output is as before', async () => {
    const bytes = await makePdf({ pages: 1 });
    const report = {};
    await buildPdf([pg('a', 0)], { a: { bytes } }, undefined, report);
    expect(report.skipped).toBe(0);
  });
});
