import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import '../test-support/test-env.js';
import { loadPdf, readText, readFields, drawPage, pdfjsAssets, MAX_CANVAS_PIXELS } from './reader.js';
import { pagePng, PNG_WIDTH } from './images.js';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

describe('reader', () => {
  test('reads page count and sizes', async () => {
    const r = await loadPdf(await makePdf({ pages: 3, size: [300, 400] }), {});
    expect(r.pageCount).toBe(3);
    expect(r.sizes.map(s => s.w)).toEqual([300, 310, 320]);
    expect(r.signed).toBe(false);
  });

  test('detects a filled signature field', async () => {
    const r = await loadPdf(await makePdf({ pages: 1, signature: true }), {});
    expect(r.signed).toBe(true);
  });

  test('a plain text field is not a signature', async () => {
    const r = await loadPdf(await makePdf({ pages: 1, fields: [{ name: 'a', value: 'x' }] }), {});
    expect(r.signed).toBe(false);
  });

  test('bytes that are not a pdf throw not_pdf', async () => {
    await expect(loadPdf(new TextEncoder().encode('hello world'), {})).rejects.toMatchObject({ code: 'not_pdf' });
  });

  test('a broken pdf throws damaged', async () => {
    await expect(loadPdf(new TextEncoder().encode('%PDF-1.7\nnot really a pdf'), {})).rejects.toMatchObject({ code: 'damaged' });
  });

  test('asks for the password with the reason, then opens', async () => {
    const bytes = await makePdf({ pages: 2, password: 'clave' });
    const reasons = [];
    const answers = ['mala', 'clave'];
    const r = await loadPdf(bytes, { askPassword: async reason => { reasons.push(reason); return answers.shift(); } });
    expect(reasons).toEqual(['needed', 'incorrect']);
    expect(r.pageCount).toBe(2);
    expect(r.password).toBe('clave');
  });

  test('opens an owner-password-only pdf without asking and keeps an empty password', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'src/pdf/__fixtures__/solo-propietario.pdf')));
    const ask = vi.fn(async () => null);
    const r = await loadPdf(bytes, { askPassword: ask });
    expect(ask).not.toHaveBeenCalled();
    expect(r.pageCount).toBe(2);
    expect(r.password).toBe('');
  });

  test('a pdf without encryption also keeps an empty password', async () => {
    expect((await loadPdf(await makePdf({ pages: 1 }), {})).password).toBe('');
  });

  test('cancelling the password throws password_cancelled', async () => {
    const bytes = await makePdf({ pages: 1, password: 'clave' });
    await expect(loadPdf(bytes, { askPassword: async () => null })).rejects.toMatchObject({ code: 'password_cancelled' });
  });
});

describe('reader text and fields', () => {
  test('reads text items with position and size', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 1, lines: [{ text: 'Nombre:', x: 40, y: 300, size: 12 }] }), {});
    const items = await readText(pdf, 0);
    const item = items.find(i => i.str.startsWith('Nombre'));
    expect(item.x).toBeCloseTo(40);
    expect(item.y).toBeCloseTo(300);
    expect(item.size).toBeCloseTo(12);
    expect(item.w).toBeGreaterThan(20);
    expect(item.font).toBe('sans-serif'); // the kind of its font (Helvetica), for an edit of it
  });

  test('reads form fields with kind, value, page and box', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 2, fields: [{ name: 'dni', page: 1, value: '' }, { name: 'nombre', page: 0, value: 'Ana' }] }), {});
    const fields = await readFields(pdf);
    const dni = fields.find(f => f.name === 'dni');
    expect(dni).toMatchObject({ n: 1, kind: 'text', value: '', readOnly: false })
    expect(dni.w).toBeGreaterThan(148);
    expect(dni.h).toBeGreaterThan(19);;
    expect(fields.find(f => f.name === 'nombre')).toMatchObject({ n: 0, value: 'Ana' });
  });

  test('a signature widget is kind sign', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 1, signature: true }), {});
    expect((await readFields(pdf)).find(f => f.name === 'Signature1').kind).toBe('sign');
  });
});

describe('reader assets', () => {
  test('asks pdf.js for cmaps and standard fonts under /pdfjs/ of its own origin', () => {
    expect(pdfjsAssets('https://lite.clipito.app')).toEqual({
      cMapUrl: 'https://lite.clipito.app/pdfjs/cmaps/',
      standardFontDataUrl: 'https://lite.clipito.app/pdfjs/standard_fonts/',
    });
    expect(pdfjsAssets().cMapUrl).toBe(`${location.origin}/pdfjs/cmaps/`);
  });
});

/* A pdf.js document with one page of w × h points; render does nothing, so jsdom needs no canvas. */
const fakePdf = (w, h) => ({
  getPage: async () => ({
    rotate: 0,
    getViewport: ({ scale, rotation }) => (rotation % 180 ? { width: h * scale, height: w * scale } : { width: w * scale, height: h * scale }),
    render: () => ({ promise: Promise.resolve() }),
  }),
});

describe('drawPage size', () => {
  const ratio = globalThis.devicePixelRatio;
  afterEach(() => { globalThis.devicePixelRatio = ratio; });

  test('multiplies by the screen pixel ratio unless dpr is given', async () => {
    globalThis.devicePixelRatio = 3;
    expect((await drawPage(fakePdf(595, 842), 0, 600)).width).toBe(1800);
    expect((await drawPage(fakePdf(595, 842), 0, 600, 0, { dpr: 1 })).width).toBe(600);
  });

  test('the PNG of a page is 1224 px wide on a screen with pixel ratio 3', async () => {
    globalThis.devicePixelRatio = 3;
    const sizes = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (done) { sizes.push([this.width, this.height]); done(new Blob(['png'])); });
    await pagePng(fakePdf(595, 842), 0);
    expect(PNG_WIDTH).toBe(1224);
    expect(sizes).toEqual([[1224, 1733]]);
    vi.restoreAllMocks();
  });

  test('a canvas never passes the iPhone limit, even for a very tall page', async () => {
    globalThis.devicePixelRatio = 3;
    for (const canvas of [await drawPage(fakePdf(595, 20000), 0, 1224, 0, { dpr: 1 }), await drawPage(fakePdf(2384, 3370), 0, 2000), await drawPage(fakePdf(20000, 595), 0, 600, 90)]) {
      expect(canvas.width * canvas.height).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
      expect(canvas.width * canvas.height).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.99);
    }
  });
});
