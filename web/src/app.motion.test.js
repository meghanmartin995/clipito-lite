import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const ANA = { d_name: 'Ana Pérez Ruiz', d_dni: '12345678Z', d_address: 'Calle Mayor 1, Madrid', d_email: 'ana@example.com' };
const reduce = on => vi.stubGlobal('matchMedia', query => ({ matches: on && query.includes('prefers-reduced-motion'), media: query }));
let actions;
let animateCalls;

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.animate = function (...args) { animateCalls.push({ el: this, args }); return { finished: Promise.resolve(), cancel() {} }; };
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
});

beforeEach(async () => {
  animateCalls = [];
  localStorage.removeItem('clipito.details');
  $('#layer').innerHTML = '';
  $$('.toast').forEach(e => e.remove());
  await new Promise(r => setTimeout(r, 450));
});
afterEach(() => vi.unstubAllGlobals());

const label = () => $('#main').textContent.trim();
const goTo = async view => {
  location.hash = `#${view}`;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  await vi.waitFor(() => expect($(`#${view}`).classList.contains('on')).toBe(true));
};
const addAnnex = () => {
  const input = $('#pdfIn');
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'Anexo.docx')], configurable: true });
  input.dispatchEvent(new Event('change'));
};
const fillWindow = async () => {
  await vi.waitFor(() => expect($('#d_name')).not.toBeNull());
  $$('#layer .field input').forEach(input => { if (ANA[input.id] !== undefined) { input.value = ANA[input.id]; input.dispatchEvent(new Event('input')); } });
  $('#ds').click();
};

describe('motion in the sample document', () => {
  test('rellenar escalona los huecos', async () => {
    const asked = actions.run('fill', {}); // fill waits for the window of the details
    await fillWindow();
    await asked;
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    const blanks = $$('#pages .blank[contenteditable]');
    expect(blanks.length).toBeGreaterThan(1);
    const filling = blanks.filter(b => b.classList.contains('mo-fill'));
    expect(filling.length).toBe(blanks.length);
    expect(filling.map(b => b.style.animationDelay)).toEqual(filling.map((_, n) => `${n * 80}ms`));
    expect(blanks.some(b => b.classList.contains('typein'))).toBe(false);
    filling.forEach(b => b.dispatchEvent(new Event('animationend')));
    for (const b of filling) {
      expect(b.classList.contains('mo-fill')).toBe(false);
      expect(b.style.animationDelay).toBe('');
    }
  });

  test('firmar dibuja la firma', async () => {
    await actions.run('sign', {});
    await vi.waitFor(() => expect(label()).toBe('Descargar'));
    const draws = animateCalls.filter(c => c.args[1]?.duration === 400 && c.args[0][0].clipPath);
    expect(draws).toHaveLength(1);
    expect(draws[0].el.matches('.sig.write')).toBe(true);
    expect(draws[0].el.style.animation).toBe('none');
  });

  test('rotate_pages hace brillar las páginas giradas', async () => {
    expect(await actions.run('rotate_pages', { pages: [1], degrees: 90 })).toEqual({ ok: true });
    const sheet = $$('#pages .sheet')[0];
    const mini = $$('#rail .thumb .mini')[0];
    expect(sheet.classList.contains('mo-glow')).toBe(true);
    expect(mini.classList.contains('mo-glow')).toBe(true);
    expect($$('#pages .sheet')[1].classList.contains('mo-glow')).toBe(false);
    expect(animateCalls.some(c => c.args[1]?.duration === 380)).toBe(true);
    sheet.dispatchEvent(new Event('animationend'));
    mini.dispatchEvent(new Event('animationend'));
    expect(sheet.classList.contains('mo-glow')).toBe(false);
    expect(mini.classList.contains('mo-glow')).toBe(false);
  });

  test('move_page hace brillar la página de destino', async () => {
    await actions.run('move_page', { from: 1, to: 2 });
    expect($$('#pages .sheet')[1].classList.contains('mo-glow')).toBe(true);
  });

  test('delete_pages y undo no muestran brillo', async () => {
    await new Promise(r => setTimeout(r, 750)); // the glow of the previous test ends
    expect($$('.mo-glow')).toHaveLength(0);
    await actions.run('delete_pages', { pages: [1] });
    expect($$('.mo-glow')).toHaveLength(0);
    await actions.run('undo', {});
    expect($$('.mo-glow')).toHaveLength(0);
  });

  test('con reducir movimiento no hay animaciones', async () => {
    reduce(true);
    animateCalls = [];
    await actions.run('rotate_pages', { pages: [1], degrees: 90 });
    expect($$('.mo-glow')).toHaveLength(0);
    expect(animateCalls).toHaveLength(0);
    await actions.run('move_page', { from: 1, to: 2 });
    expect($$('.mo-glow, .mo-fill')).toHaveLength(0);
  });

  test('con reducir movimiento quitar una página y añadir un anexo no llaman a Element.animate', async () => {
    reduce(true);
    const before = $$('#pages .sheet').length;
    animateCalls = [];
    await actions.run('delete_pages', { pages: [1] });
    await vi.waitFor(() => expect($$('#pages .sheet')).toHaveLength(before - 1));
    addAnnex();
    await vi.waitFor(() => expect($$('#pages .sheet')).toHaveLength(before));
    await actions.run('move_page', { from: 1, to: 2 });
    expect(animateCalls).toHaveLength(0);
    expect($$('.mo-glow, .mo-fill, .mo-sweep')).toHaveLength(0);
  });

  test('sin reducir movimiento añadir un anexo y quitar una página pasan por animate', async () => {
    animateCalls = [];
    addAnnex();
    expect(animateCalls.some(c => c.args[1]?.duration === 400)).toBe(true);
    animateCalls = [];
    await actions.run('delete_pages', { pages: [1] });
    await vi.waitFor(() => expect(animateCalls.some(c => c.args[1]?.duration === 180)).toBe(true));
  });

  test('app.js solo llama a .animate( dentro de celebrate()', () => {
    const src = readFileSync(resolve(__dirname, 'prototype/app.js'), 'utf8').split('\n');
    const at = src.findIndex(l => l.startsWith('function celebrate('));
    expect(at).toBeGreaterThan(-1);
    const next = src.findIndex((l, n) => n > at && /^\S/.test(l) && !l.startsWith('}'));
    const outside = src.map((l, n) => [l, n + 1]).filter(([l, n]) => /\.animate\(/.test(l) && (n <= at || n > next));
    expect(outside.map(([, n]) => n)).toEqual([]);
  });
});

describe('motion on a real PDF', () => {
  const openPdf = async () => {
    const input = $('#fileIn');
    Object.defineProperty(input, 'files', { value: [asFile(await makePdf({ pages: 3 }), 'tres.pdf')], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => {
      expect($('#fname').textContent).toBe('tres');
      expect($$('#pages .sheet')).toHaveLength(3);
      expect($('#doc').classList.contains('on')).toBe(true);
    }, { timeout: 4000 });
  };

  test('abrir un PDF pasa la luz por la primera página y con reducir movimiento no', async () => {
    await openPdf();
    const first = $$('#pages .sheet')[0];
    expect(first.querySelectorAll(':scope > .mo-sweep')).toHaveLength(1);
    expect(first.querySelector('.mo-sweep').getAttribute('aria-hidden')).toBe('true');
    expect($$('#pages .mo-sweep')).toHaveLength(1);
    await vi.waitFor(() => expect($$('#pages .mo-sweep')).toHaveLength(0), { timeout: 3000 });
    reduce(true);
    await goTo('start');
    await goTo('doc');
    expect($$('#pages .mo-sweep')).toHaveLength(0);
  });

  test('con reducir movimiento quitar una página y mover no llaman a Element.animate', async () => {
    reduce(true);
    const before = $$('#pages .sheet').length;
    animateCalls = [];
    await actions.run('delete_pages', { pages: [1] });
    await vi.waitFor(() => expect($$('#pages .sheet')).toHaveLength(before - 1));
    await actions.run('move_page', { from: 1, to: 2 });
    expect(animateCalls).toHaveLength(0);
    expect($$('.mo-glow, .mo-fill, .mo-sweep')).toHaveLength(0);
  });

  test('sin reducir movimiento quitar una página pasa por animate', async () => {
    const before = $$('#pages .sheet').length;
    animateCalls = [];
    await actions.run('delete_pages', { pages: [1] });
    await vi.waitFor(() => expect(animateCalls.some(c => c.args[1]?.duration === 180)).toBe(true));
    await vi.waitFor(() => expect($$('#pages .sheet')).toHaveLength(before - 1));
  });

  test('con reducir movimiento todos los desplazamientos de la app son instantáneos, y sin él suaves', async () => {
    const seen = [];
    Element.prototype.scrollIntoView = function (opts) { seen.push(opts?.behavior); };
    Element.prototype.scrollTo = function (opts) { seen.push(opts?.behavior); };
    const thumb = i => $$('#rail .thumb')[i];
    try {
      for (const [on, behavior] of [[true, 'auto'], [false, 'smooth']]) {
        reduce(on);
        await openPdf();
        seen.length = 0;
        thumb(1).click(); // the page of a thumbnail
        thumb(0).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        thumb(0).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true })); // the moved page stays in view
        await actions.run('add_item', { type: 'check', page: 3 }); // the page asked for
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(seen.length).toBeGreaterThanOrEqual(4);
        expect([...new Set(seen)]).toEqual([behavior]);
        vi.unstubAllGlobals();
      }
    } finally {
      Element.prototype.scrollIntoView = () => {};
      Element.prototype.scrollTo = () => {};
    }
  });
});
