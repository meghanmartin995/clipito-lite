import { describe, expect, test, vi } from 'vitest';
import { createFeedbackClient } from './feedback-client.js';

const TRACE_ID = '0123456789abcdef0123456789abcdef';
const make = fetch => createFeedbackClient({ baseUrl: 'http://api.test/', fetch });

describe('feedback client', () => {
  test('posts only trace_id and value with just Content-Type', async () => {
    const fetch = vi.fn(async () => ({ status: 200 }));
    expect(await make(fetch).record({ traceId: TRACE_ID, value: 0 })).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/feedback');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ trace_id: TRACE_ID, value: 0 });
  });

  test('another status becomes a result', async () => {
    for (const status of [422, 502, 500]) {
      const fetch = vi.fn(async () => ({ status }));
      expect(await make(fetch).record({ traceId: TRACE_ID, value: 1 })).toEqual({ ok: false, reason: 'unavailable' });
    }
  });

  test('network failure becomes a result', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect(await make(down).record({ traceId: TRACE_ID, value: 1 })).toEqual({ ok: false, reason: 'unavailable' });
  });
});
