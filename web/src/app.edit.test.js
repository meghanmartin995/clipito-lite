import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile } from './test-support/fixtures.js';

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
const items = () => $$('#pages .pl');

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  const { start } = await import('./prototype/app.js');
  start();
  const input = $('#fileIn');
  Object.defineProperty(input, 'files', { value: [asFile(await makePdf({ pages: 1 }), 'edit.pdf')], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect($$('#pages .sheet .content')).toHaveLength(1), { timeout: 4000 });
});

beforeEach(() => {
  $('#layer').innerHTML = '';
  $$('.toast').forEach(e => e.remove());
});

// Chooses the kind in the plus menu and clicks on the first page.
const placeAt = kind => {
  $(`[data-add="${kind}"]`).click();
  $('#pages .sheet .content').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 }));
};
const pointerdown = target => {
  const e = new Event('pointerdown', { bubbles: true, cancelable: true });
  target.dispatchEvent(e);
};
// Fires copy and then paste with the same clipboard, as the browser does between the two keys.
const copyPaste = () => {
  let kept = '';
  const fire = type => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    e.clipboardData = { setData: (_t, v) => { kept = v; }, getData: () => kept };
    document.body.dispatchEvent(e);
  };
  fire('copy');
  fire('paste');
};

describe('placed elements', () => {
  test('the new text has the focus right after placing it, so the first key is not lost', () => {
    placeAt('text');
    const text = $('#pages .pltext');
    expect(text).not.toBeNull();
    expect(document.activeElement).toBe(text);
    text.textContent = 'Hola';
    text.dispatchEvent(new Event('input', { bubbles: true }));
    expect(text.textContent).toBe('Hola');
  });

  test('copy then paste of a chosen element adds a copy, even after typing in a placed text', () => {
    placeAt('date');
    placeAt('text'); // the focus stays in this text
    const typed = $$('#pages .pltext').at(-1);
    typed.textContent = 'Hola';
    typed.dispatchEvent(new Event('input', { bubbles: true }));
    expect(document.activeElement).toBe(typed);
    const before = items().length;
    const other = items().find(el => !el.querySelector('.pltext'));
    expect(other).toBeDefined();
    pointerdown(other); // choosing it must take the focus out of the text
    expect(other.classList.contains('sel')).toBe(true);
    expect(document.activeElement.closest('[contenteditable]')).toBeNull();
    copyPaste();
    expect(items()).toHaveLength(before + 1);
  });
});

describe('pens of the + menu', () => {
  const press = (type, target) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 60, clientY: 60, button: 0 });
    Object.defineProperty(e, 'pointerId', { value: 1 });
    Object.defineProperty(e, 'pointerType', { value: 'mouse' });
    target.dispatchEvent(e);
  };
  for (const kind of ['redact', 'white', 'hl', 'ink']) {
    test(`a click without a drag with ${kind} on places nothing, never a text, and the pen stays on until Esc`, async () => {
      $(`[data-add="${kind}"]`).click();
      expect(document.body.classList.contains('marking')).toBe(true);
      const content = $('#pages .sheet .content');
      const before = items().length;
      press('pointerdown', content);
      press('pointerup', window);
      await new Promise(r => setTimeout(r, 0));
      content.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 60, clientY: 60, detail: 1 }));
      expect(items()).toHaveLength(before);
      expect(document.body.classList.contains('marking')).toBe(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(document.body.classList.contains('marking')).toBe(false);
    });
  }
});
