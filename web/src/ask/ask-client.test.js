import { describe, expect, test, vi } from 'vitest';
import { createAskClient, readEvents } from './ask-client.js';

const reply = (status, body) => vi.fn(async () => ({ status, json: async () => body }));
const make = fetch => createAskClient({ baseUrl: 'http://api.test/', fetch, clientId: () => 'id-1' });
const input = { request: 'fill it', pageText: 'Hola {{name}}', pageCount: 2 };

describe('ask client', () => {
  test('posts the request with the client id', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [{ name: 'fill', input: {} }] });
    const result = await make(fetch).ask(input);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/ask');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Client-Id': 'id-1' });
    expect(JSON.parse(init.body)).toEqual({ request: 'fill it', page_text: 'Hola {{name}}', page_count: 2 });
    expect(result).toEqual({ ok: true, blocked: false, message: undefined, traceId: null, toolCalls: [{ name: 'fill', input: {} }], route: null, model: null, translation: null });
  });

  test('posts the pages, the current page and the note when they come, without page_text', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    const pages = [{ n: 1, text: 'Uno' }, { n: 2, text: 'Dos' }];
    await make(fetch).ask({ request: 'fill it', pageCount: 2, pages, currentPage: 2, note: 'Enviado a Laura.' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      request: 'fill it',
      page_count: 2,
      pages: [{ page: 1, text: 'Uno' }, { page: 2, text: 'Dos' }],
      current_page: 2,
      note: 'Enviado a Laura.',
    });
  });

  test('posts the conversation and its summary only when there is one (#211)', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    const history = [{ request: 'mi DNI es {{dni}}', result: 'Hecho: set_detail', extra: 'x' }];
    await make(fetch).ask({ ...input, history, historySummary: '- antes → Nada' });
    await make(fetch).ask({ ...input, history: [], historySummary: '' });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      history: [{ request: 'mi DNI es {{dni}}', result: 'Hecho: set_detail' }],
      history_summary: '- antes → Nada',
    });
    expect(Object.keys(JSON.parse(fetch.mock.calls[1][1].body))).not.toContain('history');
  });

  test('reads the route, null when absent or unknown', async () => {
    const route = value => make(reply(200, { blocked: false, tool_calls: [], route: value })).ask(input).then(result => result.route);
    expect(await route('rules')).toBe('rules');
    expect(await route('llm')).toBe('llm');
    expect(await route(null)).toBeNull();
    expect(await route('other')).toBeNull();
    expect((await make(reply(200, { blocked: false, tool_calls: [] })).ask(input)).route).toBeNull();
  });

  test('maps trace_id to traceId, null when absent or not a string', async () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect((await make(reply(200, { blocked: false, tool_calls: [], trace_id: id })).ask(input)).traceId).toBe(id);
    expect((await make(reply(200, { blocked: false, tool_calls: [], trace_id: null })).ask(input)).traceId).toBeNull();
    expect((await make(reply(200, { blocked: false, tool_calls: [], trace_id: 5 })).ask(input)).traceId).toBeNull();
  });

  test('returns the blocked message', async () => {
    const result = await make(reply(200, { blocked: true, message: 'No', tool_calls: [] })).ask(input);
    expect(result).toMatchObject({ ok: true, blocked: true, message: 'No', toolCalls: [] });
  });

  test('429 is limited with its detail', async () => {
    expect(await make(reply(429, { detail: 'Límite' })).ask(input))
      .toEqual({ ok: false, reason: 'limited', message: 'Límite' });
  });

  test('502 counts, 422 and other codes do not', async () => {
    expect(await make(reply(502, { detail: 'x' })).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: true });
    expect(await make(reply(503, { detail: 'x' })).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
    expect(await make(reply(422, {})).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
    expect(await make(reply(500, {})).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });

  test('network failure and a 502-504 without the API body are asleep and do not count', async () => {
    const asleep = { ok: false, reason: 'asleep', counted: false };
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect(await make(down).ask(input)).toEqual(asleep);
    for (const status of [502, 503, 504]) {
      expect(await make(reply(status, {})).ask(input)).toEqual(asleep);
      expect(await make(reply(status, { detail: 5 })).ask(input)).toEqual(asleep);
      const html = vi.fn(async () => ({ status, json: async () => { throw new SyntaxError('html'); } }));
      expect(await make(html).ask(input)).toEqual(asleep);
    }
  });

  test('an attempt past its time limit is cut and counts as asleep', async () => {
    vi.useFakeTimers();
    const hang = vi.fn((url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    const pending = make(hang).ask(input, { timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ ok: false, reason: 'asleep', counted: false });
    vi.useRealTimers();
  });

  test('429 with error budget_exhausted is its own result and does not count', async () => {
    expect(await make(reply(429, { detail: 'Pausa', error: 'budget_exhausted' })).ask(input))
      .toEqual({ ok: false, reason: 'budget_exhausted', counted: false });
    expect(await make(reply(429, { detail: 'Límite', error: 'limit_reached' })).ask(input))
      .toEqual({ ok: false, reason: 'limited', message: 'Límite' });
  });

  test('unreadable JSON does not count', async () => {
    const bad = vi.fn(async () => ({ status: 200, json: async () => { throw new SyntaxError('x'); } }));
    expect(await make(bad).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });
});

describe('ask client with an own key', () => {
  const withKey = (fetch, key) => createAskClient({ baseUrl: 'http://api.test/', fetch, clientId: () => 'id-1', ownKey: () => key });

  test('sends X-Api-Key with the saved key', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    await withKey(fetch, 'sk-ant-123').ask(input);
    expect(fetch.mock.calls[0][1].headers).toEqual({
      'Content-Type': 'application/json',
      'X-Client-Id': 'id-1',
      'X-Api-Key': 'sk-ant-123',
    });
  });

  test('does not send the header without a key', async () => {
    const empty = reply(200, { blocked: false, tool_calls: [] });
    await withKey(empty, '').ask(input);
    expect(empty.mock.calls[0][1].headers).not.toHaveProperty('X-Api-Key');
    const absent = reply(200, { blocked: false, tool_calls: [] });
    await make(absent).ask(input);
    expect(absent.mock.calls[0][1].headers).not.toHaveProperty('X-Api-Key');
  });

  test('reads the key on every request', async () => {
    let key = '';
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    const client = createAskClient({ baseUrl: 'http://api.test', fetch, clientId: () => 'id-1', ownKey: () => key });
    await client.ask(input);
    key = 'sk-ant-123';
    await client.ask(input);
    expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('X-Api-Key');
    expect(fetch.mock.calls[1][1].headers['X-Api-Key']).toBe('sk-ant-123');
  });

  test('keeps the key out of the body', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    await withKey(fetch, 'sk-ant-123').ask(input);
    expect(fetch.mock.calls[0][1].body).not.toContain('sk-ant-123');
  });

  test('401 with a key is key_rejected and does not count', async () => {
    expect(await withKey(reply(401, { detail: 'x' }), 'sk-ant-123').ask(input))
      .toEqual({ ok: false, reason: 'key_rejected', counted: false });
  });

  test('401 without a key is the generic unavailable result', async () => {
    expect(await make(reply(401, {})).ask(input))
      .toEqual({ ok: false, reason: 'unavailable', counted: false });
    expect(await withKey(reply(401, {}), '').ask(input))
      .toEqual({ ok: false, reason: 'unavailable', counted: false });
  });

  test('other codes keep their meaning with a key', async () => {
    expect(await withKey(reply(502, { detail: 'x' }), 'sk-ant-123').ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: true });
    expect(await withKey(reply(429, { detail: 'Límite' }), 'sk-ant-123').ask(input))
      .toEqual({ ok: false, reason: 'limited', message: 'Límite' });
    expect(await withKey(reply(422, {}), 'sk-ant-123').ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });
});

describe('ask client with the new fields', () => {
  test('maps actions_limit_reached', async () => {
    expect(await make(reply(429, { detail: 'Hoy ya no quedan acciones', error: 'actions_limit_reached' })).ask(input))
      .toEqual({ ok: false, reason: 'actions_limited', message: 'Hoy ya no quedan acciones' });
  });

  test('sends has_signature only when it is a boolean', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    const client = make(fetch);
    await client.ask({ ...input, hasSignature: false });
    await client.ask({ ...input, hasSignature: true });
    await client.ask({ ...input, hasSignature: undefined });
    const bodies = fetch.mock.calls.map(call => JSON.parse(call[1].body));
    expect(bodies[0].has_signature).toBe(false);
    expect(bodies[1].has_signature).toBe(true);
    expect('has_signature' in bodies[2]).toBe(false);
  });

  test('sends items only when it is a list, at most 200', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    const client = make(fetch);
    const item = { type: 'signature', page: 1, id: 'a1' };
    await client.ask({ ...input, items: [item] });
    await client.ask({ ...input, items: Array(250).fill(item) });
    await client.ask({ ...input });
    const bodies = fetch.mock.calls.map(call => JSON.parse(call[1].body));
    expect(bodies[0].items).toEqual([item]);
    expect(bodies[1].items).toHaveLength(200);
    expect('items' in bodies[2]).toBe(false);
  });

  test('sends translate_on_server only when asked', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    await make(fetch).ask({ ...input, translateOnServer: true });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ request: 'fill it', page_text: 'Hola {{name}}', page_count: 2, translate_on_server: true });
  });

  test('returns the model and the translation of the answer', async () => {
    const translation = { language: 'en', text: 'Hello', partial: true };
    const result = await make(reply(200, { blocked: false, tool_calls: [], model: 'claude-haiku-5-5', translation })).ask(input);
    expect(result).toMatchObject({ ok: true, model: 'claude-haiku-5-5', translation });
  });

  test('ignores a model or a translation that is not well formed', async () => {
    const result = await make(reply(200, { blocked: false, tool_calls: [], model: 7, translation: { language: 'en' } })).ask(input);
    expect(result).toMatchObject({ model: null, translation: null });
    expect((await make(reply(200, { blocked: false, tool_calls: [], model: '' })).ask(input)).model).toBeNull();
  });
});

describe('model and streaming (#216)', () => {
  const sse = text => ({ status: 200, headers: new Headers({ 'content-type': 'text/event-stream' }), body: new Response(text).body });

  test('sends the chosen model, only sonnet or haiku', async () => {
    const fetch = reply(200, { blocked: false, tool_calls: [] });
    await make(fetch).ask({ ...input, model: 'haiku' });
    await make(fetch).ask({ ...input, model: 'opus' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe('haiku');
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('model');
  });

  test('with onEvent asks for a stream, passes the progress on and returns the validated result', async () => {
    const events = [
      'event: step\ndata: {"type": "step", "name": "fill"}\n\n',
      'event: text\ndata: {"type": "text", "text": "Hola"}\n\n',
      'event: result\ndata: {"blocked": false, "model": "claude-sonnet-5-5", "tool_calls": [{"name": "fill", "input": {}}], "translation": {"language": "en", "text": "Hi", "model": "claude-haiku-5-5"}}\n\n',
    ].join('');
    const fetch = vi.fn(async () => sse(events));
    const seen = [];
    const result = await make(fetch).ask(input, { onEvent: event => seen.push(event) });
    expect(fetch.mock.calls[0][1].headers.Accept).toBe('text/event-stream');
    expect(seen).toEqual([{ type: 'step', name: 'fill' }, { type: 'text', text: 'Hola' }]);
    expect(result).toMatchObject({ ok: true, model: 'claude-sonnet-5-5', toolCalls: [{ name: 'fill', input: {} }] });
    expect(result.translation).toEqual({ language: 'en', text: 'Hi', partial: false, model: 'claude-haiku-5-5' });
  });

  test('a streamed error has the meaning of its status', async () => {
    const budget = 'event: error\ndata: {"status": 429, "detail": "x", "error": "budget_exhausted"}\n\n';
    expect(await make(vi.fn(async () => sse(budget))).ask(input, { onEvent: () => {} })).toEqual({ ok: false, reason: 'budget_exhausted', counted: false });
    const failed = 'event: error\ndata: {"status": 502, "detail": "No se pudo atender la petición"}\n\n';
    expect(await make(vi.fn(async () => sse(failed))).ask(input, { onEvent: () => {} })).toEqual({ ok: false, reason: 'unavailable', counted: true });
  });

  test('a stream cut before its result is unavailable, not asleep', async () => {
    const cut = 'event: step\ndata: {"type": "step", "name": "fill"}\n\n';
    expect(await make(vi.fn(async () => sse(cut))).ask(input, { onEvent: () => {} })).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });

  test('an event split across chunks is read whole', async () => {
    const encoder = new TextEncoder();
    const parts = ['event: res', 'ult\ndata: {"blocked": false, "tool_c', 'alls": []}\n', '\n'];
    const body = new ReadableStream({ start(controller) { parts.forEach(part => controller.enqueue(encoder.encode(part))); controller.close(); } });
    const result = await readEvents({ body }, () => {});
    expect(result).toEqual({ status: 200, body: { blocked: false, tool_calls: [] } });
  });
});
