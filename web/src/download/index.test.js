import { beforeEach, describe, expect, test, vi } from 'vitest';
import { startDownload, DOWNLOAD_EN, DOWNLOAD_PATTERNS, BREAKS_SIGNATURE, NOT_SMALLER } from './index.js';

const blobOf = size => new Blob([new Uint8Array(size)]);
const flush = () => new Promise(r => setTimeout(r, 0));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

let layer;
let host;
let mod;
let saved;
let toasts;
let urls;
let closed;
let errors;

const makeHost = (over = {}) => {
  const base = {
    pageCount: () => 3,
    currentPage: () => 2,
    selectedCount: () => 0,
    prepare: vi.fn(async ({ format, pages }) => ({ blob: blobOf(2048), filename: `doc ${format}-${pages}.${format === 'png' ? 'png' : 'pdf'}`, skipped: 0 })),
    save: vi.fn((blob, filename) => saved.push({ blob, filename })),
    modal: html => { layer.innerHTML = `<div class="modal">${html}</div>`; return layer.firstChild; },
    close: vi.fn(() => { layer.innerHTML = ''; closed += 1; }),
    toast: vi.fn((text, canUndo, action) => toasts.push({ text, canUndo, action })),
    lang: () => 'es',
    onError: vi.fn(error => errors.push(error)),
  };
  return { ...base, ...over };
};
const start = over => { host = makeHost(over); mod = startDownload(host); return mod; };
const q = sel => layer.querySelector(sel);
const go = () => q('[data-dl="go"]');
const chip = f => q(`[data-format="${f}"]`);
const seg = p => q(`[data-pages="${p}"]`);
const variant = v => q(`[data-variant="${v}"]`);

beforeEach(() => {
  layer = document.createElement('div');
  document.body.replaceChildren(layer);
  saved = []; toasts = []; urls = []; closed = 0; errors = [];
  URL.createObjectURL = vi.fn(() => { const u = `blob:addr-${urls.length + 1}`; urls.push(u); return u; });
  URL.revokeObjectURL = vi.fn();
});

describe('download window', () => {
  test('shows two format chips, the kinds of PDF, page counts and one button', () => {
    start().openDownload('pdf');
    expect(layer.querySelectorAll('[role="radiogroup"]')).toHaveLength(3);
    expect([...layer.querySelectorAll('[data-format]')].map(b => b.textContent)).toEqual(['PDF', 'Imágenes']);
    expect([...layer.querySelectorAll('[data-variant]')].map(b => b.textContent)).toEqual(['Normal', 'Más pequeño', 'Bloqueado']);
    expect(variant('plain').getAttribute('aria-checked')).toBe('true');
    expect([...layer.querySelectorAll('[data-pages]')].map(b => b.dataset.pages)).toEqual(['all', 'current']);
    expect(seg('all').textContent).toBe('Todas3');
    expect(seg('current').textContent).toBe('Esta página2');
    expect(q('.dl-cancel').textContent).toBe('Cancelar');
    expect(layer.querySelectorAll('.btn.primary')).toHaveLength(1);
    expect(go().textContent).toBe('Descargar');
    expect(layer.textContent).not.toMatch(/Registro/i);
    expect(q('.dl-note').hidden).toBe(true);
  });

  test('all is checked by default and selected is checked with two or more pages picked', () => {
    start().openDownload('pdf');
    expect(seg('all').getAttribute('aria-checked')).toBe('true');
    expect(seg('selected')).toBeNull();
    start({ selectedCount: () => 1 }).openDownload('pdf');
    expect(seg('selected')).toBeNull();
    start({ selectedCount: () => 2 }).openDownload('pdf');
    expect(seg('selected').textContent).toBe('Seleccionadas2');
    expect(seg('selected').getAttribute('aria-checked')).toBe('true');
    expect(seg('all').getAttribute('aria-checked')).toBe('false');
  });

  test('the format opens as asked and remembers the last one used', async () => {
    start().openDownload('png');
    expect(chip('png').getAttribute('aria-checked')).toBe('true');
    expect(chip('pdf').getAttribute('aria-checked')).toBe('false');
    mod.openDownload('pdf');
    expect(chip('pdf').getAttribute('aria-checked')).toBe('true');
    chip('png').click();
    go().click();
    await flush();
    mod.openDownload();
    expect(chip('png').getAttribute('aria-checked')).toBe('true');
  });

  test('a one-page document shows all and this page with 1', () => {
    start({ pageCount: () => 1, currentPage: () => 1 }).openDownload('pdf');
    expect(seg('all').textContent).toBe('Todas1');
    expect(seg('current').textContent).toBe('Esta página1');
  });

  test('cancel closes without saving', async () => {
    start().openDownload('pdf');
    q('.dl-cancel').click();
    await flush();
    expect(host.close).toHaveBeenCalledTimes(1);
    expect(host.save).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  test('every choice downloads what it names', async () => {
    for (const [format, pages] of [['pdf', 'all'], ['pdf', 'current'], ['png', 'current'], ['png', 'all']]) {
      start().openDownload('pdf');
      chip(format).click();
      seg(pages).click();
      go().click();
      await flush();
      expect(host.prepare).toHaveBeenLastCalledWith({ format, pages, variant: 'plain' });
    }
    expect(saved.map(s => s.filename)).toEqual(['doc pdf-all.pdf', 'doc pdf-current.pdf', 'doc png-current.png', 'doc png-all.png']);
  });
});

describe('size', () => {
  test('shows the size of the prepared file only for pdf', async () => {
    start().openDownload('pdf');
    expect(q('.dl-size').hidden).toBe(true);
    await flush();
    expect(q('.dl-size').hidden).toBe(false);
    expect(q('.dl-size').textContent).toBe('2,0 KB');
    expect(q('.dl-size').classList.contains('a-noi18n')).toBe(true);
    chip('png').click();
    await flush();
    expect(q('.dl-size').hidden).toBe(true);
    expect(host.prepare).not.toHaveBeenCalledWith(expect.objectContaining({ format: 'png' }));
  });

  test('uses MB from one megabyte and the language of the app', async () => {
    start({ prepare: async () => ({ blob: blobOf(1024 * 1024 * 3 + 1024 * 300), filename: 'a.pdf' }), lang: () => 'en' }).openDownload('pdf');
    await flush();
    expect(q('.dl-size').textContent).toBe('3.3 MB');
  });

  test('prepares at open and at each change of pages, once per choice', async () => {
    start().openDownload('pdf');
    seg('current').click();
    seg('all').click();
    await flush();
    expect(host.prepare.mock.calls.map(c => c[0].pages)).toEqual(['all', 'current']);
  });

  test('no size appears before the file exists', async () => {
    const d = deferred();
    start({ prepare: () => d.promise }).openDownload('pdf');
    await flush();
    expect(q('.dl-size').hidden).toBe(true);
    d.resolve({ blob: blobOf(5000), filename: 'x.pdf' });
    await flush();
    expect(q('.dl-size').hidden).toBe(false);
  });

  test('a late size of a previous choice is not shown', async () => {
    const first = deferred();
    const second = deferred();
    start({ prepare: vi.fn(({ pages }) => (pages === 'all' ? first : second).promise) }).openDownload('pdf');
    seg('current').click();
    second.resolve({ blob: blobOf(2048), filename: 'p.pdf' });
    await flush();
    expect(q('.dl-size').textContent).toBe('2,0 KB');
    first.resolve({ blob: blobOf(9 * 1024), filename: 'a.pdf' });
    await flush();
    expect(q('.dl-size').textContent).toBe('2,0 KB');
  });

  test('a late size after closing the window is not shown', async () => {
    const d = deferred();
    start({ prepare: () => d.promise }).openDownload('pdf');
    const size = q('.dl-size');
    layer.innerHTML = '';
    d.resolve({ blob: blobOf(2048), filename: 'x.pdf' });
    await flush();
    expect(size.hidden).toBe(true);
  });

  test('a demo document has no size', async () => {
    start({ prepare: async () => ({ filename: 'demo.pdf' }) }).openDownload('pdf');
    await flush();
    expect(q('.dl-size').hidden).toBe(true);
  });

  test('a failed background prepare shows no size nor error, and Descargar prepares again', async () => {
    const prepare = vi.fn().mockRejectedValueOnce(new Error('fallo')).mockResolvedValue({ blob: blobOf(2048), filename: 'ok.pdf' });
    start({ prepare }).openDownload('pdf');
    await flush();
    expect(q('.dl-size').hidden).toBe(true);
    expect(errors).toEqual([]);
    go().click();
    await flush();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(saved.map(s => s.filename)).toEqual(['ok.pdf']);
    expect(errors).toEqual([]);
  });

  test('Descargar reuses the file prepared for the size', async () => {
    start().openDownload('pdf');
    await flush();
    go().click();
    await flush();
    expect(host.prepare).toHaveBeenCalledTimes(1);
    expect(saved[0].blob.size).toBe(2048);
  });
});

describe('download and notice', () => {
  test('while it prepares, the window shows what it prepares, and the line goes when it is done or fails', async () => {
    const pending = deferred();
    const closes = [];
    const preparing = vi.fn((choice, slot) => { if (slot) slot.textContent = `preparando ${choice.variant}`; return { close: () => { closes.push(choice.variant); if (slot) slot.textContent = ''; } }; });
    start({ preparing, prepare: vi.fn(() => pending.promise) }).openDownload('pdf');
    variant('small').click();
    go().click();
    expect(preparing).toHaveBeenCalledTimes(1);
    expect(preparing.mock.calls[0][0]).toMatchObject({ format: 'pdf', variant: 'small' });
    expect(q('.dl-status').textContent).toBe('preparando small');
    pending.resolve({ blob: blobOf(10), filename: 'a.pdf', skipped: 0 });
    await flush();
    expect(closes).toEqual(['small']);
    expect(saved).toHaveLength(1);

    const failing = deferred();
    start({ preparing, prepare: vi.fn(() => failing.promise) }).downloadNow({ format: 'png', pages: 'all' });
    expect(preparing).toHaveBeenLastCalledWith({ format: 'png', pages: 'all' });
    failing.reject(new Error('x'));
    await flush();
    expect(closes).toEqual(['small', undefined]);
    expect(errors).toHaveLength(1);
  });

  test('two clicks on download save once', async () => {
    start().openDownload('pdf');
    go().click();
    go().click();
    await flush();
    await flush();
    expect(host.save).toHaveBeenCalledTimes(1);
    expect(toasts).toHaveLength(1);
    expect(closed).toBe(1);
  });

  test('the toast names the file and Open opens it in a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    start().openDownload('pdf');
    go().click();
    await flush();
    expect(toasts[0].text).toBe('Descargado · doc pdf-all.pdf');
    expect(toasts[0].action.label).toBe('Abrir');
    toasts[0].action.fn();
    expect(open).toHaveBeenCalledWith(urls.at(-1), '_blank', 'noopener');
    expect(closed).toBe(1);
    open.mockRestore();
  });

  test('the Open address is the module own, not the one used to save', async () => {
    start().openDownload('pdf');
    go().click();
    await flush();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(host.save).toHaveBeenCalledWith(expect.any(Blob), 'doc pdf-all.pdf');
  });

  test('a zip download has no Open', async () => {
    start().openDownload('png');
    go().click();
    await flush();
    expect(toasts[0].text).toBe('Descargado · doc png-all.png');
    start({ prepare: async () => ({ blob: blobOf(10), filename: 'doc (imágenes).zip' }) }).openDownload('png');
    go().click();
    await flush();
    expect(toasts.at(-1).text).toBe('Descargado · doc (imágenes).zip');
    expect(toasts.at(-1).action).toBeUndefined();
  });

  test('a demo document gives the notice with the name, no Open and no size', async () => {
    start({ prepare: async () => ({ filename: 'demo.pdf' }) }).openDownload('pdf');
    go().click();
    await flush();
    expect(host.save).not.toHaveBeenCalled();
    expect(toasts[0]).toEqual({ text: 'Descargado · demo.pdf', canUndo: false, action: undefined });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  test('skipped characters are told and Open stays', async () => {
    start({ prepare: async () => ({ blob: blobOf(10), filename: 'a.pdf', skipped: 2 }) }).openDownload('pdf');
    go().click();
    await flush();
    expect(toasts[0].text).toBe('Descargado · a.pdf · Algunos caracteres no se han podido escribir en el PDF');
    expect(toasts[0].action.label).toBe('Abrir');
  });

  test('a pending signature of the other person is still told', async () => {
    start({ waiting: () => 'Juan' }).openDownload('pdf');
    go().click();
    await flush();
    expect(toasts[0].text).toBe('Descargado · doc pdf-all.pdf · falta la firma de Juan');
    expect(toasts[0].action.label).toBe('Abrir');
  });

  test('each new download frees the previous address', async () => {
    start();
    await mod.downloadNow({ format: 'pdf', pages: 'all' });
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await mod.downloadNow({ format: 'pdf', pages: 'current' });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(urls[0]);
    await mod.downloadNow({ format: 'pdf', pages: 'all' });
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith(urls[1]);
  });

  test('downloadNow saves without opening the window', async () => {
    start();
    await mod.downloadNow({ format: 'pdf', pages: 'current' });
    expect(layer.innerHTML).toBe('');
    expect(host.save).toHaveBeenCalledTimes(1);
    expect(toasts[0].text).toBe('Descargado · doc pdf-current.pdf');
  });

  test('a failed prepare reports the error and saves nothing', async () => {
    const boom = new Error('boom');
    start({ prepare: async () => { throw boom; } }).openDownload('pdf');
    await flush();
    go().click();
    await flush();
    await flush();
    expect(errors).toEqual([boom]);
    expect(host.save).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    expect(closed).toBe(1);
    await mod.downloadNow({ format: 'pdf', pages: 'all' });
    expect(errors).toEqual([boom, boom]);
  });
});

describe('english', () => {
  const html = () => { start().openDownload('pdf'); return layer.innerHTML; };

  test('every text has an english entry', () => {
    start({ selectedCount: () => 2 }).openDownload('pdf');
    const texts = new Set();
    layer.querySelectorAll('h2, .dl-label, button span, .dl-chips button, .dl-cancel, [data-dl="go"]').forEach(el => texts.add(el.textContent.trim()));
    expect(texts.size).toBeGreaterThan(6);
    for (const t of texts) if (t !== 'PDF') expect(DOWNLOAD_EN, t).toHaveProperty([t]); // PDF reads the same in both languages
    expect(DOWNLOAD_EN.Abrir).toBe('Open');
    expect(html()).toContain('Descargar');
    expect(DOWNLOAD_EN.Descargar).toBeTruthy();
  });

  test('the notice pattern keeps the file name', () => {
    const t = text => DOWNLOAD_PATTERNS.reduce((out, [re, to]) => out.replace(re, to), text);
    expect(t('Descargado · Contrato (firmado) p2.pdf')).toBe('Downloaded · Contrato (firmado) p2.pdf');
    expect(t('Descargado · Contrato (imágenes).zip')).toBe('Downloaded · Contrato (imágenes).zip');
    expect(t('Descargado · a.pdf · falta la firma de Juan')).toBe('Downloaded · a.pdf · Juan hasn\'t signed yet');
    expect(t('Descargado · a.pdf · Algunos caracteres no se han podido escribir en el PDF')).toBe('Downloaded · a.pdf · Some characters could not be written to the PDF');
  });
});

describe('smaller, locked and the signature record', () => {
  const prepareImpl = async ({ format, variant: v = 'plain', pages }) => {
    if (format === 'record') return { blob: blobOf(1500), filename: 'doc (registro de firma).pdf', skipped: 0 };
    if (v === 'small') return { blob: blobOf(300 * 1024), filename: 'doc (reducido).pdf', skipped: 0, before: 2.4 * 1024 * 1024, after: 300 * 1024, smaller: true };
    if (v === 'locked') return { blob: blobOf(4096), filename: 'doc (bloqueado).pdf', skipped: 0 };
    return { blob: blobOf(2048), filename: `doc ${format}-${pages}.pdf`, skipped: 0 };
  };
  let prepare;
  beforeEach(() => { prepare = vi.fn(prepareImpl); });

  test('the kinds of PDF show only for PDF', () => {
    start().openDownload('pdf');
    expect(q('.dl-variant').hidden).toBe(false);
    chip('png').click();
    expect(q('.dl-variant').hidden).toBe(true);
    expect(q('.dl-pages').hidden).toBe(false);
  });

  test('smaller shows the real size before and after, and downloads the smaller file', async () => {
    start({ prepare }).openDownload('pdf');
    variant('small').click();
    seg('current').click();
    await flush();
    expect(prepare).toHaveBeenLastCalledWith({ format: 'pdf', variant: 'small', pages: 'current' });
    expect(q('.dl-size').textContent).toBe('2,4 MB → 300,0 KB');
    expect(q('.dl-note').hidden).toBe(true);
    go().click();
    await flush();
    expect(saved.map(s => s.filename)).toEqual(['doc (reducido).pdf']);
    expect(toasts[0].text).toBe('Descargado · doc (reducido).pdf');
  });

  test('when it does not get smaller, it says so and the normal file is downloaded', async () => {
    const same = vi.fn(async () => ({ blob: blobOf(2048), filename: 'doc.pdf', skipped: 0, before: 2048, after: 2048, smaller: false }));
    start({ prepare: same, certified: () => true }).openDownload('pdf');
    variant('small').click();
    await flush();
    expect(q('.dl-size').textContent).toBe('2,0 KB');
    expect(q('.dl-note').hidden).toBe(false);
    expect(q('.dl-note').textContent).toBe(NOT_SMALLER);
    go().click();
    await flush();
    expect(saved.map(s => s.filename)).toEqual(['doc.pdf']);
  });

  test('locked downloads the locked file and remembers the kind for the next time', async () => {
    start({ prepare }).openDownload('pdf');
    variant('locked').click();
    await flush();
    expect(q('.dl-size').textContent).toBe('4,0 KB');
    go().click();
    await flush();
    expect(saved.map(s => s.filename)).toEqual(['doc (bloqueado).pdf']);
    mod.openDownload('pdf');
    expect(variant('locked').getAttribute('aria-checked')).toBe('true');
  });

  test('with a digital signature, smaller and locked say they break it; the normal PDF does not', () => {
    start({ prepare, certified: () => true }).openDownload('pdf');
    expect(q('.dl-note').hidden).toBe(true);
    variant('locked').click();
    expect(q('.dl-note').hidden).toBe(false);
    expect(q('.dl-note').textContent).toBe(BREAKS_SIGNATURE);
    variant('small').click();
    expect(q('.dl-note').textContent).toBe(BREAKS_SIGNATURE);
    variant('plain').click();
    expect(q('.dl-note').hidden).toBe(true);
  });

  test('the signature record shows only with a signed send, hides the pages and downloads one page', async () => {
    start({ prepare }).openDownload('pdf');
    expect(chip('record')).toBeNull();
    start({ prepare, hasRecord: () => true }).openDownload('pdf');
    expect(chip('record').textContent).toBe('Registro de firma');
    chip('record').click();
    expect(q('.dl-pages').hidden).toBe(true);
    expect(q('.dl-variant').hidden).toBe(true);
    await flush();
    expect(prepare).toHaveBeenLastCalledWith({ format: 'record', variant: 'plain', pages: 'all' });
    expect(q('.dl-size').textContent).toBe('1,5 KB');
    go().click();
    await flush();
    expect(saved.map(s => s.filename)).toEqual(['doc (registro de firma).pdf']);
    // the record is not remembered as the format: the next window opens on PDF
    mod.openDownload();
    expect(chip('pdf').getAttribute('aria-checked')).toBe('true');
  });

  test('the new labels have English', () => {
    for (const label of ['Normal', 'Más pequeño', 'Bloqueado', 'Registro de firma', 'Tipo de PDF', BREAKS_SIGNATURE, NOT_SMALLER]) expect(DOWNLOAD_EN[label]).toBeTruthy();
  });
});
