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
const chosen = () => items().filter(el => el.classList.contains('sel'));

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
  Object.defineProperty(input, 'files', { value: [asFile(await makePdf({ pages: 1 }), 'group.pdf')], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect($$('#pages .sheet .content')).toHaveLength(1), { timeout: 4000 });
});

const key = (k, init = {}) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const down = (target, init = {}) => target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 5, clientY: 5, ...init }));
const up = (init = {}) => window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, ...init }));
const move = (x, y) => window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
// a pointer event from a finger: jsdom has no PointerEvent, so pointerType is set by hand
const touch = (type, target, init = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 5, clientY: 5, ...init });
  Object.defineProperty(e, 'pointerType', { value: 'touch' });
  target.dispatchEvent(e);
};

// Three dates at three heights of the page, nothing selected.
async function threeDates() {
  key('Escape');
  for (let n = 0; n < 3; n++) {
    $('[data-add="date"]').click();
    $('#pages .sheet .content').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 50 + n * 40 }));
  }
  key('Escape');
  await vi.waitFor(() => expect(items().length).toBeGreaterThanOrEqual(3));
  return items().slice(-3);
}

beforeEach(() => {
  $('#layer').innerHTML = '';
  $$('.toast').forEach(e => e.remove());
});

describe('several placed elements at once', () => {
  test('Shift + click adds and takes out elements; Delete removes them all and one undo brings them back', async () => {
    const [a, b] = await threeDates();
    const before = items().length;
    down(a);
    up();
    down(b, { shiftKey: true });
    expect(chosen()).toEqual([a, b]);
    expect($('#pages').classList.contains('grp')).toBe(true);
    key('Delete');
    await vi.waitFor(() => expect(items()).toHaveLength(before - 2));
    key('z', { ctrlKey: true });
    await vi.waitFor(() => expect(items()).toHaveLength(before));
  });

  test('Shift + click on a chosen element takes it out, and one left is the usual selection', async () => {
    const [a, b] = await threeDates();
    down(a);
    up();
    down(b, { shiftKey: true });
    down(b, { shiftKey: true });
    expect(chosen()).toEqual([a]);
    expect($('#pages').classList.contains('grp')).toBe(false);
  });

  test('Escape clears the group', async () => {
    const [a, b, c] = await threeDates();
    down(a, { shiftKey: true });
    down(b, { shiftKey: true });
    down(c, { shiftKey: true });
    expect(chosen()).toHaveLength(3);
    key('Escape');
    expect(chosen()).toHaveLength(0);
    expect($('#pages').classList.contains('grp')).toBe(false);
  });

  test('a box dragged from an empty spot chooses every element it touches, and its click adds no text', async () => {
    await threeDates();
    const before = items().length;
    const content = $('#pages .sheet .content');
    down(content, { clientX: 0, clientY: 0 });
    move(20, 20); // jsdom puts every element at 0,0, so the box touches all of them
    expect($('.marquee')).not.toBeNull();
    up();
    content.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: 20, clientY: 20 }));
    expect($('.marquee')).toBeNull();
    expect(chosen()).toHaveLength(before);
    expect(items()).toHaveLength(before);
  });

  test('on a phone a long press starts the group, taps add elements and the bar removes them', async () => {
    vi.useFakeTimers();
    try {
      const [a, b] = await threeDates();
      const before = items().length;
      touch('pointerdown', a);
      vi.advanceTimersByTime(600);
      touch('pointerup', window);
      expect(chosen()).toEqual([a]);
      expect($('.toast.grpbar button').textContent).toBe('Borrar (1)');
      touch('pointerdown', b);
      touch('pointerup', window);
      expect(chosen()).toEqual([a, b]);
      const bar = $('.toast.grpbar button');
      expect(bar.textContent).toBe('Borrar (2)');
      bar.click();
      vi.advanceTimersByTime(200);
      expect(items()).toHaveLength(before - 2);
      expect($('.toast.grpbar')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  test('a short touch on an element is the usual selection, without the bar', async () => {
    const [a] = await threeDates();
    touch('pointerdown', a);
    touch('pointerup', window);
    expect(chosen()).toEqual([a]);
    expect($('.toast.grpbar')).toBeNull();
    expect($('#pages').classList.contains('grp')).toBe(false);
  });
});
