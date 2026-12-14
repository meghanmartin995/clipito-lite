import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view and the handwriting render are replaced
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
vi.mock('./pdf/images.js', async importActual => ({ ...(await importActual()), pagePng: async () => new Blob(['png'], { type: 'image/png' }) }));
vi.mock('./sign/render.js', async importActual => ({ ...(await importActual()), handPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }), textPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }) }));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
let actions;
let downloads;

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
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
});

beforeEach(async () => {
  downloads = [];
  document.querySelectorAll('.toast').forEach(e => e.remove());
  document.querySelector('#layer').innerHTML = '';
  await new Promise(r => setTimeout(r, 450));
});

const thumbs = () => [...document.querySelectorAll('#rail .thumb')];
const openPdfFile = async (bytes, name, pages) => {
  const input = document.querySelector('#fileIn');
  Object.defineProperty(input, 'files', { value: [asFile(bytes, name)], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => {
    expect(document.querySelector('#fname').textContent).toBe(name.replace(/\.pdf$/, ''));
    expect(thumbs()).toHaveLength(pages);
  }, { timeout: 4000 });
};
const placed = page => [...document.querySelectorAll('#pages .sheet')[page].querySelectorAll('.pl')];
const key = (k, extra = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, ...extra }));
const toastText = () => document.querySelector('.toast')?.textContent ?? '';

describe('signing a real pdf in the app', () => {
  test('sign for me signs the sample contract above Fdo. El profesional', async () => {
    await openPdfFile(contract, 'contrato-servicios.pdf', 3);
    expect(placed(2)).toHaveLength(0);
    expect(await actions.run('sign', {})).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(placed(0)).toHaveLength(0);
    expect(placed(1)).toHaveLength(0);
    expect(document.querySelector('#main').textContent).toContain('Descargar');
  });

  test('clicking a selected signature changes every placed signature', async () => {
    await openPdfFile(contract, 'contrato-cambio.pdf', 3);
    await actions.run('sign', {});
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    const click = () => {
      const el = placed(2)[0];
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 }));
    };
    click(); // a signature just placed is already selected
    await vi.waitFor(() => expect(document.querySelector('#sigTxt')).not.toBeNull());
    document.querySelector('#sigTxt').value = 'Luis Gómez';
    document.querySelector('#ps').click();
    await vi.waitFor(() => expect(placed(2)[0].textContent).toContain('Luis Gómez'));
    expect(JSON.parse(localStorage.getItem('clipito.signing')).signature.text).toBe('Luis Gómez');
    localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  });

  test('without spots it asks to click and signs there', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'sin-sitios.pdf', 2);
    await actions.run('sign', {});
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true), { timeout: 4000 });
    expect(placed(0)).toHaveLength(0);
  });

  test('plus adds a date and a check that undo takes away', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'marcas.pdf', 2);
    expect(await actions.run('add_item', { type: 'date' })).toEqual({ ok: true });
    expect(placed(0)).toHaveLength(1);
    await actions.run('add_item', { type: 'text', text: 'Hola', page: 2 });
    expect(placed(1)).toHaveLength(1);
    key('z');
    expect(placed(1)).toHaveLength(0);
    key('z');
    expect(placed(0)).toHaveLength(0);
    key('z', { shiftKey: true });
    expect(placed(0)).toHaveLength(1);
  });

  test('forget in your details asks for the signature again', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'olvidar.pdf', 2);
    expect(JSON.parse(localStorage.getItem('clipito.signing')).signature.text).toBe('Ana Pérez');
    const { forgetSigning } = await import('./sign/index.js');
    forgetSigning();
    expect(localStorage.getItem('clipito.signing')).toBeNull();
    await actions.run('sign', {});
    await vi.waitFor(() => expect(document.querySelector('#sigTxt')).not.toBeNull());
    document.querySelector('#px').click();
  });

  test('ask_user with the signature window opens it', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'ventana.pdf', 1);
    expect(await actions.run('ask_user', { window: 'signature' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(document.querySelector('#sigTxt')).not.toBeNull());
    document.querySelector('#px').click();
  });

  test('download passes the added items and keeps the page', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'descarga.pdf', 2);
    await actions.run('add_item', { type: 'text', text: 'Hola mundo' });
    await actions.run('add_item', { type: 'date' });
    await actions.run('download', { format: 'pdf' });
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 4000 });
    const out = new Uint8Array(await downloads[0].blob.arrayBuffer());
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: out, useSystemFonts: true }).promise;
    const text = (await (await doc.getPage(1)).getTextContent()).items.map(i => i.str).join(' ');
    expect(text).toContain('Hola mundo');
    expect(doc.numPages).toBe(2);
    expect(toastText()).not.toMatch(/fallado/i);
  });
});
