import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let buildPdf;
let loadPdf;
let findSpots;
beforeEach(async () => {
  vi.resetModules();
  ({ buildPdf } = await import('./writer.js'));
  ({ loadPdf } = await import('./reader.js'));
  ({ findSpots } = await import('./spots.js'));
});

const pg = (n, rot = 0) => ({ id: `a:${n}`, src: 'a', n, rot });
const text = (over = {}) => ({ kind: 'text', x: 0.5, y: 0.3, lines: ['Hola mundo'], size: 0.04, bold: false, color: '#1f2a6b', align: 'left', minWidth: 0, ...over });

/* The text lines of the built PDF as they are seen: { text, x (centre), y } in % of the page. */
async function seen(bytes, n = 0) {
  const { pdf } = await loadPdf(bytes.slice());
  const { lines } = await findSpots([{ entry: { pdf, bytes, password: undefined }, n, rot: 0 }]);
  return lines.map(l => ({ text: l.text, x: (l.x + l.x1) / 2, y: l.y, w: l.x1 - l.x }));
}
const near = (a, b, tol = 1) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('drawItems', () => {
  test('the certificate stamp is upright Courier text, wrapped inside its box and inside the page', async () => {
    const bytes = await makePdf({ pages: 1, size: [595, 842] });
    const words = 'Firmado por MARTIN RUIZ LAURA - 12345678Z el día 04/12/2026 con un certificado emitido por AC FNMT Usuarios';
    const stamp = { kind: 'certstamp', x: 0.97, y: 0.99, size: 0.0145, width: 0.36, lines: [words], color: '#000000' };
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[stamp]] });
    const rows = (await seen(out)).filter(l => l.text !== 'P1');
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(l => l.text).join(' ').replace(/\s+/g, ' ')).toBe(words);
    for (const row of rows) {
      expect(row.x - row.w / 2).toBeGreaterThan(100 - 36 - 1);
      expect(row.x + row.w / 2).toBeLessThan(100);
      expect(row.y).toBeLessThan(100);
    }
    const names = [...(await PDFDocument.load(out)).context.enumerateIndirectObjects()].map(([, o]) => String(o.get?.(PDFName.of('BaseFont')) ?? ''));
    expect(names).toContain('/Courier');
  });

  test('wrapText breaks by words and a word longer than the line by characters', async () => {
    const { wrapText } = await import('./overlay.js');
    const font = { widthOfTextAtSize: (t, size) => t.length * size };
    expect(wrapText(font, 'uno dos tres', 1, 7)).toEqual(['uno dos', 'tres']);
    expect(wrapText(font, 'abcdefghij', 1, 4)).toEqual(['abcd', 'efgh', 'ij']);
  });

  test('without items the page is not touched', async () => {
    const bytes = await makePdf({ pages: 1 });
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[]] });
    expect((await seen(out)).map(l => l.text)).toEqual(['P1']);
  });

  test('a text goes where its centre says, on the page as it is seen', async () => {
    const bytes = await makePdf({ pages: 1, size: [300, 400] });
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ align: 'center' })]] });
    const line = (await seen(out)).find(l => l.text === 'Hola mundo');
    near(line.x, 50);
    near(line.y, 30);
  });

  test('alignment moves the lines inside the box and bold changes the font', async () => {
    const bytes = await makePdf({ pages: 1 });
    const lines = ['Una línea larga aquí', 'corta'];
    const left = await seen(await buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ lines, align: 'left' })]] }));
    const right = await seen(await buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ lines, align: 'right' })]] }));
    expect(right.find(l => l.text === 'corta').x).toBeGreaterThan(left.find(l => l.text === 'corta').x + 5);
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ bold: true })]] });
    const names = [...(await PDFDocument.load(out)).context.enumerateIndirectObjects()].map(([, o]) => String(o.get?.(PDFName.of('BaseFont')) ?? ''));
    expect(names).toContain('/Helvetica-Bold');
  });

  test.each([90, 180, 270])('a page turned %i degrees shows the text upright, in the same place', async rot => {
    const bytes = await makePdf({ pages: 1, size: [300, 400] });
    const out = await buildPdf([pg(0, rot)], { a: { bytes } }, { items: [[text({ x: 0.25, y: 0.7, align: 'center' })]] });
    const { pdf } = await loadPdf(out.slice());
    const { lines } = await findSpots([{ entry: { pdf, bytes: out }, n: 0, rot: 0 }]);
    const line = lines.find(l => l.text === 'Hola mundo');
    expect(line).toBeTruthy(); // only upright text is a line
    near((line.x + line.x1) / 2, 25);
    near(line.y, 70);
  });

  test('a page whose CropBox does not start at the origin gets the item where it is seen', async () => {
    const doc = await PDFDocument.load(await makePdf({ pages: 1, size: [300, 400] }));
    doc.getPage(0).setCropBox(50, 100, 200, 250);
    const bytes = new Uint8Array(await doc.save());
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ x: 0.5, y: 0.5, align: 'center', size: 0.06 })]] });
    const line = (await seen(out)).find(l => l.text === 'Hola mundo');
    near(line.x, 50);
    near(line.y, 50);
  });

  test('an image is drawn with its size, a check and a cross leave their strokes', async () => {
    const bytes = await makePdf({ pages: 1 });
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[
      { kind: 'image', x: 0.5, y: 0.5, w: 0.2, h: 0.1, png },
      { kind: 'check', x: 0.2, y: 0.2, size: 0.05, color: '#1f2a6b' },
      { kind: 'cross', x: 0.3, y: 0.2, size: 0.05, color: '#1f2a6b' },
    ]] });
    const doc = await PDFDocument.load(out);
    expect([...doc.context.enumerateIndirectObjects()].some(([, o]) => o.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image'))).toBe(true);
  });

  test('characters Helvetica cannot write do not make it fail', async () => {
    const bytes = await makePdf({ pages: 1 });
    await expect(buildPdf([pg(0)], { a: { bytes } }, { items: [[text({ lines: ['Hola 🙂 ñ'] })]] })).resolves.toBeInstanceOf(Uint8Array);
  });

  test('keeps the form fields', async () => {
    const bytes = await makePdf({ pages: 1, fields: [{ name: 'nombre', page: 0, value: 'Ana' }] });
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[text()]] });
    expect((await PDFDocument.load(out)).getForm().getTextField('nombre').getText()).toBe('Ana');
  });

  test('a password-protected PDF is downloaded with the items too', async () => {
    const bytes = await makePdf({ pages: 1, password: 'abc' });
    const out = await buildPdf([pg(0)], { a: { bytes, password: 'abc' } }, { items: [[text({ align: 'center' })]] });
    expect((await seen(out)).map(l => l.text)).toContain('Hola mundo');
  });
});

/* The page's content streams as text, and its graphics states. */
async function contentOf(bytes, n = 0) {
  const { PDFArray, PDFRawStream, decodePDFRawStream } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(n);
  const c = page.node.lookup(PDFName.of('Contents'));
  const streams = c instanceof PDFArray ? c.asArray().map(r => doc.context.lookup(r)) : [c];
  const text = streams.map(s => (s instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(s).decode()) : '')).join('\n');
  const gs = page.node.Resources()?.lookup(PDFName.of('ExtGState'));
  const states = gs ? gs.entries().map(([, v]) => doc.context.lookup(v)) : [];
  return { text, states: states.map(s => String(s)) };
}

describe('marks: Dibujar, Resaltar, Tapar and Tachar', () => {
  const box = (over = {}) => ({ kind: 'box', x: 0.5, y: 0.5, w: 0.4, h: 0.1, color: '#000000', ...over });

  test('the pen line is a vector path, stroked with round caps', async () => {
    const bytes = await makePdf({ pages: 1 });
    const ink = { kind: 'ink', x: 0.5, y: 0.5, w: 0.4, h: 0.2, pts: [[0, 0], [0.3, 1], [0.6, 0.2], [1, 0.8]], width: 0.003, color: '#1d2138' };
    const { text } = await contentOf(await buildPdf([pg(0)], { a: { bytes } }, { items: [[ink]] }));
    expect(text).toMatch(/ [vc]\n/); // curves through the midpoints
    expect(text).toMatch(/\b1 J\b/); // round caps
    expect(text).toMatch(/\bS\b/);
  });

  test('the pen line is stroked in its own colour', async () => {
    const bytes = await makePdf({ pages: 1 });
    const ink = { kind: 'ink', x: 0.5, y: 0.5, w: 0.4, h: 0.2, pts: [[0, 0], [1, 1]], width: 0.003, color: '#d33a2c' };
    const { text } = await contentOf(await buildPdf([pg(0)], { a: { bytes } }, { items: [[ink]] }));
    const [, r, g, b] = text.match(/(\d*\.?\d+) (\d*\.?\d+) (\d*\.?\d+) RG/).map(Number);
    expect([r, g, b].map(v => Math.round(v * 255))).toEqual([0xd3, 0x3a, 0x2c]);
  });

  test('Resaltar is filled translucent and multiplied; Tapar and Tachar are opaque', async () => {
    const bytes = await makePdf({ pages: 1 });
    const hl = await contentOf(await buildPdf([pg(0)], { a: { bytes } }, { items: [[box({ color: '#ffe000', opacity: 0.55, multiply: true })]] }));
    expect(hl.states.join(' ')).toMatch(/\/BM \/Multiply/);
    expect(hl.states.join(' ')).toMatch(/\/ca 0\.55/);
    expect(hl.text).toMatch(/\bf\b/);
    const white = await contentOf(await buildPdf([pg(0)], { a: { bytes } }, { items: [[box({ color: '#ffffff' })]] }));
    expect(white.text).toMatch(/1 1 1 rg/);
    expect(white.states.join(' ')).not.toMatch(/Multiply/);
  });

  test.each([0, 90])('a box covers the same part of the page turned %i degrees', async rot => {
    const bytes = await makePdf({ pages: 1, size: [300, 400] });
    const out = await buildPdf([pg(0, rot)], { a: { bytes } }, { items: [[box({ x: 0.25, y: 0.25, w: 0.2, h: 0.1 })]] });
    const { text } = await contentOf(out);
    const nums = [...text.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) [ml]\b/g)].map(m => [+m[1], +m[2]]);
    const xs = nums.map(n => n[0]), ys = nums.map(n => -n[1]).map(y => y);
    // the box is 20 % of the seen width wide and 10 % of the seen height tall, near the seen top-left
    const SW = rot ? 400 : 300, SH = rot ? 300 : 400;
    const span = rot ? [Math.max(...ys) - Math.min(...ys), Math.max(...xs) - Math.min(...xs)] : [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    near(Math.abs(span[0]), 0.2 * SW);
    near(Math.abs(span[1]), 0.1 * SH);
  });
});

describe('flattenPages (Tachar)', () => {
  // a 1×1 white PNG
  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));

  test('the page becomes only its picture: no text, no font, no field, the size it is seen', async () => {
    const { flattenPages } = await import('./writer.js');
    const bytes = await makePdf({ pages: 2, size: [300, 400], lines: [{ text: 'IBAN ES12 3456', x: 20, y: 200 }], fields: [{ name: 'dni', value: '12345678Z' }] });
    const turned = await buildPdf([pg(0, 90), pg(1)], { a: { bytes } }, {});
    const out = await flattenPages(turned, { 0: { png: PNG } });
    const { pdf } = await loadPdf(out.slice());
    const first = await (await pdf.getPage(1)).getTextContent();
    expect(first.items.map(i => i.str).join('')).toBe('');
    const second = await (await pdf.getPage(2)).getTextContent();
    expect(second.items.map(i => i.str).join('')).toContain('P2');
    const doc = await PDFDocument.load(out);
    const p0 = doc.getPage(0);
    expect(p0.getRotation().angle).toBe(0);
    expect([Math.round(p0.getWidth()), Math.round(p0.getHeight())]).toEqual([400, 300]);
    expect(doc.getForm().getFields().map(f => f.getName())).not.toContain('dni');
    const text = new TextDecoder('latin1').decode(out);
    expect(text).not.toContain('12345678Z');
    // the second page keeps its font, the first has none of its own
    const res = p0.node.Resources();
    expect(res.lookup(PDFName.of('Font')).keys()).toEqual([]);
  });
});
