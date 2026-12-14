import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf, asFile, readFields, pageSizes } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: PNG output is replaced, the zip is real
vi.mock('./images.js', async importActual => ({ ...(await importActual()), pagePng: vi.fn(async (pdf, n) => new Blob([`png-${n}`], { type: 'image/png' })) }));

let api;
let files;
let reader;
let saved;

beforeEach(async () => {
  vi.resetModules();
  await (await import('../files/index.js')).forgetFiles();
  api = await import('./index.js');
  files = await import('../files/index.js');
  reader = await import('./reader.js');
  saved = [];
  URL.createObjectURL = blob => { saved.push({ blob }); return `blob:${saved.length}`; };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { saved[saved.length - 1].name = this.download; });
});

const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());

describe('pdf api', () => {
  test('opens a pdf: pages with ids that do not clash with the samples', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 5 }), 'cinco.pdf'));
    expect(r.name).toBe('cinco');
    expect(r.pages).toHaveLength(5);
    r.pages.forEach((p, n) => {
      expect(p).toEqual({ id: `${r.srcId}:${n}`, rot: 0, src: r.srcId, n });
      expect(['1', '2', '3', 'nda']).not.toContain(String(p.id));
    });
    expect(r.saved).toBe(true);
    expect(api.hasSource(r.srcId)).toBe(true);
  });

  test('asks the password once per visit', async () => {
    const ask = vi.fn(async () => 'clave');
    const r = await api.openPdf(asFile(await makePdf({ pages: 2, password: 'clave' })), { askPassword: ask });
    await api.downloadPdf(r.pages, 'doc');
    await api.downloadPage(r.pages, 1, 'doc');
    await api.downloadPagePng(r.pages, 0, 'doc');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledWith('needed');
    // the downloaded pdf opens without asking
    const noAsk = vi.fn(async () => null);
    const out = await reader.loadPdf(await bytesOf(saved[0].blob), { askPassword: noAsk });
    expect(out.pageCount).toBe(2);
    expect(noAsk).not.toHaveBeenCalled();
  });

  test('wrong password asks again and cancel saves nothing', async () => {
    const answers = ['mala', null];
    const ask = vi.fn(async () => answers.shift());
    await expect(api.openPdf(asFile(await makePdf({ pages: 1, password: 'clave' })), { askPassword: ask })).rejects.toMatchObject({ code: 'password_cancelled' });
    expect(ask.mock.calls.map(c => c[0])).toEqual(['needed', 'incorrect']);
    expect(await files.listFiles()).toEqual([]);
  });

  test('the password is not written to any storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const r = await api.openPdf(asFile(await makePdf({ pages: 1, password: 'secreto-9' })), { askPassword: async () => 'secreto-9' });
    expect(setItem).not.toHaveBeenCalled();
    const raw = Buffer.from((await files.findSource(r.srcId)).bytes).toString('latin1');
    expect(raw).not.toContain('secreto-9');
    expect(JSON.stringify(await files.listFiles())).not.toContain('secreto-9');
  });

  test('damaged pdf throws damaged and saves nothing', async () => {
    const bad = new TextEncoder().encode('%PDF-1.7\nthis is not a pdf');
    await expect(api.openPdf(asFile(bad, 'roto.pdf'))).rejects.toMatchObject({ code: 'damaged' });
    expect(await files.listFiles()).toEqual([]);
    expect(saved).toEqual([]);
  });

  test('a file that is not a pdf throws not_pdf', async () => {
    await expect(api.openPdf(new File(['hola'], 'nota.txt', { type: 'text/plain' }))).rejects.toMatchObject({ code: 'not_pdf' });
  });

  test('opens anyway when storage fails', async () => {
    vi.stubGlobal('indexedDB', undefined);
    vi.resetModules();
    const fresh = await import('./index.js');
    const r = await fresh.openPdf(asFile(await makePdf({ pages: 2 })));
    expect(r.saved).toBe(false);
    expect(r.pages).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  test('downloads one page, one png and a zip', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 3, size: [300, 400] }), 'tres.pdf'));
    await api.downloadPage(r.pages, 1, 'tres');
    await api.downloadPagePng(r.pages, 1, 'tres');
    await api.downloadPngs(r.pages, 'tres');
    const [onePage, png, zip] = saved;
    expect(onePage.name).toBe('tres p2.pdf');
    const doc = await PDFDocument.load(await bytesOf(onePage.blob));
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getWidth()).toBe(310);
    expect(png.name).toBe('tres p2.png');
    expect(png.blob.type).toBe('image/png');
    expect(zip.name).toBe('tres (imágenes).zip');
    const entries = unzipSync(await bytesOf(zip.blob));
    expect(Object.keys(entries)).toEqual(['tres p1.png', 'tres p2.png', 'tres p3.png']);
  });

  test('downloads the chosen pages as an extract', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 4 }), 'cuatro.pdf'));
    await api.downloadSelection(r.pages, [3, 0], 'cuatro');
    expect(saved[0].name).toBe('cuatro (extracto).pdf');
    expect((await pageSizes(await bytesOf(saved[0].blob))).map(s => s.w)).toEqual([330, 300]);
  });

  test('downloads in the new order with rotation and the fields', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 3, fields: [{ name: 'nombre', page: 0, value: 'Ana' }] }), 'f.pdf'));
    const [a, b, c] = r.pages;
    await api.downloadPdf([c, { ...b, rot: 90 }, a], 'f');
    expect(saved[0].name).toBe('f.pdf');
    const out = await bytesOf(saved[0].blob);
    expect((await pageSizes(out)).map(s => [s.w, s.rot])).toEqual([[320, 0], [310, 90], [300, 0]]);
    expect(await readFields(out)).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana' }]);
  });

  test('original bytes stay the same', async () => {
    const original = await makePdf({ pages: 3, fields: [{ name: 'x', page: 0, value: 'v' }] });
    const r = await api.openPdf(asFile(original, 'o.pdf'));
    const before = Array.from((await files.findSource(r.srcId)).bytes);
    await api.downloadPdf([r.pages[2], { ...r.pages[0], rot: 180 }], 'o');
    await api.downloadPage(r.pages, 1, 'o');
    const after = Array.from((await files.findSource(r.srcId)).bytes);
    expect(after).toEqual(before);
    expect(after).toEqual(Array.from(original));
    expect(saved).toHaveLength(2);
    expect(saved[0].blob).not.toBe(saved[1].blob);
  });

  test('adds the pages of a second pdf', async () => {
    const a = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'a.pdf'));
    const added = await api.addPdf(asFile(await makePdf({ pages: 3, size: [500, 600] }), 'b.pdf'));
    expect(added).toHaveLength(3);
    await api.downloadPdf([...a.pages, ...added], 'a');
    expect((await pageSizes(await bytesOf(saved[0].blob))).map(s => s.w)).toEqual([300, 310, 500, 510, 520]);
  });

  test('adding a file that is not a pdf throws', async () => {
    await expect(api.addPdf(new File(['x'], 'a.txt'))).rejects.toMatchObject({ code: 'not_pdf' });
  });

  test('page size swaps width and height for a quarter turn', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1, size: [300, 400] })));
    expect(api.pageSize(r.pages[0])).toEqual({ w: 300, h: 400 });
    expect(api.pageSize({ ...r.pages[0], rot: 90 })).toEqual({ w: 400, h: 300 });
    expect(api.pageSize({ ...r.pages[0], rot: 180 })).toEqual({ w: 300, h: 400 });
    expect(api.pageSize({ ...r.pages[0], rot: 270 })).toEqual({ w: 400, h: 300 });
  });

  test('reopens a saved file from its stored originals', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'a.pdf'));
    vi.resetModules();
    const again = await import('./index.js');
    expect(again.hasSource(r.srcId)).toBe(false);
    const res = await again.reopenPdf({ sources: [r.srcId], pages: r.pages }, { askPassword: async () => null });
    expect(again.hasSource(r.srcId)).toBe(true);
    expect(res.pages).toEqual(r.pages);
  });

  test('reopening a password pdf asks once and cancelling throws', async () => {
    const ask = vi.fn(async () => 'clave');
    const r = await api.openPdf(asFile(await makePdf({ pages: 1, password: 'clave' })), { askPassword: ask });
    vi.resetModules();
    const again = await import('./index.js');
    const later = vi.fn(async () => null);
    await expect(again.reopenPdf({ sources: [r.srcId], pages: r.pages }, { askPassword: later })).rejects.toMatchObject({ code: 'password_cancelled' });
    expect(later).toHaveBeenCalledTimes(1);
  });

  describe('with added items', () => {
    const word = (over = {}) => ({ kind: 'text', x: 0.5, y: 0.5, lines: ['Firmado'], size: 0.05, bold: false, color: '#1f2a6b', align: 'center', minWidth: 0, ...over });
    const textsOf = async blob => {
      const bytes = await bytesOf(blob);
      const { pdf } = await reader.loadPdf(bytes.slice());
      const out = [];
      for (let n = 0; n < pdf.numPages; n++) out.push((await (await pdf.getPage(n + 1)).getTextContent()).items.map(i => i.str).join(' '));
      return out;
    };

    test('the pdf, one page and the extract carry the items of their own pages', async () => {
      const r = await api.openPdf(asFile(await makePdf({ pages: 3 }), 'tres.pdf'));
      const items = [[word({ lines: ['Uno'] })], [], [word({ lines: ['Tres'] })]];
      await api.downloadPdf(r.pages, 'tres', { items });
      await api.downloadPage(r.pages, 2, 'tres', { items });
      await api.downloadSelection(r.pages, [2, 0], 'tres', { items });
      expect((await textsOf(saved[0].blob)).map(t => /Uno|Tres/.exec(t)?.[0] ?? null)).toEqual(['Uno', null, 'Tres']);
      expect(await textsOf(saved[1].blob)).toEqual([expect.stringContaining('Tres')]);
      expect((await textsOf(saved[2].blob)).map(t => /Uno|Tres/.exec(t)?.[0])).toEqual(['Tres', 'Uno']);
    });

    test('without items the downloads are as before', async () => {
      const r = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'dos.pdf'));
      await api.downloadPdf(r.pages, 'dos', { items: [[], []] });
      expect((await textsOf(saved[0].blob)).join(' ')).not.toMatch(/Firmado/);
    });

    test('the pngs are drawn from the pdf built with the items, not from the original', async () => {
      const r = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'dos.pdf'));
      const { pagePng } = await import('./images.js');
      pagePng.mockClear();
      await api.downloadPagePng(r.pages, 1, 'dos', { items: [[], [word()]] });
      await api.downloadPngs(r.pages, 'dos', { items: [[word()], []] });
      // the built pdf has no source id: its pages come as n 0 and 1 with no giro left, not as the original's own
      expect(pagePng.mock.calls.map(([, n, rot]) => [n, rot])).toEqual([[0, 0], [0, 0], [1, 0]]);
      expect(saved.map(x => x.name)).toEqual(['dos p2.png', 'dos (imágenes).zip']);
    });
  });
});
