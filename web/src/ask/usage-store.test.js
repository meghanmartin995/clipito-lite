import { describe, expect, test } from 'vitest';
import { createUsageStore } from './usage-store.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

describe('usage store', () => {
  test('starts empty and keeps what is saved', () => {
    const storage = memoryStorage();
    const store = createUsageStore({ storage });
    expect(store.load()).toEqual({ day: null, used: 0 });
    store.save({ day: '2026-12-14', used: 3 });
    expect(createUsageStore({ storage }).load()).toEqual({ day: '2026-12-14', used: 3 });
  });

  test('keeps the mark of a 429 and drops anything else', () => {
    const storage = memoryStorage();
    createUsageStore({ storage }).save({ day: 'd', used: 50, limited: true });
    expect(createUsageStore({ storage }).load()).toEqual({ day: 'd', used: 50, limited: true });
    createUsageStore({ storage }).save({ day: 'd', used: 2, limited: 'yes' });
    expect(createUsageStore({ storage }).load()).toEqual({ day: 'd', used: 2 });
  });

  test('ignores corrupt stored data', () => {
    const storage = { getItem: () => '{"day":5,"used":"x"}', setItem: () => {} };
    expect(createUsageStore({ storage }).load()).toEqual({ day: null, used: 0 });
  });

  test('lives in memory when storage fails', () => {
    const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const store = createUsageStore({ storage });
    store.save({ day: 'd', used: 4 });
    expect(store.load()).toEqual({ day: 'd', used: 4 });
  });
});
