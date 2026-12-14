import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';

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

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
});

describe('web app', () => {
  test('index has the same ids as the prototype', () => {
    expect(staticIds(indexHtml)).toEqual(staticIds(protoHtml));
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
});
