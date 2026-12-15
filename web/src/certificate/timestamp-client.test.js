import { describe, expect, test, vi } from 'vitest';
import { createTimestampClient } from './timestamp-client.js';

const digest = new Uint8Array(32).map((_, i) => i * 8 + 1);
const hexOf = d => Array.from(d, b => b.toString(16).padStart(2, '0')).join('');
const reply = (status, body) => ({ status, ok: status === 200, json: async () => body });

describe('timestamp client', () => {
  test('posts the lowercase hex digest with the client id and decodes the token', async () => {
    const fetch = vi.fn(async () => reply(200, { token: btoa('\x30\x03\x02\x01\x05') }));
    const client = createTimestampClient({ baseUrl: 'http://api', fetch, clientId: 'abc' });
    const token = await client.timestamp(digest);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api/api/timestamp');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers['X-Client-Id']).toBe('abc');
    expect(JSON.parse(init.body)).toEqual({ hash: hexOf(digest) });
    expect(Array.from(token)).toEqual([0x30, 3, 2, 1, 5]);
  });

  test('throws when the network fails, the status is not 200 or the token is not base64', async () => {
    const make = fetch => createTimestampClient({ baseUrl: 'http://api', fetch, clientId: 'abc' });
    await expect(make(async () => { throw new Error('offline'); }).timestamp(digest)).rejects.toThrow('offline');
    await expect(make(async () => reply(502, { error: 'timestamp_unavailable' })).timestamp(digest)).rejects.toThrow('502');
    await expect(make(async () => reply(200, {})).timestamp(digest)).rejects.toThrow();
    await expect(make(async () => reply(200, { token: '***' })).timestamp(digest)).rejects.toThrow();
  });

  test('aborts after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
      const client = createTimestampClient({ baseUrl: 'http://api', fetch, clientId: 'abc', timeoutMs: 20000 });
      const pending = expect(client.timestamp(digest)).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(20000);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});
