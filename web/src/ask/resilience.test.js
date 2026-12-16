import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { createAskView } from './view.js';

const indexHtml = readFileSync(resolve(__dirname, '../../app/index.html'), 'utf8');

const $ = selector => document.querySelector(selector);
const reply = (status, body) => ({ status, json: async () => body });
const stubApi = (...responses) => {
  const fetchFake = vi.fn(async () => {
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', fetchFake);
  return fetchFake;
};
const send = text => {
  const input = $('#askIn');
  input.value = text;
  input.dispatchEvent(new Event('input'));
  $('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
};
let startFetch;
let startCalls;
const usage = () => localStorage.getItem('clipito.ask-usage');
const idle = () => vi.waitFor(() => expect($('#askOut .waiting, #askOut .waking')).toBeNull(), { timeout: 3000 });

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  // /healthz never answers: the box has to work without it and `awake` stays false.
  startCalls = [];
  startFetch = vi.fn(url => { startCalls.push(url); return new Promise(() => {}); });
  vi.stubGlobal('fetch', startFetch);
  const { start } = await import('../prototype/app.js');
  start();
  await vi.waitFor(() => expect(startFetch).toHaveBeenCalled());
  vi.unstubAllGlobals();
});

const SEEDED = 3;
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('clipito.ask-usage', JSON.stringify({ day: new Date().toISOString().slice(0, 10), used: SEEDED }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  $('.agent')?.remove();
});

describe('ask box while the API wakes up', () => {
  afterEach(() => vi.useRealTimers());

  test('pings healthz at start without blocking the box', () => {
    expect(startCalls).toHaveLength(1);
    expect(startCalls[0]).toMatch(/\/healthz$/);
    expect($('#askIn').disabled).toBe(false);
    expect($('#askOut .notice')).toBeNull();
  });

  test('shows waking after 4 seconds while healthz has not answered', async () => {
    vi.useFakeTimers();
    const answer = reply(200, { blocked: false, message: '', tool_calls: [{ name: 'answer', input: { text: 'listo' } }] });
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => setTimeout(() => resolve(answer), 5000))));
    send('hola');
    await vi.advanceTimersByTimeAsync(3900);
    expect($('#askOut .waking')).toBeNull();
    await vi.advanceTimersByTimeAsync(200);
    expect($('#askOut .waking .status-text')?.textContent).toBe('Despertando…');
    await vi.advanceTimersByTimeAsync(1500);
    expect($('#askOut .answer span')?.textContent).toBe('listo');
    expect($('#askOut .waking')).toBeNull();
    expect(JSON.parse(usage()).used).toBe(SEEDED + 1);
  });

  test('shows the unavailable line and keeps the counter after 60 seconds', async () => {
    vi.useFakeTimers();
    const fetchFake = vi.fn(async () => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', fetchFake);
    send('hola');
    await vi.advanceTimersByTimeAsync(2100);
    expect($('#askOut .waking .status-text')?.textContent).toBe('Despertando…');
    await vi.advanceTimersByTimeAsync(60000);
    expect($('#askOut .notice span')?.textContent).toContain('no está disponible');
    expect($('#askOut .waking')).toBeNull();
    const calls = fetchFake.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchFake).toHaveBeenCalledTimes(calls);
    expect(JSON.parse(usage()).used).toBe(SEEDED);
  });
});

describe('ask box with a sleeping or paused API', () => {
  test('budget_exhausted shows the pause line, the button opens the key panel and the counter is untouched', async () => {
    stubApi(reply(429, { detail: 'En pausa', error: 'budget_exhausted' }));
    send('rellénalo');
    await vi.waitFor(() => expect($('#askOut .notice')).not.toBeNull(), { timeout: 3000 });
    expect($('#askOut .notice span').textContent).toContain('en pausa');
    expect($('.ownkey').hidden).toBe(true);
    $('#askOut .notice button').click();
    expect($('.ownkey').hidden).toBe(false);
    expect(JSON.parse(usage()).used).toBe(SEEDED);
  });

  test('shows «Despertando…» while it retries, then follows the normal flow without the counter moving', async () => {
    const fetchFake = stubApi(reply(503, {}), reply(200, { blocked: false, message: '', tool_calls: [{ name: 'answer', input: { text: 'listo' } }] }));
    send('hola');
    await vi.waitFor(() => expect($('#askOut .waking .status-text')?.textContent).toBe('Despertando…'), { timeout: 3000 });
    expect($('#askOut .waking .status').getAttribute('role')).toBe('status');
    expect($('#askOut .waking .status-hint').textContent).toBe('El servidor se está despertando, unos segundos más');
    await vi.waitFor(() => expect($('#askOut .answer span')?.textContent).toBe('listo'), { timeout: 6000 });
    expect(fetchFake).toHaveBeenCalledTimes(2);
    expect($('#askOut .waking')).toBeNull();
    await idle();
  }, 10000);
});

describe('ask view texts', () => {
  const mount = () => {
    document.body.innerHTML = '<div id="askOut"></div><form id="askForm"><input id="askIn"><button class="go"></button></form>';
  };

  test('English texts and the notice button', () => {
    mount();
    const onClick = vi.fn();
    const view = createAskView(document, { lang: 'en' });
    view.showWaking();
    expect(document.querySelector('#askOut .waking .status-text').textContent).toBe('Waking up…');
    expect(document.querySelector('#askOut .waking .status-hint').textContent).toBe('The server is waking up, a few more seconds');
    view.showNotice(view.texts.paused, { label: view.texts.useOwnKey, onClick });
    expect(document.querySelector('#askOut .waking')).toBeNull();
    expect(document.querySelector('#askOut .notice span').textContent).toContain('paused');
    document.querySelector('#askOut .notice button').click();
    expect(onClick).toHaveBeenCalledTimes(1);
    view.showNotice(view.texts.asleep);
    expect(document.querySelector('#askOut .notice button')).toBeNull();
    expect(document.querySelector('#askOut .notice span').textContent).toContain('not available');
  });

  test('the waiting line says it reads the document, then that it thinks, and why after 3 s', () => {
    vi.useFakeTimers();
    mount();
    const view = createAskView(document);
    view.startWaiting();
    const text = () => document.querySelector('#askOut .waiting .status-text')?.textContent;
    const hint = () => document.querySelector('#askOut .waiting .status-hint');
    expect(text()).toBe('Leyendo el documento…');
    expect(document.querySelector('#askOut .waiting .status').getAttribute('aria-live')).toBe('polite');
    view.showThinking();
    expect(text()).toBe('Pensando la respuesta…');
    expect(hint().hidden).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(hint().hidden).toBe(false);
    expect(hint().textContent).toBe('Algunas peticiones tardan unos segundos');
    view.stopWaiting();
    expect(document.querySelector('#askOut').children.length).toBe(0);
    vi.useRealTimers();
  });

  test('stopWaiting removes the waking line', () => {
    mount();
    const view = createAskView(document);
    view.showWaking();
    view.stopWaiting();
    expect(document.querySelector('#askOut').children.length).toBe(0);
  });
});
