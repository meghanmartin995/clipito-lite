import { describe, expect, test, vi } from 'vitest';
import { createMeClient } from './me-client.js';

const make = fetch => createMeClient({ baseUrl: 'http://api.test/', fetch, clientId: () => 'client-1' });

describe('me client', () => {
  test('DELETE /api/me with the client id and no body', async () => {
    const fetch = vi.fn(async () => ({ status: 204 }));
    expect(await make(fetch).forget()).toEqual({ ok: true });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/me');
    expect(init).toEqual({ method: 'DELETE', headers: { 'X-Client-Id': 'client-1' } });
  });

  test.each([[200, true], [404, false], [429, false], [500, false]])('status %i', async (status, ok) => {
    expect((await make(async () => ({ status })).forget()).ok).toBe(ok);
  });

  test('a network failure is a result, not an exception', async () => {
    expect(await make(async () => { throw new TypeError('network'); }).forget()).toEqual({ ok: false, reason: 'unavailable' });
  });
});
