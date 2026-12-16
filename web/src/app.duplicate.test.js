import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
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
const drawn = () => $$('#pages .sheet [data-real]').map(el => el.dataset.real);
let actions;

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
  const input = $('#fileIn');
  Object.defineProperty(input, 'files', { value: [asFile(await makePdf({ pages: 2 }), 'dup.pdf')], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect($$('#pages .sheet .content')).toHaveLength(2), { timeout: 4000 });
});

// #212: «Add two other pages with this same info» and «duplicate this page» from production.
describe('duplicate_pages', () => {
  test('puts the copies right after each page, drawn from the same page, and one undo takes them away', async () => {
    const [first, second] = drawn();
    expect(await actions.run('duplicate_pages', { pages: [1], copies: 2 })).toEqual({ ok: true });
    expect(drawn()).toEqual([first, first, first, second]);
    expect(await actions.run('undo', {})).toEqual({ ok: true });
    expect(drawn()).toEqual([first, second]);
  });

  test('without copies it adds one copy of each page asked for', async () => {
    const [first, second] = drawn();
    expect(await actions.run('duplicate_pages', { pages: [1, 2] })).toEqual({ ok: true });
    expect(drawn()).toEqual([first, first, second, second]);
    await actions.run('undo', {});
    expect(drawn()).toEqual([first, second]);
  });

  test('a page that does not exist or a wrong number of copies changes nothing', async () => {
    const before = drawn();
    expect(await actions.run('duplicate_pages', { pages: [5] })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(await actions.run('duplicate_pages', { pages: [1], copies: 0 })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(await actions.run('duplicate_pages', { pages: [1], copies: 11 })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(drawn()).toEqual(before);
  });
});
