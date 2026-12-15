import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { asFile } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view and the handwriting render are replaced
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
vi.mock('./pdf/images.js', async importActual => ({ ...(await importActual()), pagePng: async () => new Blob(['png'], { type: 'image/png' }) }));
vi.mock('./sign/render.js', async importActual => ({ ...(await importActual()), handPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }), textPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }) }));

const root = resolve(__dirname, '../..');
const idsOf = html => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('[id]')].map(e => e.id).sort();
};
const indexHtml = readFileSync(resolve(root, 'web/app/index.html'), 'utf8');
const protoHtml = readFileSync(resolve(root, 'prototype.html'), 'utf8');
// ids that live in the static markup, ignoring the <script> content
const staticIds = html => idsOf(html.replace(/<script[\s\S]*?<\/script>/g, ''));

let actions;
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
});

describe('web app', () => {
  test('index has the same ids as the prototype', () => {
    expect(staticIds(indexHtml)).toEqual(staticIds(protoHtml));
  });

  test('título Clipito Lite y Archivos sin ejemplos', () => {
    expect(new DOMParser().parseFromString(indexHtml, 'text/html').title).toBe('Clipito Lite');
    expect($$('[data-open]')).toHaveLength(0);
  });

  test('el inicio sin archivos oculta Tus archivos y su aviso', () => {
    expect($('.files').hidden).toBe(true);
    expect($('#noFiles').hidden).toBe(true);
  });

  test('prototype registers valid tool names', () => {
    const names = actions.registered();
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(actions.TOOL_NAMES).toContain(n);
    expect(names).toEqual(expect.arrayContaining(['fill', 'sign', 'download']));
  });

  test('main button calls run with its mode', () => {
    const spy = vi.fn(() => ({ ok: true }));
    actions.register('fill', spy);
    const main = document.querySelector('#main');
    expect(main.textContent).toContain('Rellenar por mí');
    main.click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  const fakeApi = toolCalls => vi.stubGlobal('fetch', vi.fn(async () => ({
    status: 200,
    json: async () => ({ blocked: false, message: '', tool_calls: toolCalls }),
  })));
  const askBox = async text => {
    document.querySelector('#askIn').value = text;
    document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
  };

  test('ask box: sends the request to the API and runs the returned calls with run', async () => {
    const spy = vi.fn(() => ({ ok: true }));
    actions.register('download', spy);
    fakeApi([{ name: 'download', input: { format: 'pdf' } }]);
    await askBox('descárgalo en pdf');
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(spy.mock.calls[0][0]).toEqual({ format: 'pdf' });
    expect(fetch.mock.calls[0][0]).toMatch(/\/api\/ask$/);
    vi.unstubAllGlobals();
  });

  test('ask box: an answer call shows its text with textContent', async () => {
    fakeApi([{ name: 'answer', input: { text: '<b>hola</b>' } }]);
    await askBox('qué es esto?');
    await vi.waitFor(() => expect(document.querySelector('#askOut .answer span')?.textContent).toBe('<b>hola</b>'), { timeout: 3000 });
    expect(document.querySelector('#askOut b')).toBeNull();
    vi.unstubAllGlobals();
  });

  describe('con un PDF real firmado', () => {
    const contract = new Uint8Array(readFileSync(resolve(root, 'docs/samples/contrato-servicios.pdf')));

    test('enviar y móvil no se ven; el certificado sí', async () => {
      const input = $('#fileIn');
      Object.defineProperty(input, 'files', { value: [asFile(contract, 'contrato-servicios.pdf')], configurable: true });
      input.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect($$('#rail .thumb')).toHaveLength(3), { timeout: 4000 });
      expect(await actions.run('sign', {})).toEqual({ ok: true });
      await vi.waitFor(() => expect($$('#pages .pl').length).toBeGreaterThan(0), { timeout: 4000 });
      expect($('#main').textContent).toContain('Descargar');
      expect($('#sendBtn').hidden).toBe(true);
      expect($$('[data-act="send"], [data-act="remind"]')).toHaveLength(0);
      expect($('[data-add="cert"]').hidden).toBe(false);
      expect(await actions.run('send', {})).toMatchObject({ ok: false, reason: 'not_available' });
      expect(await actions.run('remind', {})).toMatchObject({ ok: false, reason: 'not_available' });
      expect(actions.registered()).not.toContain('send');
      expect(actions.registered()).not.toContain('remind');
      await actions.run('ask_user', { window: 'signature' });
      await vi.waitFor(() => expect($('#sigBody')).not.toBeNull());
      expect($('#layer .seg3').textContent).toContain('Escribir');
      expect($('#layer [data-m="phone"]')).toBeNull();
      expect($('#layer [data-m="cert"]')).toBeNull();
      expect($('#layer').textContent).not.toMatch(/Móvil|Certificado/);
      $('#px').click();
    });

    test('las tarjetas de Archivos llevan solo el nombre', () => {
      const cards = $$('[data-open]').filter(c => !c.hidden);
      expect(cards).toHaveLength(1);
      expect(cards[0].querySelector('b').textContent).toBe('contrato-servicios');
      expect(cards[0].querySelector('.fst')).toBeNull();
      expect(cards[0].textContent).not.toMatch(/irmado|Esperando|falta tu firma/);
    });
  });
});
