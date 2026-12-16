import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf, asFile, readFields, pageSizes } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view only marks what it would draw
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
vi.mock('./pdf/images.js', async importActual => ({ ...(await importActual()), pagePng: async () => new Blob(['png'], { type: 'image/png' }) }));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
let actions;
let downloads;
let files;

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  URL.createObjectURL = blob => { if (!downloads.some(d => d.blob === blob)) downloads.push({ blob }); return 'blob:x'; }; // the download module makes a second address of the same file for Abrir
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads[downloads.length - 1].name = this.download; });
  actions = await import('./actions.js');
  files = await import('./files/index.js');
  const { start } = await import('./prototype/app.js');
  start();
});

beforeEach(async () => {
  downloads = [];
  document.querySelectorAll('.toast').forEach(e => e.remove());
  document.querySelector('#layer').innerHTML = '';
  document.querySelector('#askOut').innerHTML = '';
  await new Promise(r => setTimeout(r, 450)); // lets a pending delete animation finish
});

const thumbs = () => [...document.querySelectorAll('#rail .thumb')];
const ids = () => thumbs().map(t => t.dataset.id);
const toastText = () => document.querySelector('.toast')?.textContent ?? '';
const cards = () => [...document.querySelectorAll('[data-open]')].filter(c => !c.hidden);
const chooseIn = async (selector, file) => {
  const input = document.querySelector(selector);
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
};
const openPdfFile = async (bytes, name, pages) => {
  await chooseIn('#fileIn', asFile(bytes, name));
  await vi.waitFor(() => {
    expect(document.querySelector('#fname').textContent).toBe(name.replace(/\.pdf$/, ''));
    expect(thumbs()).toHaveLength(pages);
  }, { timeout: 4000 });
};
const key = (k, extra = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, ...extra }));

describe('real pdf in the app', () => {
  test('opening a pdf shows its pages and thumbnails', async () => {
    const before = cards().length;
    await openPdfFile(await makePdf({ pages: 5 }), 'cinco.pdf', 5);
    expect(document.querySelectorAll('#pages .sheet')).toHaveLength(5);
    expect(document.querySelectorAll('#pages [data-real]')).toHaveLength(5);
    expect(ids().every(id => id.includes(':'))).toBe(true);
    expect(new Set(ids()).size).toBe(5);
    expect(document.querySelector('#fname').textContent).toBe('cinco');
    expect(cards()).toHaveLength(before + 1);
    await vi.waitFor(async () => expect((await files.listFiles()).some(f => f.name === 'cinco' && f.pages.length === 5)).toBe(true));
  });

  test('page changes undo and redo on a real pdf', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'tres.pdf', 3);
    const start = ids();
    await actions.run('move_page', { from: 3, to: 1 });
    const moved = ids();
    expect(moved).toEqual([start[2], start[0], start[1]]);
    await actions.run('rotate_pages', { pages: [2], degrees: 90 });
    expect(thumbs()).toHaveLength(3);
    await actions.run('delete_pages', { pages: [3] });
    await vi.waitFor(() => expect(ids()).toEqual([start[2], start[0]]));
    key('z');
    expect(ids()).toEqual(moved);
    key('z');
    expect(ids()).toEqual(moved);
    key('z');
    expect(ids()).toEqual(start);
    key('z', { shiftKey: true });
    expect(ids()).toEqual(moved);
  });

  test('page actions run on the real pdf', async () => {
    await openPdfFile(await makePdf({ pages: 3, size: [300, 400] }), 'acciones.pdf', 3);
    for (const [name, input] of [['rotate_pages', { pages: [1], degrees: 180 }], ['move_page', { from: 1, to: 2 }], ['delete_pages', { pages: [3] }], ['undo', {}], ['redo', {}]]) {
      const res = await actions.run(name, input);
      expect(res, name).toEqual(expect.objectContaining({ ok: true }));
    }
    await vi.waitFor(() => expect(thumbs()).toHaveLength(2));
    expect(await actions.run('delete_pages', { pages: [9] })).toMatchObject({ ok: false, reason: 'invalid_input' });
    expect(thumbs()).toHaveLength(2);
    const res = await actions.run('download', { format: 'page' });
    expect(res.ok).toBe(true);
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    const doc = await PDFDocument.load(new Uint8Array(await downloads[0].blob.arrayBuffer()));
    expect(doc.getPageCount()).toBe(1);
    expect(document.querySelector('#layer .modal')).toBeNull();
    await vi.waitFor(() => expect(toastText()).toContain('Descargado · acciones p1.pdf'));
  });

  test('deleting the only page left is refused', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'una.pdf', 1);
    await actions.run('delete_pages', { pages: [1] });
    expect(thumbs()).toHaveLength(1);
    expect(toastText()).toContain('al menos una página');
  });

  test('add file tile is an icon with its label', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'tile.pdf', 2);
    const tile = document.querySelector('#rail .addpdf');
    expect(tile).not.toBeNull();
    expect(tile.textContent.trim()).toBe('');
    expect(tile.querySelectorAll('svg')).toHaveLength(1);
    expect(tile.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
    expect(tile.getAttribute('aria-label')).toBe('Añadir archivo');
    expect(tile.title).not.toBe('');
    expect(document.querySelector('#rail').lastElementChild).toBe(tile);
  });

  test('adds a second pdf as pages and undo removes them', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'base.pdf', 2);
    await chooseIn('#pdfIn', asFile(await makePdf({ pages: 3 }), 'extra.pdf'));
    await vi.waitFor(() => expect(thumbs()).toHaveLength(5), { timeout: 4000 });
    expect(new Set(ids()).size).toBe(5);
    key('z');
    expect(thumbs()).toHaveLength(2);
    key('z', { shiftKey: true });
    expect(thumbs()).toHaveLength(5);
  });

  test('adding a file that is not a pdf to a real pdf changes nothing', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'base2.pdf', 2);
    await chooseIn('#pdfIn', new File(['hola'], 'nota.xyz', { type: 'application/octet-stream' }));
    await vi.waitFor(() => expect(toastText()).toContain('No se puede añadir este archivo'));
    expect(thumbs()).toHaveLength(2);
  });

  test('a damaged pdf is not opened, nor added to Archivos', async () => {
    const before = cards().length;
    const saved = (await files.listFiles()).length;
    await chooseIn('#fileIn', asFile(new TextEncoder().encode('%PDF-1.7\nroto'), 'roto.pdf'));
    await vi.waitFor(() => expect(toastText()).toContain('Este PDF está dañado y no se puede abrir. Pide otra copia.'));
    expect(cards()).toHaveLength(before);
    expect((await files.listFiles()).length).toBe(saved);
  });

  test('a pdf with a digital signature opens and warns', async () => {
    await openPdfFile(await makePdf({ pages: 2, signature: true }), 'firmado.pdf', 2);
    await vi.waitFor(() => expect(toastText()).toContain('firma digital'));
  });

  test('a password pdf asks once, says when it is wrong, and opens', async () => {
    await chooseIn('#fileIn', asFile(await makePdf({ pages: 2, password: 'clave' }), 'secreto.pdf'));
    const type = async (value, expectMsg) => {
      await vi.waitFor(() => expect(document.querySelector('#pwIn')).not.toBeNull(), { timeout: 4000 });
      if (expectMsg) expect(document.querySelector('#layer').textContent).toContain(expectMsg);
      const input = document.querySelector('#pwIn');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      document.querySelector('#pwo').click();
    };
    await type('mala');
    await vi.waitFor(() => expect(document.querySelector('#layer').textContent).toContain('Contraseña incorrecta'), { timeout: 4000 });
    await type('clave', 'Contraseña incorrecta');
    await vi.waitFor(() => expect(thumbs()).toHaveLength(2), { timeout: 4000 });
    await actions.run('rotate_pages', { pages: [1], degrees: 90 });
    expect(document.querySelector('#pwIn')).toBeNull();
  });

  test('cancelling the password opens nothing', async () => {
    const before = cards().length;
    await chooseIn('#fileIn', asFile(await makePdf({ pages: 1, password: 'clave' }), 'cancelar.pdf'));
    await vi.waitFor(() => expect(document.querySelector('#pwx')).not.toBeNull(), { timeout: 4000 });
    document.querySelector('#pwx').click();
    await new Promise(r => setTimeout(r, 200));
    expect(cards()).toHaveLength(before);
    expect(document.querySelector('#fname').textContent).not.toBe('cancelar');
  });

  const rename = name => {
    const fname = document.querySelector('#fname');
    fname.click();
    Object.defineProperty(fname, 'isContentEditable', { value: true, configurable: true }); // jsdom does not implement it
    fname.textContent = name;
    fname.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };
  const savedNames = async () => (await files.listFiles()).map(f => f.name);

  test('renaming is saved, removing and undoing brings it back', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'nombre.pdf', 2);
    await vi.waitFor(async () => expect(await savedNames()).toContain('nombre'));
    rename('Contrato nuevo');
    await vi.waitFor(async () => expect(await savedNames()).toContain('Contrato nuevo'));
    document.querySelector('.fgrid [data-open] .frm').click(); // the newest card is the open file
    await vi.waitFor(async () => expect(await savedNames()).not.toContain('Contrato nuevo'));
    [...document.querySelectorAll('.toast button')].find(b => b.textContent === 'Deshacer').click();
    await vi.waitFor(async () => expect(await savedNames()).toContain('Contrato nuevo'));
  });

  const fname = () => document.querySelector('#fname').textContent;
  const newestCard = () => document.querySelector('.fgrid [data-open]').dataset.open;
  const reopen = async (card, name) => {
    document.querySelector('[data-go="start"]').click();
    document.querySelector(`[data-open="${card}"]`).click();
    await vi.waitFor(() => {
      expect(fname()).toBe(name);
      expect(document.querySelector('#doc').classList.contains('on')).toBe(true);
    }, { timeout: 4000 });
  };

  test('undo survives switching to another document and back', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'primero.pdf', 3);
    const first = newestCard();
    const start = ids();
    await actions.run('move_page', { from: 1, to: 3 });
    const moved = ids();
    await openPdfFile(await makePdf({ pages: 2 }), 'segundo.pdf', 2);
    const second = newestCard();
    await actions.run('delete_pages', { pages: [2] });
    await vi.waitFor(() => expect(thumbs()).toHaveLength(1));

    await reopen(first, 'primero');
    expect(ids()).toEqual(moved);
    key('z');
    expect(ids()).toEqual(start);
    key('z', { shiftKey: true });
    expect(ids()).toEqual(moved);

    await reopen(second, 'segundo');
    expect(thumbs()).toHaveLength(1);
    key('z');
    expect(thumbs()).toHaveLength(2);
    key('z');
    expect(toastText()).toContain('Nada que deshacer');
  });

  test('renaming is one undo step, and redo brings the new name back', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'antes.pdf', 1);
    const card = newestCard();
    await vi.waitFor(async () => expect(await savedNames()).toContain('antes'));
    rename('Después');
    expect(toastText()).toContain('Nombre cambiado');
    await vi.waitFor(async () => expect(await savedNames()).toContain('Después'));
    key('z');
    expect(fname()).toBe('antes');
    await vi.waitFor(async () => {
      const names = await savedNames();
      expect(names).toContain('antes');
      expect(names).not.toContain('Después');
    });
    key('z', { shiftKey: true });
    expect(fname()).toBe('Después');
    await vi.waitFor(async () => expect(await savedNames()).toContain('Después'));
    document.querySelector('[data-go="start"]').click();
    expect(document.querySelector(`[data-open="${card}"] > b`).textContent).toBe('Después');
    await reopen(card, 'Después');
    // CB-04: the same name or an empty one is no step
    rename('Después');
    rename('   ');
    expect(fname()).toBe('Después');
    key('z');
    expect(fname()).toBe('antes');
    key('z');
    expect(toastText()).toContain('Nada que deshacer');
  });

  test('more than 40 changes undo back to the start', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'muchos.pdf', 2);
    const start = ids();
    for (let i = 0; i < 45; i++) await actions.run('move_page', { from: 1, to: 2 });
    expect(ids()).toEqual([start[1], start[0]]);
    for (let i = 0; i < 45; i++) key('z');
    expect(ids()).toEqual(start);
    key('z');
    expect(toastText()).toContain('Nada que deshacer');
  });

  test('Subir, Bajar and Alt+arrows move a page one place, and undo puts it back', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'mover.pdf', 3);
    const [a, b, c] = ids();
    const button = name => document.querySelector(`#rail [aria-label="${name}"]`);
    const alt = (i, k) => thumbs()[i].dispatchEvent(new KeyboardEvent('keydown', { key: k, altKey: true, bubbles: true, cancelable: true }));
    // CB-01: the first page cannot go up and the last cannot go down
    expect(button('Subir página 1')).toBeNull();
    expect(button('Bajar página 3')).toBeNull();
    expect(button('Bajar página 1').title).toBe('Bajar');
    expect(button('Subir página 2').title).toBe('Subir');
    expect(button('Bajar página 1').textContent.trim()).toBe('');

    button('Bajar página 1').click();
    expect(ids()).toEqual([b, a, c]);
    expect(toastText()).toContain('Página 1 movida a 2');
    expect(document.activeElement).toBe(thumbs()[1]);
    button('Subir página 3').click();
    expect(ids()).toEqual([b, c, a]);
    alt(2, 'ArrowUp');
    expect(ids()).toEqual([b, a, c]);
    expect(document.activeElement).toBe(thumbs()[1]);
    alt(1, 'ArrowRight');
    expect(ids()).toEqual([b, c, a]);
    alt(2, 'ArrowLeft');
    alt(1, 'ArrowDown');
    expect(ids()).toEqual([b, c, a]);
    alt(0, 'ArrowUp'); // nothing before the first page: no change and no undo step
    alt(2, 'ArrowDown');
    expect(ids()).toEqual([b, c, a]);

    // six moves, six undo steps
    key('z');
    expect(ids()).toEqual([b, a, c]);
    key('z');
    key('z');
    key('z');
    expect(ids()).toEqual([b, c, a]);
    key('z');
    expect(ids()).toEqual([b, a, c]);
    key('z');
    expect(ids()).toEqual([a, b, c]);
    key('z');
    expect(toastText()).toContain('Nada que deshacer');
  });

  test('CB-05: Deshacer todo of a request made in another document undoes nothing in the open one', async () => {
    const reply = { status: 200, json: async () => ({ blocked: false, message: '', tool_calls: [{ name: 'rotate_pages', input: { pages: [1], degrees: 90 } }, { name: 'move_page', input: { from: 1, to: 2 } }] }) };
    vi.stubGlobal('fetch', vi.fn(async () => reply));
    try {
      await openPdfFile(await makePdf({ pages: 2 }), 'peticion.pdf', 2);
      const asked = newestCard();
      const start = ids();
      const input = document.querySelector('#askIn');
      input.value = 'gira la primera y muévela';
      input.dispatchEvent(new Event('input'));
      document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect(document.querySelector('.agent button.undoall')).not.toBeNull(), { timeout: 3000 });
      expect(ids()).toEqual([start[1], start[0]]);

      await openPdfFile(await makePdf({ pages: 3 }), 'otra.pdf', 3);
      const other = ids();
      await actions.run('move_page', { from: 1, to: 3 });
      const moved = ids();
      document.querySelector('.agent button.undoall')?.click();
      expect(ids()).toEqual(moved);
      key('z'); // its own change still undoes
      expect(ids()).toEqual(other);

      await reopen(asked, 'peticion');
      expect(ids()).toEqual([start[1], start[0]]);
      key('z');
      expect(ids()).toEqual(start);
    } finally {
      vi.unstubAllGlobals();
      document.querySelector('.agent')?.remove();
    }
  });

  test('a digitally signed pdf warns again when reopened from Files and when added as pages', async () => {
    const signed = await makePdf({ pages: 1, signature: true });
    await openPdfFile(signed, 'con-firma.pdf', 1);
    const card = newestCard();
    expect(toastText()).toContain('Este PDF tiene firma digital');
    document.querySelectorAll('.toast').forEach(e => e.remove());
    await openPdfFile(await makePdf({ pages: 2 }), 'base-firma.pdf', 2);
    expect(toastText()).not.toContain('firma digital'); // CB-07

    await chooseIn('#pdfIn', asFile(signed, 'firma-de-hacienda.pdf'));
    await vi.waitFor(() => expect(thumbs()).toHaveLength(3), { timeout: 4000 });
    expect(toastText()).toContain('Este PDF tiene firma digital');
    expect(document.querySelector('.toast button')?.textContent).toBe('Deshacer');
    await chooseIn('#pdfIn', asFile(await makePdf({ pages: 1 }), 'sin-firma.pdf'));
    await vi.waitFor(() => expect(thumbs()).toHaveLength(4), { timeout: 4000 });
    expect(toastText()).toContain('sin-firma.pdf añadido');

    await reopen(card, 'con-firma');
    await vi.waitFor(() => expect(toastText()).toContain('Este PDF tiene firma digital'));
  });

  test('Tus archivos aparece con el primer archivo y se oculta al quitarlo', async () => {
    await files.forgetFiles();
    await openPdfFile(await makePdf({ pages: 1 }), 'seccion.pdf', 1);
    document.querySelector('[data-go="start"]').click();
    const section = document.querySelector('.files');
    expect(section.hidden).toBe(false);
    expect(cards().length).toBeGreaterThan(0);
    expect(document.querySelector('#noFiles').hidden).toBe(true);
    cards().forEach(c => c.querySelector('.frm').click());
    expect(cards()).toHaveLength(0);
    expect(section.hidden).toBe(true);
  });

  test('a rename made right after a page change is still the saved name', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'carrera.pdf', 3);
    await vi.waitFor(async () => expect(await savedNames()).toContain('carrera'));
    await actions.run('rotate_pages', { pages: [1], degrees: 90 });
    rename('Renombrado deprisa');
    await new Promise(r => setTimeout(r, 1200)); // the delayed save of the page list has run
    expect(await savedNames()).toContain('Renombrado deprisa');
    expect(await savedNames()).not.toContain('carrera');
  });

  const win = () => document.querySelector('#layer .modal');
  const chip = f => win().querySelector(`[data-format="${f}"]`);
  const scope = v => win().querySelector(`input[name="dlScope"][value="${v}"]`);
  const setOpt = (name, value) => {
    const el = name === 'range' ? win().querySelector('.dl-range') : win().querySelector(`[data-opt="${name}"]`);
    el.value = value;
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  const toggle = name => { const el = win().querySelector(`[data-opt="${name}"]`); el.checked = !el.checked; el.dispatchEvent(new Event('change', { bubbles: true })); };
  const goDownload = () => document.querySelector('#layer [data-dl="go"]').click();
  const pick = i => thumbs()[i].dispatchEvent(new MouseEvent('click', { metaKey: true, bubbles: true }));

  test('the download window offers only what works', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'ventana.pdf', 3);
    await actions.run('download', { format: 'pdf' });
    expect([...win().querySelectorAll('[data-format]')].map(b => b.dataset.format)).toEqual(['pdf', 'jpg', 'png', 'heic', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'html', 'epub']);
    expect([...win().querySelectorAll('input[name="dlScope"]')].map(r => r.value)).toEqual(['all', 'range']);
    expect(scope('all').checked).toBe(true);
    expect(scope('all').closest('label').textContent).toContain('(3)');
    expect(win().querySelectorAll('.btn.primary')).toHaveLength(1);
    expect(win().querySelector('.dl-cancel').textContent).toBe('Cancelar');
    expect([...win().querySelectorAll('[data-level]')].map(b => b.dataset.level)).toEqual(['', 'low', 'medium', 'high']);
    // no signed send: no signature record; no saved certificate: no firma digital; no made-up sizes
    expect(win().textContent).not.toMatch(/Registro de firma|Firma digital|2,4 MB|310 KB/i);
    expect(win().querySelector('[data-format="record"], #dd')).toBeNull();
    // the real size of the PDF as it is
    await vi.waitFor(() => expect(win().querySelector('small[data-size=""]').textContent).toMatch(/^\d+ KB$/), { timeout: 5000 });
  });

  test('a locked pdf has no form and cannot be changed without the owner password', async () => {
    await openPdfFile(await makePdf({ pages: 2, fields: [{ name: 'nombre', value: 'Laura' }] }), 'bloquear.pdf', 2);
    await actions.run('download', { format: 'pdf' });
    toggle('locked');
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 5000 });
    expect(downloads[0].name).toBe('bloquear (bloqueado).pdf');
    const bytes = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect((await PDFDocument.load(bytes, { ignoreEncryption: true })).isEncrypted).toBe(true);
    const doc = await PDFDocument.load(bytes, { password: '' });
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  test('a compressed pdf of a text document keeps its bytes and its name', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'texto.pdf', 2);
    await actions.run('download', { format: 'pdf' });
    win().querySelector('[data-level="high"]').click();
    await vi.waitFor(() => expect(win().querySelector('small[data-size="high"]').textContent).not.toBe('…'), { timeout: 5000 });
    expect(win().querySelector('small[data-size="high"]').textContent).toBe(win().querySelector('small[data-size=""]').textContent);
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 5000 });
    expect(downloads[0].name).toBe('texto.pdf');
  });

  test('page numbers, a watermark and a password reach the downloaded pdf', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'opciones.pdf', 2);
    await actions.run('download', { format: 'pdf' });
    setOpt('pageNumbers', 'es');
    setOpt('watermark', 'COPIA');
    setOpt('password', 'clave');
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 5000 });
    const bytes = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect((await PDFDocument.load(bytes, { ignoreEncryption: true })).isEncrypted).toBe(true);
    expect((await PDFDocument.load(bytes, { password: 'clave' })).getPageCount()).toBe(2);
  });

  test('pdf and all pages downloads the whole pdf', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'entero.pdf', 3);
    await actions.run('download', { format: 'pdf' });
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    expect(downloads[0].name).toBe('entero.pdf');
    expect((await PDFDocument.load(new Uint8Array(await downloads[0].blob.arrayBuffer()))).getPageCount()).toBe(3);
    expect(win()).toBeNull();
    expect(toastText()).toContain('Descargado · entero.pdf');
  });

  test('png of a range of one page downloads one png named after it', async () => {
    await openPdfFile(await makePdf({ pages: 3 }), 'imagen.pdf', 3);
    await actions.run('download', { format: 'pdf' });
    chip('png').click();
    setOpt('range', '2');
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    expect(downloads[0].name).toBe('imagen p2.png');
    expect(downloads[0].blob.type).toBe('image/png');
    expect(win()).toBeNull();
  });

  test('images with all pages downloads a zip without Open', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'zip.pdf', 2);
    await actions.run('download', { format: 'images' });
    expect(chip('png').getAttribute('aria-checked')).toBe('true');
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    expect(downloads[0].name).toBe('zip (imágenes).zip');
    expect(toastText()).toContain('Descargado · zip (imágenes).zip');
    expect([...document.querySelectorAll('.toast button')].some(b => b.textContent === 'Abrir')).toBe(false);
  });

  test('selected pages are preselected and downloaded', async () => {
    await openPdfFile(await makePdf({ pages: 4 }), 'seleccion.pdf', 4);
    pick(0);
    pick(2);
    await actions.run('download', { format: 'pdf' });
    expect(scope('selected').closest('label').textContent).toContain('Seleccionadas (2)');
    expect(scope('selected').checked).toBe(true);
    goDownload();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    expect(downloads[0].name).toBe('seleccion (extracto).pdf');
    expect((await PDFDocument.load(new Uint8Array(await downloads[0].blob.arrayBuffer()))).getPageCount()).toBe(2);
  });

  test('escape closes the download window without saving', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'esc.pdf', 2);
    await actions.run('download', { format: 'pdf' });
    expect(win()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(win()).toBeNull();
    await new Promise(r => setTimeout(r, 300));
    expect(downloads).toEqual([]);
  });

  test('the notice has Open, which opens the downloaded file in a new tab', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'abrir.pdf', 2);
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    await actions.run('download', { format: 'pdf' });
    goDownload();
    await vi.waitFor(() => expect(toastText()).toContain('Descargado · abrir.pdf'));
    [...document.querySelectorAll('.toast button')].find(b => b.textContent === 'Abrir').click();
    expect(open).toHaveBeenCalledWith('blob:x', '_blank', 'noopener');
    open.mockRestore();
  });

  test('download keeps the new order, the rotation and the form fields', async () => {
    await openPdfFile(await makePdf({ pages: 3, fields: [{ name: 'nombre', page: 0, value: 'Ana' }] }), 'campos.pdf', 3);
    await actions.run('move_page', { from: 3, to: 1 });
    await actions.run('rotate_pages', { pages: [2], degrees: 90 });
    await actions.run('download', { format: 'pdf' });
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    const out = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect((await pageSizes(out)).map(s => [s.w, s.rot])).toEqual([[320, 0], [300, 90], [310, 0]]);
    expect(await readFields(out)).toEqual([{ name: 'nombre', type: 'PDFTextField', value: 'Ana' }]);
  });
  test('la caja envía el texto de todas las páginas de un PDF real', async () => {
    const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
    expect(await actions.run('set_detail', { key: 'id', value: '12345678Z' })).toEqual({ ok: true });
    const fake = vi.fn(async () => ({ status: 200, json: async () => ({ blocked: false, message: '', tool_calls: [] }) }));
    vi.stubGlobal('fetch', fake);
    try {
      await openPdfFile(contract, 'contrato-caja.pdf', 3);
      document.querySelector('#askIn').value = '¿de qué va este contrato y cuánto cuesta?';
      document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect(fake).toHaveBeenCalledTimes(1), { timeout: 4000 });
      const body = JSON.parse(fake.mock.calls[0][1].body);
      // each page with its number and the current one; the API chooses which ones the model reads
      expect(body.pages.map(p => p.page)).toEqual([1, 2, 3]);
      expect(body.current_page).toBe(1);
      expect(body.page_count).toBe(3);
      expect(body.page_text).toBeUndefined();
      expect(body.note).toBeUndefined();
      expect(body.pages[1].text).toContain('1.800 €');
      const text = body.pages.map(p => p.text).join('\n');
      expect(text).toContain('{{dni}}');
      expect(text).not.toContain('12345678Z');
    } finally {
      vi.unstubAllGlobals();
      localStorage.removeItem('clipito.details');
    }
  });
  test('Rellenar por mí pregunta el lado del contrato de ejemplo y Firmar por mí firma en ese lado sin volver a preguntar', async () => {
    const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
    const pdf = await import('./pdf/index.js');
    const { pages } = await pdf.openPdf(asFile(contract, 'contrato-referencia.pdf'));
    const { spots, lines } = await pdf.findSignSpots(pages);
    const client = spots.find(s => s.label === 'Fdo. El cliente');
    const pro = spots.find(s => s.label === 'Fdo. El profesional');
    expect(pro.x).toBeGreaterThan(client.x);
    // the professional's blanks are in the contract: Rellenar por mí asks the side first; after «profesional», the signature goes on the professional's line, centred on it
    const rule = lines.find(l => l.page === pro.page && /^_{3,}$/.test(l.text) && l.x < pro.x && l.x1 > pro.x && l.y0 > pro.box.y1);
    expect(pro.y).toBeGreaterThan(pro.box.y1);
    expect(pro.y).toBeLessThan(rule.y0);

    const details = { name: 'Ana García López', dni: '00000000T', address: 'Calle de la Princesa de Éboli, número 123, 4.º B, 28050 Madrid, España', email: 'ana@example.com', phone: '600123123', iban: 'ES9121000418450200051332' };
    for (const [k, v] of Object.entries(details)) expect(await actions.run('set_detail', { key: k, value: v })).toEqual({ ok: true });
    try {
      await openPdfFile(contract, 'contrato-profesional.pdf', 3);
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Rellenar por mí'));
      await new Promise(r => setTimeout(r, 500));
      document.querySelector('#main').click();
      const sideButtons = () => [...document.querySelectorAll('.toast button')];
      await vi.waitFor(() => expect(sideButtons().map(b => b.textContent)).toEqual(['cliente', 'profesional']), { timeout: 4000 });
      expect(document.querySelector('.toast').textContent).toContain('¿Rellenas como cliente o como profesional?');
      expect(document.querySelectorAll('#pages .fillspot')).toHaveLength(0);
      sideButtons()[1].click();
      await vi.waitFor(() => expect(document.querySelectorAll('#pages .fillspot').length).toBeGreaterThan(0), { timeout: 4000 });
      expect(document.querySelector('#layer .modal')).toBeNull();
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Firmar por mí'), { timeout: 4000 });
      await new Promise(r => setTimeout(r, 500));
      document.querySelector('#main').click();
      await vi.waitFor(() => expect(document.querySelector('#sigTxt')).not.toBeNull(), { timeout: 4000 });
      expect(document.querySelector('.toast')?.textContent ?? '').not.toContain('¿Firmas');
      document.querySelector('#sigTxt').value = 'Ana García López';
      document.querySelector('#sigTxt').dispatchEvent(new Event('input'));
      document.querySelector('#ps').click();
      const sheet = () => document.querySelectorAll('#pages .sheet')[2];
      await vi.waitFor(() => expect(sheet().querySelectorAll('.pl')).toHaveLength(1), { timeout: 4000 });
      expect(document.querySelectorAll('#pages .sheet')[0].querySelectorAll('.pl')).toHaveLength(0);
      expect(document.querySelectorAll('#pages .sheet')[1].querySelectorAll('.pl')).toHaveLength(0);
      const placedEl = sheet().querySelector('.pl');
      const left = parseFloat(placedEl.style.left);
      const top = parseFloat(placedEl.style.top);
      expect(left).toBeCloseTo((rule.x + rule.x1) / 2, 0);
      expect(left).toBeGreaterThan(client.x + 10);
      expect(top).toBeGreaterThan(pro.box.y1);
      expect(top).toBeLessThan(rule.y1);
    } finally {
      localStorage.removeItem('clipito.details');
      document.querySelector('#layer').innerHTML = '';
    }
  }, 20000);
  test('con tu DNI impreso para el cliente, Rellenar por mí no escribe en los huecos del profesional y Firmar por mí firma como cliente', async () => {
    // 12345678Z is the client's DNI in the sample's own text: the person with that DNI is the client, so nothing is asked
    const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
    const pdf = await import('./pdf/index.js');
    const { spots } = await pdf.findSignSpots((await pdf.openPdf(asFile(contract, 'contrato-dni.pdf'))).pages);
    const client = spots.find(s => s.label === 'Fdo. El cliente');
    const pro = spots.find(s => s.label === 'Fdo. El profesional');
    for (const [k, v] of Object.entries({ name: 'Laura Martín Ruiz', dni: '12345678Z', address: 'Calle del Pez 14, 28004 Madrid', email: 'laura@example.com', phone: '600000000', iban: 'ES9121000418450200051332' })) {
      expect(await actions.run('set_detail', { key: k, value: v })).toEqual({ ok: true });
    }
    try {
      await openPdfFile(contract, 'contrato-mismo-dni.pdf', 3);
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Rellenar por mí'));
      await new Promise(r => setTimeout(r, 500));
      document.querySelector('#main').click();
      await vi.waitFor(() => expect(document.querySelectorAll('#pages .fillspot').length).toBeGreaterThan(0), { timeout: 4000 });
      expect(document.querySelector('.toast')?.textContent ?? '').not.toContain('¿Rellenas');
      // the professional's blanks stay empty, and are not missing: the date is the only thing written
      const written = [...document.querySelectorAll('#pages .fillspot')].filter(b => b.textContent.trim());
      expect(written.every(b => b.dataset.k === 'date')).toBe(true);
      expect(document.querySelectorAll('#pages .fillspot.missing')).toHaveLength(0);
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Firmar por mí'), { timeout: 4000 });
      await new Promise(r => setTimeout(r, 500));
      const sheet = () => document.querySelectorAll('#pages .sheet')[2];
      document.querySelector('#main').click();
      // the signature window opens unless a signature is already saved from an earlier test
      await vi.waitFor(() => expect(document.querySelector('#sigTxt') ?? sheet().querySelector('.pl')).not.toBeNull(), { timeout: 4000 });
      if (document.querySelector('#sigTxt')) {
        document.querySelector('#sigTxt').value = 'Laura Martín Ruiz';
        document.querySelector('#sigTxt').dispatchEvent(new Event('input'));
        document.querySelector('#ps').click();
      }
      await vi.waitFor(() => expect(sheet().querySelectorAll('.pl')).toHaveLength(1), { timeout: 4000 });
      const left = parseFloat(sheet().querySelector('.pl').style.left);
      expect(Math.abs(left - client.x)).toBeLessThan(Math.abs(left - pro.x));
    } finally {
      localStorage.removeItem('clipito.details');
      document.querySelector('#layer').innerHTML = '';
    }
  }, 20000);
  test('Firmar por mí empieza tras Firma del titular: con una firma ancha', async () => {
    const form = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/formulario-domiciliacion.pdf')));
    const pdf = await import('./pdf/index.js');
    const { pages } = await pdf.openPdf(asFile(form, 'formulario-referencia.pdf'));
    const { spots } = await pdf.findSignSpots(pages);
    const spot = spots.find(s => s.label === 'Firma del titular:');
    expect(spot.align).toBe('start');

    // jsdom lays nothing out: the width of the signature is the one the sign module measures for the saved signature
    try {
      for (const [k, v] of Object.entries({ name: 'Ana García López', dni: '00000000T', address: 'Calle del Pez 14, 28004 Madrid', iban: 'ES9121000418450200051332', email: 'ana@example.com', phone: '600123123' })) expect(await actions.run('set_detail', { key: k, value: v })).toEqual({ ok: true });
      await openPdfFile(form, 'formulario-titular.pdf', 1);
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Rellenar por mí'));
      await new Promise(r => setTimeout(r, 500));
      document.querySelector('#main').click();
      await vi.waitFor(() => expect(document.querySelector('#main').textContent.trim()).toBe('Firmar por mí'), { timeout: 4000 });
      await new Promise(r => setTimeout(r, 500));
      document.querySelector('#main').click();
      // a signature saved by an earlier test is placed at once; otherwise the window asks for one
      await vi.waitFor(() => expect(document.querySelector('#sigTxt') || document.querySelector('#pages .pl')).not.toBeNull(), { timeout: 4000 });
      if (document.querySelector('#sigTxt')) {
        document.querySelector('#sigTxt').value = 'Ana García López';
        document.querySelector('#sigTxt').dispatchEvent(new Event('input'));
        document.querySelector('#ps').click();
      }
      const sheet = () => document.querySelectorAll('#pages .sheet')[0];
      await vi.waitFor(() => expect(sheet().querySelectorAll('.pl')).toHaveLength(1), { timeout: 4000 });
      const placed = sheet().querySelector('.pl');
      const { recallSigning } = await import('./sign/index.js');
      const { handWidth, readPngDataUrl } = await import('./sign/render.js');
      const { signatureWidth } = await import('./sign/items.js');
      const mine = recallSigning().signature;
      const width = signatureWidth(mine, { handEm: mine.text ? await handWidth(mine.text) : 0, png: mine.png ? readPngDataUrl(mine.png) : null });
      expect(width).toBeGreaterThan(30);
      // a wide signature starts where the site says, after the label, and ends inside the margin
      const edge = parseFloat(placed.style.left) - width / 2;
      expect(edge).toBeGreaterThanOrEqual(spot.box.x1);
      expect(edge).toBeCloseTo(spot.x, 0);
      expect(edge + width).toBeLessThanOrEqual(98);
      expect(parseFloat(placed.style.top)).toBeCloseTo(spot.y, 0);
    } finally {
      localStorage.removeItem('clipito.details');
      document.querySelector('#layer').innerHTML = '';
    }
  }, 20000);
});
