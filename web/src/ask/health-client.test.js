import { describe, expect, test, vi } from 'vitest';
import { createHealthClient } from './health-client.js';

describe('health client', () => {
  test('gets /healthz and resolves true on 200', async () => {
    const fetch = vi.fn(async () => ({ status: 200 }));
    expect(await createHealthClient({ baseUrl: 'http://api.test/', fetch }).wake()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('http://api.test/healthz');
  });

  test('resolves false on any other status and never throws', async () => {
    expect(await createHealthClient({ baseUrl: 'http://api.test', fetch: async () => ({ status: 503 }) }).wake()).toBe(false);
    const down = async () => { throw new TypeError('fetch failed'); };
    expect(await createHealthClient({ baseUrl: 'http://api.test', fetch: down }).wake()).toBe(false);
  });
});
