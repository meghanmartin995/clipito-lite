import { beforeEach, describe, expect, test, vi } from 'vitest';
import { startDownload, DOWNLOAD_EN, DOWNLOAD_PATTERNS, BREAKS_SIGNATURE, FORMATS } from './index.js';

const blobOf = size => new Blob([new Uint8Array(size)]);
const flush = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

let layer;
let host;
let mod;
let saved;
let toasts;
let urls;
let closed;
let errors;

const ext = { pdf: 'pdf', jpg: 'jpg', png: 'png', docx: 'docx', xlsx: 'xlsx', pptx: 'pptx', txt: 'txt', md: 'md', html: 'html', epub: 'epub', record: 'pdf' };
const makeHost = (over = {}) => ({
  pageCount: () => 3,
  currentPage: () => 2,
  selectedCount: () => 0,
  prepare: vi.fn(async ({ format, pages }) => ({ blob: blobOf(2048), filename: `doc ${format}-${pages}.${ext[format]}`, skipped: 0 })),
  save: vi.fn((blob, filename) => saved.push({ blob, filename })),
  modal: html => { layer.innerHTML = `<div class="modal">${html}</div>`; return layer.firstChild; },
  close: vi.fn(() => { layer.innerHTML = ''; closed += 1; }),
  toast: vi.fn((text, canUndo, action) => toasts.push({ text, canUndo, action })),
  lang: () => 'es',
  onError: vi.fn(error => errors.push(error)),
  ...over,
});
const start = over => { host = makeHost(over); mod = startDownload(host); return mod; };
const q = sel => layer.querySelector(sel);
const go = () => q('[data-dl="go"]');
const fmt = f => q(`[data-format="${f}"]`);
const scope = v => q(`input[name="dlScope"][value="${v}"]`);
const level = l => q(`[data-level="${l}"]`);
const opt = name => q(`[data-opt="${name}"]`);
const change = (el, value) => {
  if (el.type === 'checkbox' || el.type === 'radio') el.checked = value ?? !el.checked;
  else el.value = value;
  el.dispatchEvent(new Event(el.type === 'text' || el.type === 'password' ? 'input' : 'change', { bubbles: true }));
};
const choice = () => host.prepare.mock.calls.at(-1)[0];

beforeEach(() => {
  layer = document.createElement('div');
  document.body.replaceChildren(layer);
  saved = []; toasts = []; urls = []; closed = 0; errors = [];
  URL.createObjectURL = vi.fn(() => { const u = `blob:addr-${urls.length + 1}`; urls.push(u); return u; });
  URL.revokeObjectURL = vi.fn();
});

describe('the window, as Exportar on the Mac', () => {
  test('format grid, pages, compression, the PDF options and one button', () => {
    start().openDownload('pdf');
    expect(q('h2').textContent).toBe('Descargar');
    expect([...layer.querySelectorAll('[data-format]')].map(b => b.textContent)).toEqual(['PDF', 'JPG', 'PNG', 'Word', 'Excel', 'PowerPoint', 'Texto', 'Markdown', 'HTML', 'EPUB']);
    expect(fmt('heic')).toBeNull();
    expect(q('.dl-more').open).toBe(false);
    expect(q('.dl-more > summary').textContent).toBe('Más opciones');
    expect(q('.dl-more').contains(opt('pageNumbers'))).toBe(true);
    expect(q('.dl-close').getAttribute('aria-label')).toBe('Cerrar');
    expect(fmt('pdf').getAttribute('aria-checked')).toBe('true');
    expect([...layer.querySelectorAll('input[name="dlScope"]')].map(r => r.value)).toEqual(['all', 'range']);
    expect(scope('all').checked).toBe(true);
    expect(scope('all').closest('label').textContent).toContain('Todas las páginas (3)');
    expect(q('.dl-range').placeholder).toBe('p. ej. 1-3, 5');
    expect([...layer.querySelectorAll('[data-level]')].map(b => b.firstChild.textContent)).toEqual(['No', 'Ligera', 'Recomendada', 'Máxima']);
    expect(level('').getAttribute('aria-checked')).toBe('true');
    expect([...layer.querySelectorAll('.dl-opt > span:first-child')].map(s => s.textContent)).toEqual(['Números de página', 'Marca de agua', 'Contraseña', 'Bloqueado', 'Para la administración', 'Dividir']);
    expect([...opt('pageNumbers').options].map(o => o.textContent)).toEqual(['Ninguno', '1, 2, 3', '1 / 3', 'Página 1 de 3', 'Page 1 of 3']);
    expect([...opt('gov').options].map(o => o.textContent)).toEqual(['No', 'Hasta 2 MB', 'Hasta 5 MB', 'Hasta 10 MB', 'Hasta 20 MB']);
    expect([...opt('split').options].map(o => o.textContent)).toEqual(['No dividir', 'Un PDF por página', 'Cada pocas páginas', 'Intervalos']);
    expect(opt('password').type).toBe('password');
    expect(q('.dl-check').textContent).toBe('Hacer buscables las páginas escaneadas');
    expect(layer.textContent).not.toMatch(/Firma digital|Registro|PDF\/A|lectores de pantalla/);
    expect(q('.dl-img').hidden).toBe(true);
    expect(q('.dl-cancel').textContent).toBe('Cancelar');
    expect(layer.querySelectorAll('.btn.primary')).toHaveLength(1);
    expect(go().textContent).toBe('Descargar');
    expect(q('.dl-note').hidden).toBe(true);
  });

  test('images show the resolution and no PDF options; text formats show only the pages', () => {
    start().openDownload('pdf');
    fmt('jpg').click();
    expect(q('.dl-img').hidden).toBe(false);
    expect(q('.dl-pdf').hidden).toBe(true);
    expect([...layer.querySelectorAll('[data-dpi]')].map(b => b.textContent)).toEqual(['72 dpi', '150 dpi', '300 dpi']);
    expect(q('[data-dpi="150"]').getAttribute('aria-checked')).toBe('true');
    for (const f of ['docx', 'xlsx', 'pptx', 'txt', 'md', 'html', 'epub']) {
      fmt(f).click();
      expect(q('.dl-img').hidden).toBe(true);
      expect(q('.dl-pdf').hidden).toBe(true);
      expect(q('.dl-scope').hidden).toBe(false);
    }
  });

  test('selected shows with two or more pages picked, and is checked', () => {
    start({ selectedCount: () => 1 }).openDownload('pdf');
    expect(scope('selected')).toBeNull();
    start({ selectedCount: () => 2 }).openDownload('pdf');
    expect(scope('selected').checked).toBe(true);
    expect(scope('selected').closest('label').textContent).toContain('Seleccionadas (2)');
  });

  test('every format downloads what it names, with its resolution', async () => {
    for (const [f] of FORMATS.filter(([f]) => f !== 'heic')) {
      start().openDownload(f);
      if (f === 'jpg') q('[data-dpi="300"]').click();
      go().click();
      await flush();
      expect(choice().format).toBe(f);
      if (f === 'jpg') expect(choice().dpi).toBe(300);
      expect(saved.at(-1).filename).toBe(`doc ${f}-all.${ext[f]}`);
    }
  });

  test('the format opens as asked and remembers the last one used', async () => {
    start().openDownload('png');
    expect(fmt('png').getAttribute('aria-checked')).toBe('true');
    fmt('md').click();
    go().click();
    await flush();
    mod.openDownload();
    expect(fmt('md').getAttribute('aria-checked')).toBe('true');
    expect(mod.lastFormat()).toBe('md');
  });

  test('arrow keys move through the formats', () => {
    start().openDownload('pdf');
    fmt('pdf').focus();
    fmt('pdf').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(fmt('jpg').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(fmt('jpg'));
  });

  test('HEIC is not offered, also when asked for', () => {
    start().openDownload('heic');
    expect(fmt('pdf').getAttribute('aria-checked')).toBe('true');
    expect(fmt('heic')).toBeNull();
  });

  test('the close button closes without saving', async () => {
    start().openDownload('pdf');
    q('.dl-close').click();
    await flush();
    expect(closed).toBe(1);
    expect(host.prepare).not.toHaveBeenCalled();
  });

  test('cancel closes without saving', async () => {
    start().openDownload('pdf');
    q('.dl-cancel').click();
    await flush();
    expect(closed).toBe(1);
    expect(host.prepare).not.toHaveBeenCalled();
  });
});

describe('pages', () => {
  test('a range is read into page indexes; typing in it checks Intervalo', async () => {
    start().openDownload('pdf');
    change(q('.dl-range'), '1, 3');
    expect(scope('range').checked).toBe(true);
    go().click();
    await flush();
    expect(choice()).toMatchObject({ pages: 'range', range: [0, 2] });
  });

  test('a wrong range says how to write it and keeps the window open', async () => {
    start().openDownload('pdf');
    change(q('.dl-range'), '2-9');
    go().click();
    await flush();
    expect(host.prepare).not.toHaveBeenCalled();
    expect(q('.dl-note').hidden).toBe(false);
    expect(q('.dl-note').textContent).toBe('Escribe un intervalo de páginas válido, como 1-3, 5');
    expect(document.activeElement).toBe(q('.dl-range'));
    change(q('.dl-range'), '2-3');
    expect(q('.dl-note').hidden).toBe(true);
    go().click();
    await flush();
    expect(choice().range).toEqual([1, 2]);
  });

  test('selected pages go as selected', async () => {
    start({ selectedCount: () => 2 }).openDownload('png');
    go().click();
    await flush();
    expect(choice()).toMatchObject({ format: 'png', pages: 'selected' });
  });
});

describe('compression', () => {
  const sizesHost = (over = {}) => ({
    sizes: vi.fn(async l => ({ '': { size: 2_000_000, smaller: false }, low: { size: 1_500_000, smaller: true }, medium: { size: 1_000_000, smaller: true }, high: { size: 2_000_000, smaller: false } })[l]),
    preview: vi.fn(async () => ({ smaller: true })),
    ...over,
  });

  test('each level shows its real size and what it saves', async () => {
    start(sizesHost()).openDownload('pdf');
    expect(level('medium').querySelector('small').textContent).toBe('…');
    await flush(10);
    expect(host.sizes.mock.calls.map(c => c[0])).toEqual(['', 'medium', 'low', 'high']);
    expect([...layer.querySelectorAll('small[data-size]')].map(s => s.textContent)).toEqual(['1,9 MB', '1,4 MB · −25 %', '977 KB · −50 %', '1,9 MB']);
  });

  test('a level downloads with that level and shows the close-up before and after', async () => {
    start(sizesHost()).openDownload('pdf');
    await flush(10);
    expect(q('.dl-compare').hidden).toBe(true);
    level('medium').click();
    await flush();
    expect(host.preview).toHaveBeenCalledWith('medium', q('.dl-before'), q('.dl-after'));
    expect(q('.dl-compare').hidden).toBe(false);
    expect(q('.dl-after-label').textContent).toBe('Comprimido');
    go().click();
    await flush();
    expect(choice().compress).toBe('medium');
  });

  test('a level that does not get smaller says so under its close-up', async () => {
    start(sizesHost({ preview: vi.fn(async () => ({ smaller: false })) })).openDownload('pdf');
    await flush(10);
    level('high').click();
    await flush();
    expect(q('.dl-after-label').textContent).toBe('Comprimido (no es más pequeño)');
  });

  test('a demo document has no sizes and no close-up', async () => {
    start(sizesHost({ sizes: vi.fn(async () => null) })).openDownload('pdf');
    await flush(10);
    expect([...layer.querySelectorAll('small[data-size]')].map(s => s.textContent)).toEqual(['', '', '', '']);
    level('low').click();
    await flush();
    expect(q('.dl-compare').hidden).toBe(true);
  });

  test('the sizes are read once per window and not for images', async () => {
    start(sizesHost()).openDownload('png');
    await flush(10);
    expect(host.sizes).not.toHaveBeenCalled();
    fmt('pdf').click();
    await flush(10);
    fmt('jpg').click();
    fmt('pdf').click();
    await flush(10);
    expect(host.sizes).toHaveBeenCalledTimes(4);
  });

  test('a late size after closing the window is not shown and stops the rest', async () => {
    const first = deferred();
    start({ sizes: vi.fn(() => first.promise) }).openDownload('pdf');
    q('.dl-cancel').click();
    first.resolve({ size: 10, smaller: false });
    await flush();
    expect(host.sizes).toHaveBeenCalledTimes(1);
  });
});

describe('PDF options', () => {
  test('page numbers, watermark, password, locked, searchable and split go with the choice', async () => {
    start().openDownload('pdf');
    change(opt('pageNumbers'), 'es');
    change(opt('watermark'), '  COPIA ');
    change(opt('password'), 'secreto');
    change(opt('locked'), true);
    change(opt('searchable'), true);
    change(opt('split'), 'every');
    expect(q('.dl-split-arg').hidden).toBe(false);
    expect(q('.dl-split-arg').value).toBe('2');
    go().click();
    await flush();
    expect(choice()).toMatchObject({ format: 'pdf', pageNumbers: 'es', watermark: 'COPIA', password: 'secreto', locked: true, searchable: true, gov: '' });
    expect(choice().split).toEqual([{ label: '1-2', pages: [0, 1] }, { label: '3', pages: [2] }]);
  });

  test('custom split ranges count the chosen pages, and a wrong one keeps the window open', async () => {
    start().openDownload('pdf');
    change(opt('split'), 'ranges');
    expect(q('.dl-split-arg').placeholder).toBe('p. ej. 1-3, 4-6');
    change(q('.dl-split-arg'), '1-2, 7');
    go().click();
    await flush();
    expect(host.prepare).not.toHaveBeenCalled();
    expect(q('.dl-note').textContent).toBe('Escribe intervalos como 1-3, 4-6');
    change(q('.dl-split-arg'), '1, 2-3');
    go().click();
    await flush();
    expect(choice().split).toEqual([{ label: '1', pages: [0] }, { label: '2-3', pages: [1, 2] }]);
  });

  test('government upload: searchable, no password, no lock, and the levels step aside', async () => {
    start().openDownload('pdf');
    change(opt('password'), 'x');
    change(opt('locked'), true);
    level('high').click();
    change(opt('gov'), '5');
    expect(q('.dl-gov-note').hidden).toBe(false);
    expect(q('.dl-gov-note').textContent).toBe('Con texto buscable, sin contraseña, un nombre de archivo sencillo y por debajo del tamaño que admite la sede.');
    expect(opt('password').disabled).toBe(true);
    expect(opt('password').value).toBe('');
    expect(opt('locked').disabled).toBe(true);
    expect(opt('searchable').checked).toBe(true);
    expect(level('high').disabled).toBe(true);
    go().click();
    await flush();
    expect(choice()).toMatchObject({ gov: '5', password: '', locked: false, searchable: true, compress: '' });
  });

  test('a choice that writes the PDF again says it breaks a digital signature; a plain PDF and images do not', () => {
    start({ certified: () => true }).openDownload('pdf');
    const note = q('.dl-note');
    expect(note.hidden).toBe(true);
    level('low').click();
    expect(note.textContent).toBe(BREAKS_SIGNATURE);
    level('').click();
    expect(note.hidden).toBe(true);
    change(opt('watermark'), 'COPIA');
    expect(note.hidden).toBe(false);
    fmt('png').click();
    expect(note.hidden).toBe(true);
    start({ certified: () => false }).openDownload('pdf');
    change(opt('locked'), true);
    expect(q('.dl-note').hidden).toBe(true);
  });
});

describe('firma digital', () => {
  test('shows only with a saved certificate, with its holder', () => {
    start({ certificate: () => '' }).openDownload('pdf');
    expect(opt('certificate')).toBeNull();
    start({ certificate: () => 'LAURA MARTÍN RUIZ' }).openDownload('pdf');
    expect(opt('certificate').closest('label').textContent).toBe('Firma digital · LAURA MARTÍN RUIZ');
  });

  test('ticked by default only when the document carries her firma digital', () => {
    start({ certificate: () => 'LAURA', selectedCount: () => 2 }).openDownload('pdf');
    expect(opt('certificate').checked).toBe(false);
    expect(scope('selected').checked).toBe(true);
    start({ certificate: () => 'LAURA', signedHere: () => true }).openDownload('pdf');
    expect(opt('certificate').checked).toBe(false);
    expect(opt('password').disabled).toBe(false);
    start({ certificate: () => 'LAURA', hasCertSignature: () => true }).openDownload('pdf');
    expect(opt('certificate').checked).toBe(true);
    expect(scope('all').checked).toBe(true);
    expect(opt('password').disabled).toBe(true);
  });

  test('checked, it takes all the pages and leaves out password, lock and split', () => {
    start({ certificate: () => 'LAURA', selectedCount: () => 2 }).openDownload('pdf');
    change(opt('split'), 'each');
    change(opt('certificate'), true);
    expect(scope('all').checked).toBe(true);
    expect(scope('selected').disabled).toBe(true);
    expect(opt('password').disabled).toBe(true);
    expect(opt('password').placeholder).toBe('No con firma digital');
    expect(opt('locked').disabled).toBe(true);
    expect(opt('split').disabled).toBe(true);
    expect(opt('split').value).toBe('');
  });

  test('Descargar closes the window, signs and downloads the signed file', async () => {
    const signed = deferred();
    start({ certificate: () => 'LAURA', signExport: vi.fn(() => signed.promise) }).openDownload('pdf');
    change(opt('pageNumbers'), 'n');
    change(opt('certificate'), true);
    go().click();
    await flush();
    expect(closed).toBe(1);
    expect(host.signExport).toHaveBeenCalledWith(expect.objectContaining({ certificate: true, pageNumbers: 'n', pages: 'all', split: null, password: '', locked: false }));
    expect(host.prepare).not.toHaveBeenCalled();
    signed.resolve({ blob: blobOf(5), filename: 'doc (firmado).pdf', skipped: 0 });
    await flush();
    expect(saved).toEqual([{ blob: expect.any(Blob), filename: 'doc (firmado).pdf' }]);
    expect(toasts[0].text).toBe('Descargado · doc (firmado).pdf');
  });

  test('already signed with the certificate as it is: Descargar downloads that PDF and signs nothing again', async () => {
    start({ certificate: () => 'LAURA', hasCertSignature: () => true, signedHere: () => true, signExport: vi.fn() }).openDownload('pdf');
    expect(opt('certificate').checked).toBe(true);
    go().click();
    await flush();
    expect(host.signExport).not.toHaveBeenCalled();
    expect(choice()).toMatchObject({ certificate: false, pages: 'all' });
    expect(saved).toHaveLength(1);
  });

  test('already signed, but a choice that rewrites the PDF signs again', async () => {
    start({ certificate: () => 'LAURA', hasCertSignature: () => true, signedHere: () => true, signExport: vi.fn(() => new Promise(() => {})) }).openDownload('pdf');
    change(opt('watermark'), 'COPIA');
    go().click();
    await flush();
    expect(host.signExport).toHaveBeenCalled();
    expect(host.prepare).not.toHaveBeenCalled();
  });

  test('closing the password field downloads nothing', async () => {
    start({ certificate: () => 'LAURA', signExport: vi.fn(async () => null) }).openDownload('pdf');
    change(opt('certificate'), true);
    go().click();
    await flush();
    expect(saved).toEqual([]);
    expect(toasts).toEqual([]);
  });
});

describe('the signature record', () => {
  test('shows only with a signed send, hides the pages and downloads the record', async () => {
    start().openDownload('pdf');
    expect(fmt('record')).toBeNull();
    start({ hasRecord: () => true }).openDownload('record');
    expect(fmt('record').textContent).toBe('Registro de firma');
    expect(fmt('record').getAttribute('aria-checked')).toBe('true');
    expect(q('.dl-scope').hidden).toBe(true);
    expect(q('.dl-pdf').hidden).toBe(true);
    go().click();
    await flush();
    expect(choice().format).toBe('record');
    expect(mod.lastFormat()).toBe('pdf');
  });
});

describe('download and notice', () => {
  test('while it prepares, the window shows what it prepares, and the line goes when it is done or fails', async () => {
    const pending = deferred();
    const closes = [];
    const preparing = vi.fn((choice, slot) => { if (slot) slot.textContent = `preparando ${choice.compress}`; return { close: () => { closes.push(choice.compress); if (slot) slot.textContent = ''; } }; });
    start({ preparing, prepare: vi.fn(() => pending.promise) }).openDownload('pdf');
    level('medium').click();
    go().click();
    expect(preparing).toHaveBeenCalledTimes(1);
    expect(preparing.mock.calls[0][0]).toMatchObject({ format: 'pdf', compress: 'medium' });
    expect(q('.dl-status').textContent).toBe('preparando medium');
    pending.resolve({ blob: blobOf(10), filename: 'a.pdf', skipped: 0 });
    await flush();
    expect(closes).toEqual(['medium']);
    expect(saved).toHaveLength(1);

    const failing = deferred();
    start({ preparing, prepare: vi.fn(() => failing.promise) }).downloadNow({ format: 'png', pages: 'all' });
    expect(preparing).toHaveBeenLastCalledWith({ format: 'png', pages: 'all' });
    failing.reject(new Error('x'));
    await flush();
    expect(closes).toEqual(['medium', undefined]);
    expect(errors).toHaveLength(1);
  });

  test('two clicks on download save once', async () => {
    start().openDownload('pdf');
    go().click();
    go().click();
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
    open.mockRestore();
  });

  test('a zip or a Word file has no Open', async () => {
    for (const filename of ['doc (imágenes).zip', 'doc (partes).zip', 'doc.docx', 'doc.md']) {
      start({ prepare: async () => ({ blob: blobOf(10), filename }) }).openDownload('pdf');
      go().click();
      await flush();
      expect(toasts.at(-1).text).toBe(`Descargado · ${filename}`);
      expect(toasts.at(-1).action).toBeUndefined();
    }
  });

  test('a demo document gives the notice with the name and no Open', async () => {
    start({ prepare: async () => ({ filename: 'demo.pdf' }) }).openDownload('pdf');
    go().click();
    await flush();
    expect(host.save).not.toHaveBeenCalled();
    expect(toasts[0]).toEqual({ text: 'Descargado · demo.pdf', canUndo: false, action: undefined });
  });

  test('skipped characters, no text, a size over the sede and a pending signature are told', async () => {
    start({ waiting: () => 'Juan', prepare: async () => ({ blob: blobOf(10), filename: 'a.pdf', skipped: 2, over: true }) }).openDownload('pdf');
    change(opt('gov'), '2');
    go().click();
    await flush();
    expect(toasts[0].text).toBe('Descargado · a.pdf · falta la firma de Juan · Algunos caracteres no se han podido escribir en el PDF · No baja de 2 MB');
    start({ prepare: async () => ({ blob: blobOf(10), filename: 'a.txt', empty: true }) }).openDownload('txt');
    go().click();
    await flush();
    expect(toasts.at(-1).text).toBe('Descargado · a.txt · No se ha encontrado texto');
  });

  test('each new download frees the previous address', async () => {
    start();
    await mod.downloadNow({ format: 'pdf', pages: 'all' });
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await mod.downloadNow({ format: 'pdf', pages: 'current' });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(urls[0]);
  });

  test('downloadNow saves a plain PDF without opening the window', async () => {
    start();
    await mod.downloadNow({ format: 'pdf', pages: 'current' });
    expect(layer.innerHTML).toBe('');
    expect(choice()).toMatchObject({ format: 'pdf', pages: 'current', compress: '', password: '', locked: false, split: null });
    expect(toasts[0].text).toBe('Descargado · doc pdf-current.pdf');
  });

  test('a failed prepare reports the error and saves nothing', async () => {
    const boom = new Error('boom');
    start({ prepare: async () => { throw boom; } }).openDownload('pdf');
    go().click();
    await flush();
    expect(errors).toEqual([boom]);
    expect(host.save).not.toHaveBeenCalled();
    expect(closed).toBe(1);
  });
});

describe('english', () => {
  test('every text of the window has an English entry', () => {
    start({ selectedCount: () => 2, hasRecord: () => true, certificate: () => 'LAURA' }).openDownload('pdf');
    const texts = new Set();
    layer.querySelectorAll('h2, .dl-label, [data-format], .dl-radios label > span:not(.a-noi18n), .dl-opt > span:first-child, option:not(.a-noi18n), .dl-check > span, figcaption, .dl-hint, .btn').forEach(el => {
      const t = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
      if (t) texts.add(t);
    });
    layer.querySelectorAll('[placeholder]').forEach(el => texts.add(el.placeholder));
    layer.querySelectorAll('[title], [aria-label]').forEach(el => { if (el.title) texts.add(el.title); if (el.getAttribute('aria-label')) texts.add(el.getAttribute('aria-label')); });
    const same = new Set(['PDF', 'JPG', 'PNG', 'HEIC', 'Word', 'Excel', 'PowerPoint', 'EPUB', 'Markdown', 'HTML', '1, 2, 3', '1 / 3', 'Página 1 de 3', 'Page 1 of 3']);
    expect(texts.size).toBeGreaterThan(25);
    for (const t of texts) if (!same.has(t)) expect(DOWNLOAD_EN, t).toHaveProperty([t]);
    for (const t of ['Comprimido (no es más pequeño)', 'No con firma digital', 'p. ej. 2', 'p. ej. 1-3, 4-6', 'Intervalos', 'Rompe la firma digital', 'Escribe un intervalo de páginas válido, como 1-3, 5', 'Escribe intervalos como 1-3, 4-6']) expect(DOWNLOAD_EN, t).toHaveProperty([t]);
  });

  test('the levels and Off are written in the language of the app', () => {
    start({ lang: () => 'en' }).openDownload('pdf');
    expect([...layer.querySelectorAll('[data-level] span')].map(s => s.textContent)).toEqual(['Off', 'Light', 'Recommended', 'Strongest']);
    expect(opt('gov').options[0].textContent).toBe('Off');
  });

  test('the notice pattern keeps the file name and translates what follows', () => {
    const t = text => DOWNLOAD_PATTERNS.reduce((out, [re, to]) => out.replace(re, to), text);
    expect(t('Descargado · Contrato (firmado) p2.pdf')).toBe('Downloaded · Contrato (firmado) p2.pdf');
    expect(t('Descargado · a.pdf · falta la firma de Juan')).toBe('Downloaded · a.pdf · Juan hasn\'t signed yet');
    expect(t('Descargado · a.pdf · Algunos caracteres no se han podido escribir en el PDF · No baja de 5 MB')).toBe('Downloaded · a.pdf · Some characters could not be written to the PDF · Still over 5 MB');
    expect(t('Descargado · a.md · No se ha encontrado texto')).toBe('Downloaded · a.md · No text found');
  });
});
