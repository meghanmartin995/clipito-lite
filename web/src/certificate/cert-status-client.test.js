import { describe, expect, test, vi } from 'vitest';
import { createCertStatusClient } from './cert-status-client.js';

const reply = (status, body) => ({ status, ok: status === 200, json: async () => body });
const leaf = new Uint8Array([0x30, 3, 2, 1, 5]);
const issuer = new Uint8Array([0x30, 0]);

describe('cert-status client', () => {
  test('posts the leaf and issuer in base64 with the client id', async () => {
    const fetch = vi.fn(async () => reply(200, { status: 'good', notAfter: '2028-01-01T00:00:00Z' }));
    const client = createCertStatusClient({ baseUrl: 'http://api', fetch, clientId: () => 'abc' });
    expect(await client.check({ leaf, issuer })).toEqual({ status: 'good', notAfter: '2028-01-01T00:00:00Z' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api/api/cert-status');
    expect(init.headers['X-Client-Id']).toBe('abc');
    expect(JSON.parse(init.body)).toEqual({ leaf: btoa('\x30\x03\x02\x01\x05'), issuer: btoa('\x30\x00') });
  });

  test('without an issuer sends only the leaf', async () => {
    const fetch = vi.fn(async () => reply(200, { status: 'unknown', notAfter: '2028-01-01T00:00:00Z' }));
    await createCertStatusClient({ baseUrl: 'http://api', fetch, clientId: 'abc' }).check({ leaf, issuer: null });
    expect(Object.keys(JSON.parse(fetch.mock.calls[0][1].body))).toEqual(['leaf']);
  });

  test('throws on network failure, another status or an odd answer', async () => {
    const make = fetch => createCertStatusClient({ baseUrl: 'http://api', fetch, clientId: 'abc' });
    await expect(make(async () => { throw new Error('offline'); }).check({ leaf, issuer })).rejects.toThrow('offline');
    await expect(make(async () => reply(429, {})).check({ leaf, issuer })).rejects.toThrow('429');
    await expect(make(async () => reply(200, { status: 'maybe' })).check({ leaf, issuer })).rejects.toThrow();
  });

  test('aborts after about 4 seconds', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))));
      const pending = expect(createCertStatusClient({ baseUrl: 'http://api', fetch, clientId: 'abc' }).check({ leaf, issuer })).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(4000);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});
