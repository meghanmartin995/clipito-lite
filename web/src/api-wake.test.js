import { beforeEach, describe, expect, test, vi } from 'vitest';
import { WAKING_AFTER_MS, isApiAwake, markApiAwake, resetApiWake, wakeApi } from './api-wake.js';

beforeEach(() => resetApiWake());

describe('wakeApi', () => {
  test('gets /healthz once per page and marks the API awake on 200', async () => {
    const fetch = vi.fn(async () => ({ status: 200 }));
    expect(isApiAwake()).toBe(false);
    const first = wakeApi({ baseUrl: 'http://api.test/', fetch });
    const second = wakeApi({ baseUrl: 'http://api.test', fetch });
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('http://api.test/healthz');
    expect(isApiAwake()).toBe(true);
  });

  test('resolves false and leaves the API unknown on another status', async () => {
    await expect(wakeApi({ baseUrl: 'http://api.test', fetch: async () => ({ status: 503 }) })).resolves.toBe(false);
    expect(isApiAwake()).toBe(false);
  });

  test('does not ask again after a failure on the same page', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(wakeApi({ baseUrl: 'http://api.test', fetch })).resolves.toBe(false);
    await expect(wakeApi({ baseUrl: 'http://api.test', fetch })).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(isApiAwake()).toBe(false);
  });

  test('never throws: without fetch, without arguments or with a fetch that throws at once', async () => {
    await expect(wakeApi({ baseUrl: 'http://api.test' })).resolves.toBe(false);
    resetApiWake();
    await expect(wakeApi()).resolves.toBe(false);
    resetApiWake();
    await expect(wakeApi({ baseUrl: 'http://api.test', fetch: () => { throw new Error('boom'); } })).resolves.toBe(false);
    expect(isApiAwake()).toBe(false);
  });

  test('a request that got an answer marks the API awake without /healthz', () => {
    markApiAwake();
    expect(isApiAwake()).toBe(true);
    resetApiWake();
    expect(isApiAwake()).toBe(false);
  });

  test('says «Despertando…» after 4 seconds', () => {
    expect(WAKING_AFTER_MS).toBe(4000);
  });
});
