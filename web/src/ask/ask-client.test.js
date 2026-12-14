import { describe, expect, test, vi } from 'vitest';
import { createAskClient } from './ask-client.js';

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
    expect(result).toEqual({ ok: true, blocked: false, message: undefined, traceId: null, toolCalls: [{ name: 'fill', input: {} }] });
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
    expect(await make(reply(502, {})).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: true });
    expect(await make(reply(422, {})).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
    expect(await make(reply(500, {})).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });

  test('network failure and unreadable JSON do not count', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect(await make(down).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
    const bad = vi.fn(async () => ({ status: 200, json: async () => { throw new SyntaxError('x'); } }));
    expect(await make(bad).ask(input)).toEqual({ ok: false, reason: 'unavailable', counted: false });
  });
});
