import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { makePdf, asFile, readFields, pageSizes } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: PNG output is replaced, the zip is real
vi.mock('./images.js', async importActual => ({ ...(await importActual()), pagePng: vi.fn(async (pdf, n) => new Blob([`png-${n}`], { type: 'image/png' })), bytesPng: vi.fn(async bytes => new Blob([bytes], { type: 'image/png' })) }));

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

  test('prepare functions return the file without saving it', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 4, size: [300, 400] }), 'cuatro.pdf'));
    const whole = await api.preparePdf(r.pages, 'cuatro');
    const page = await api.preparePage(r.pages, 1, 'cuatro');
    const extract = await api.prepareSelection(r.pages, [3, 0], 'cuatro');
    const png = await api.preparePagePng(r.pages, 1, 'cuatro');
    const zip = await api.preparePngs(r.pages, 'cuatro');
    expect(saved).toEqual([]);
    expect([whole, page, extract, png, zip].map(f => f.filename)).toEqual(['cuatro.pdf', 'cuatro p2.pdf', 'cuatro (extracto).pdf', 'cuatro p2.png', 'cuatro (imágenes).zip']);
    expect((await PDFDocument.load(await bytesOf(whole.blob))).getPageCount()).toBe(4);
    expect((await PDFDocument.load(await bytesOf(page.blob))).getPageCount()).toBe(1);
    expect((await pageSizes(await bytesOf(extract.blob))).map(s => s.w)).toEqual([330, 300]);
    expect(png.blob.type).toBe('image/png');
    expect(Object.keys(unzipSync(await bytesOf(zip.blob)))).toHaveLength(4);
    expect([whole, page, extract, png, zip].every(f => f.skipped === 0)).toBe(true);
    api.saveDownload(whole.blob, whole.filename);
    expect(saved.map(s => s.name)).toEqual(['cuatro.pdf']);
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

  test('reopenPdf says whether an original is digitally signed, also when it is already in memory', async () => {
    const signedPdf = await api.openPdf(asFile(await makePdf({ pages: 1, signature: true }), 'firmado.pdf'));
    const plain = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'normal.pdf'));
    expect(signedPdf.signed).toBe(true);
    expect(api.isSignedSource(signedPdf.pages)).toBe(true);
    expect(api.isSignedSource(plain.pages)).toBe(false);
    expect(api.isSignedSource([...plain.pages, ...signedPdf.pages])).toBe(true);
    expect((await api.reopenPdf({ sources: [signedPdf.srcId], pages: signedPdf.pages })).signed).toBe(true);
    vi.resetModules();
    const again = await import('./index.js');
    expect((await again.reopenPdf({ sources: [signedPdf.srcId], pages: signedPdf.pages }, { askPassword: async () => null })).signed).toBe(true);
    expect((await again.reopenPdf({ sources: [plain.srcId], pages: plain.pages }, { askPassword: async () => null })).signed).toBe(false);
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
      const { pagePng, bytesPng } = await import('./images.js');
      pagePng.mockClear();
      bytesPng.mockClear();
      await api.downloadPagePng(r.pages, 1, 'dos', { items: [[], [word()]] });
      await api.downloadPngs(r.pages, 'dos', { items: [[word()], []] });
      // a page with items is drawn from the PDF built with them; a page without, from the original
      expect(bytesPng).toHaveBeenCalledTimes(2);
      expect(pagePng.mock.calls.map(([, n]) => n)).toEqual([1]);
      expect(saved.map(x => x.name)).toEqual(['dos p2.png', 'dos (imágenes).zip']);
    });
  });

  test('finds the text items and form fields of an opened pdf', async () => {
    const bytes = await makePdf({ pages: 2, lines: [{ text: 'Domicilio:', x: 30, y: 250, size: 11, page: 1 }], fields: [{ name: 'dni', page: 1 }] });
    const r = await api.openPdf(asFile(bytes, 'f.pdf'));
    const items = await api.findPageText(r.pages[1]);
    expect(items.find(i => i.str.startsWith('Domicilio'))).toMatchObject({ x: 30, y: 250, size: 11 });
    expect(await api.findPageText(r.pages[1])).toBe(items);
    expect(await api.findFormFields(r.srcId)).toMatchObject([{ name: 'dni', n: 1, kind: 'text', value: '' }]);
    expect(await api.findFormFields('missing')).toEqual([]);
  });

  test('page geometry gives the unrotated size and the total turn', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1, size: [300, 400] }), 'g.pdf'));
    expect(api.pageGeometry({ ...r.pages[0], rot: 90 })).toEqual({ w: 300, h: 400, rot: 90 });
  });

  test('downloads carry the marks and report skipped characters', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 2, fields: [{ name: 'nombre', page: 0 }] }), 'm.pdf'));
    const marks = { fields: { [r.srcId]: { nombre: 'Ana ✓' } }, pages: { [r.pages[1].id]: [{ kind: 'text', x: 20, y: 100, size: 12, text: 'Hecho' }] } };
    expect(await api.downloadPdf(r.pages, 'm', marks)).toEqual({ skipped: 1 });
    expect(await readFields(await bytesOf(saved[0].blob))).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana ' }]);
    expect((await api.downloadPage(r.pages, 1, 'm', marks)).skipped).toBeGreaterThanOrEqual(0);
    expect(await api.downloadSelection(r.pages, [0], 'm', marks)).toEqual({ skipped: 1 });
    expect((await api.downloadPagePng(r.pages, 1, 'm', marks)).skipped).toBeGreaterThanOrEqual(0);
    expect((await api.downloadPngs(r.pages, 'm', marks)).skipped).toBeGreaterThanOrEqual(1);
  });

  test('without marks downloads still report no skipped characters', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'n.pdf'));
    expect(await api.downloadPdf(r.pages, 'n')).toEqual({ skipped: 0 });
  });
});

describe('pdf api: closing sources', () => {
  const saveAs = (id, r) => files.saveFile({ id, name: id, pages: r.pages, sources: [r.srcId] });

  test('removing a file closes the originals it deletes and destroys their pdf.js document', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'a.pdf'));
    await api.findPageText(r.pages[0]);
    const closed = vi.fn();
    api.onPdfClosed(closed);
    const { pdf } = await reader.loadPdf(await makePdf({ pages: 1 }));
    const destroy = vi.spyOn(Object.getPrototypeOf(pdf.loadingTask), 'destroy');
    await saveAs('f1', r);
    const removed = await files.removeFile('f1');
    expect(api.hasSource(r.srcId)).toBe(false);
    expect(closed).toHaveBeenCalledWith(r.srcId);
    expect(destroy).toHaveBeenCalledTimes(1);
    destroy.mockRestore();
    await pdf.loadingTask.destroy();
    // Deshacer puts the original back, and the file opens again from it
    await files.restoreFile(removed);
    await api.reopenPdf({ sources: [r.srcId], pages: r.pages });
    expect(api.hasSource(r.srcId)).toBe(true);
  });

  test('an original another file still uses stays open', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'a.pdf'));
    await saveAs('f1', r);
    await saveAs('f2', r);
    await files.removeFile('f1');
    expect(api.hasSource(r.srcId)).toBe(true);
  });

  test('Olvidar closes every original that has no page on screen', async () => {
    const shown = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'a.pdf'));
    const hidden = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'b.pdf'));
    const el = document.createElement('div');
    el.className = 'pdfpage';
    el.dataset.src = shown.srcId;
    document.body.appendChild(el);
    await files.forgetFiles();
    expect(api.hasSource(hidden.srcId)).toBe(false);
    expect(api.hasSource(shown.srcId)).toBe(true);
    expect((await api.preparePdf(shown.pages, 'a')).blob.size).toBeGreaterThan(0);
    el.remove();
  });

  test('closePdf drops the readings of the source', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1, lines: [{ text: 'Hola', x: 40, y: 300 }] }), 'a.pdf'));
    expect((await api.findPageText(r.pages[0])).some(t => t.str.includes('Hola'))).toBe(true);
    api.closePdf(r.srcId);
    expect(api.hasSource(r.srcId)).toBe(false);
    await expect(api.findPageText(r.pages[0])).rejects.toBeTruthy();
  });
});

describe('pdf api: AI mark', () => {
  const show = srcId => {
    const el = document.createElement('div');
    el.className = 'pdfpage';
    el.dataset.src = srcId;
    document.body.appendChild(el);
    return el;
  };
  const assisted = async blob => {
    const doc = await PDFDocument.load(await bytesOf(blob), { updateMetadata: false });
    return doc.context.lookup(doc.context.trailerInfo.Info).lookup(PDFName.of('ClipitoAIAssisted'))?.decodeText() ?? null;
  };

  test('after the AI box changed the open document, its download carries the mark; another document does not', async () => {
    const shown = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'a.pdf'));
    const other = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'b.pdf'));
    expect(await assisted((await api.preparePdf(shown.pages, 'a')).blob)).toBeNull();
    const el = show(shown.srcId);
    api.noteAiChange({ model: 'claude-haiku-5-5' });
    el.remove();
    expect(await assisted((await api.preparePdf(shown.pages, 'a')).blob)).toBe('true');
    expect(await assisted((await api.preparePage(shown.pages, 0, 'a')).blob)).toBe('true');
    expect((await api.buildPdfBytes(shown.pages)).bytes.length).toBeGreaterThan(0);
    expect(await assisted((await api.preparePdf(other.pages, 'b')).blob)).toBeNull();
  });

  test('the mark is saved with the original and comes back in a new visit', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'a.pdf'));
    const el = show(r.srcId);
    api.noteAiChange({ model: 'm' });
    el.remove();
    await vi.waitFor(async () => expect((await files.findSource(r.srcId)).ai).toMatchObject({ model: 'm' }));
    vi.resetModules();
    const again = await import('./index.js');
    await again.reopenPdf({ sources: [r.srcId], pages: r.pages });
    expect(await assisted((await again.preparePdf(r.pages, 'a')).blob)).toBe('true');
  });
});

describe('pdf api: bytes', () => {
  test('buildPdfBytes returns the bytes without saving; downloadPdfBytes saves them as they are', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'dos.pdf'));
    const { bytes, skipped } = await api.buildPdfBytes(r.pages);
    expect(skipped).toBe(0);
    expect(saved).toHaveLength(0);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
    api.downloadPdfBytes(bytes, 'dos.pdf');
    expect(saved[0].name).toBe('dos.pdf');
    expect(await bytesOf(saved[0].blob)).toEqual(bytes);
  });
});

describe('pdf api: conversion of documents', () => {
  const docx = (name = 'carta.docx', size) => {
    const file = new File(['contenido'], name);
    if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
    return file;
  };

  test.each(['a.doc', 'a.DOCX', 'a.odt', 'a.rtf', 'a.txt', 'a.pages', 'a.xls', 'a.xlsx', 'a.ods', 'a.csv', 'a.ppt', 'a.pptx', 'a.odp', 'a.key', 'a.numbers'])('isDocument accepts %s', name => {
    expect(api.isDocument(new File(['x'], name))).toBe(true);
  });

  test.each(['a.pdf', 'a.PDF', 'foto.jpg', 'foto.png', 'foto.heic', 'foto.webp', 'a.exe', 'sinextension', 'docx'])('isDocument rejects %s', name => {
    expect(api.isDocument(new File(['x'], name))).toBe(false);
  });

  test('isDocument tolerates a missing file', () => {
    expect(api.isDocument(undefined)).toBe(false);
    expect(api.isDocument({})).toBe(false);
  });

  test('convertDocument rejects files over 20 MB without fetch', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(api.MAX_CONVERT_BYTES).toBe(20 * 1024 * 1024);
    await expect(api.convertDocument(docx('grande.docx', 20 * 1024 * 1024 + 1))).rejects.toMatchObject({ name: 'PdfError', code: 'file_too_large' });
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  test('convertDocument returns a PDF File named after the document and sends the client id', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const pdf = await api.convertDocument(docx('carta.final.docx', 20 * 1024 * 1024));
    expect(pdf).toBeInstanceOf(File);
    expect(pdf.name).toBe('carta.final.pdf');
    expect(pdf.type).toBe('application/pdf');
    expect(new Uint8Array(await pdf.arrayBuffer())).toEqual(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]));
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/convert$/);
    expect(init.headers['X-Client-Id']).toBeTruthy();
    vi.unstubAllGlobals();
  });

  test('convertDocument passes the API errors on as PdfError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'x', error: 'limit_reached' }), { status: 429 })));
    await expect(api.convertDocument(docx())).rejects.toMatchObject({ code: 'limit_reached' });
    vi.unstubAllGlobals();
  });

  describe('while the API wakes', () => {
    const slowAnswer = response => vi.fn(() => new Promise(resolve => setTimeout(() => resolve(response()), 20000)));
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    test('onSlow runs after 4 s while the API has not answered on this page, and the answer marks it awake', async () => {
      const wake = await import('../api-wake.js');
      vi.useFakeTimers();
      vi.stubGlobal('fetch', slowAnswer(() => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 })));
      const onSlow = vi.fn();
      const converting = api.convertDocument(docx(), { onSlow });
      await vi.advanceTimersByTimeAsync(3900);
      expect(onSlow).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(onSlow).toHaveBeenCalledTimes(1);
      expect(wake.isApiAwake()).toBe(false);
      await vi.advanceTimersByTimeAsync(20000);
      await converting;
      expect(wake.isApiAwake()).toBe(true);
    });

    test('onSlow keeps its 8 s once the API is awake', async () => {
      (await import('../api-wake.js')).markApiAwake();
      vi.useFakeTimers();
      vi.stubGlobal('fetch', slowAnswer(() => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 })));
      const onSlow = vi.fn();
      const converting = api.convertDocument(docx(), { onSlow });
      await vi.advanceTimersByTimeAsync(7900);
      expect(onSlow).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(onSlow).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(20000);
      await converting;
    });

    test('an HTTP error marks the API awake; a network failure does not', async () => {
      const wake = await import('../api-wake.js');
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
      await expect(api.convertDocument(docx())).rejects.toMatchObject({ code: 'converter_unavailable' });
      expect(wake.isApiAwake()).toBe(false);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'x', error: 'conversion_failed' }), { status: 422 })));
      await expect(api.convertDocument(docx())).rejects.toMatchObject({ code: 'conversion_failed' });
      expect(wake.isApiAwake()).toBe(true);
    });
  });

  test('the converted PDF opens like any PDF', async () => {
    const bytes = await makePdf({ pages: 3 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes, { status: 200 })));
    const pdf = await api.convertDocument(docx('carta.docx'));
    const opened = await api.openPdf(pdf);
    expect(opened.name).toBe('carta');
    expect(opened.pages).toHaveLength(3);
    vi.unstubAllGlobals();
  });
});

describe('pdf api: shrinkToFit (send over 10 MB)', () => {
  const sized = n => new Uint8Array(n);
  test('tries Recomendada, then Máxima, and stops once it fits', async () => {
    const { shrinkToFit } = await import('./index.js');
    const compress = vi.fn(async (bytes, level) => ({ bytes: sized(level === 'medium' ? 80 : 40) }));
    expect((await shrinkToFit(sized(100), 50, { compress })).length).toBe(40);
    expect(compress.mock.calls.map(c => c[1])).toEqual(['medium', 'high']);
    compress.mockClear();
    expect((await shrinkToFit(sized(100), 90, { compress })).length).toBe(80);
    expect(compress.mock.calls.map(c => c[1])).toEqual(['medium']);
  });
  test('leaves a PDF under the limit alone and keeps the smallest copy when none fits', async () => {
    const { shrinkToFit } = await import('./index.js');
    const compress = vi.fn(async () => ({ bytes: sized(70) }));
    expect((await shrinkToFit(sized(10), 50, { compress })).length).toBe(10);
    expect(compress).not.toHaveBeenCalled();
    expect((await shrinkToFit(sized(100), 50, { compress })).length).toBe(70);
  });
});
