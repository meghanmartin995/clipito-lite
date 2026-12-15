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

  test('an image is drawn with its size, a check and a stamp leave their strokes', async () => {
    const bytes = await makePdf({ pages: 1 });
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const out = await buildPdf([pg(0)], { a: { bytes } }, { items: [[
      { kind: 'image', x: 0.5, y: 0.5, w: 0.2, h: 0.1, png },
      { kind: 'check', x: 0.2, y: 0.2, size: 0.05, color: '#1f2a6b' },
      { kind: 'cross', x: 0.3, y: 0.2, size: 0.05, color: '#1f2a6b' },
      { kind: 'stamp', x: 0.7, y: 0.8, size: 0.02, lines: ['ESTUDIO LÓPEZ', 'B12345678', 'MADRID'], color: '#2a3a9a' },
    ]] });
    const lines = await seen(out);
    expect(lines.map(l => l.text)).toEqual(expect.arrayContaining(['ESTUDIO LÓPEZ', 'B12345678', 'MADRID']));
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
