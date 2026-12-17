import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { openIdb, timed, resetStuck } from './idb.js';

/* An indexedDB whose open never answers: a stuck database (a pending deleteDatabase) in a real browser. */
const hanging = () => ({ open: vi.fn(() => ({})) });

describe('openIdb', () => {
  beforeEach(() => { resetStuck(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it('fails after the timeout when the open never answers, and at once afterwards', async () => {
    const idb = hanging();
    const first = openIdb(idb, 'x', 1, () => {}, 2000);
    const caught = first.catch(e => e);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await caught).message).toMatch(/did not answer/);
    await expect(openIdb(idb, 'x', 1, () => {})).rejects.toThrow(/did not answer/);
    expect(idb.open).toHaveBeenCalledTimes(1);
  });

  it('fails at once when the open is blocked', async () => {
    const req = {};
    const p = openIdb({ open: () => req }, 'y', 1, () => {});
    req.onblocked();
    await expect(p).rejects.toThrow(/blocked/);
  });

  it('resolves with the database when it opens', async () => {
    const req = {};
    const p = openIdb({ open: () => req }, 'z', 1, () => {});
    req.result = { close: vi.fn() };
    req.onsuccess();
    await expect(p).resolves.toBe(req.result);
  });

  it('rejects without IndexedDB', async () => {
    await expect(openIdb(undefined, 'w', 1, () => {})).rejects.toThrow();
  });
});

describe('timed', () => {
  it('rejects a promise that never settles', async () => {
    vi.useFakeTimers();
    const p = timed(new Promise(() => {}), 100).catch(e => e);
    await vi.advanceTimersByTimeAsync(100);
    expect((await p).message).toMatch(/did not finish/);
    vi.useRealTimers();
  });
});
