import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { makePdf } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view only marks what it would draw
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const pl = page => [...document.querySelectorAll('#pages .sheet')[page].querySelectorAll('.pl')];

// The app starts from what is saved in IndexedDB: one file with state and one saved before the change.
beforeAll(async () => {
  const files = await import('./files/index.js');
  const bytes = await makePdf({ pages: 1 });
  const a = await files.saveSource('nuevo.pdf', bytes);
  const b = await files.saveSource('antiguo.pdf', bytes);
  const adds = [{ t: 'text', x: 20, y: 30, k: 1, text: 'Hola restaurado' }, { t: 'sig', x: 50, y: 60, k: 2 }];
  await files.saveFile({
    id: 'nuevo', name: 'nuevo', pages: [{ id: `${a}:0`, src: a, n: 0, rot: 0, adds }], sources: [a],
    fills: {}, pdfEdits: {}, filledOnce: true, stage: 'done', mine: 'sig', signedAt: 123,
  });
  await files.saveFile({ id: 'antiguo', name: 'antiguo', pages: [{ id: `${b}:0`, src: b, n: 0, rot: 0 }], sources: [b], fills: {}, pdfEdits: {}, filledOnce: false });
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  const { start } = await import('./prototype/app.js');
  start();
  await vi.waitFor(() => expect($$('[data-open]')).toHaveLength(2), { timeout: 4000 });
});

const openCard = async name => {
  $$('[data-open]').find(c => c.querySelector('b').textContent === name).click();
  await vi.waitFor(() => expect($('#fname').textContent).toBe(name), { timeout: 4000 });
  await vi.waitFor(() => expect($$('#pages .sheet').length).toBeGreaterThan(0), { timeout: 4000 });
};

describe('Archivos al cargar la app', () => {
  test('Tus archivos aparece con las tarjetas guardadas', () => {
    expect($('.files').hidden).toBe(false);
    expect($('#noFiles').hidden).toBe(true);
  });

  test('un archivo firmado y con texto se reabre con sus elementos, en la etapa guardada y sin Firmar por mí', async () => {
    await openCard('nuevo');
    expect(pl(0)).toHaveLength(2);
    expect(pl(0).some(e => e.textContent.includes('Hola restaurado'))).toBe(true);
    expect($('#main').textContent.trim()).not.toBe('Firmar por mí');
    expect($('#main').textContent).toContain('Descargar');
    $('[data-go="start"]').click();
  });

  test('un archivo guardado antes del cambio se abre sin elementos y con la etapa de filledOnce', async () => {
    await openCard('antiguo');
    expect(pl(0)).toHaveLength(0);
    // still in the fill stage: once the scan finds nothing to fill, the button reads Firmar por mí
    await vi.waitFor(() => expect($('#main').textContent.trim()).toMatch(/^(Rellenar|Firmar) por mí$/), { timeout: 4000 });
    $('[data-go="start"]').click();
  });
});
