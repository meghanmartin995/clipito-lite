import { describe, expect, test } from 'vitest';
import { SENDS_KEY, createSendStore } from './send-store.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), data };
};

describe('send store', () => {
  test('saves, finds and drops by file id', () => {
    const storage = memoryStorage();
    const store = createSendStore({ storage });
    expect(store.find('f1')).toBeNull();
    store.save('f1', { signer: 'Laura', status: 'waiting' });
    store.save('f2', { signer: 'Juan', status: 'signed' });
    expect(createSendStore({ storage }).find('f1')).toEqual({ signer: 'Laura', status: 'waiting' });
    store.drop('f1');
    expect(store.find('f1')).toBeNull();
    expect(store.find('f2')).toMatchObject({ signer: 'Juan' });
  });

  test('clear forgets all of them', () => {
    const storage = memoryStorage();
    const store = createSendStore({ storage });
    store.save('f1', { status: 'waiting' });
    store.clear();
    expect(storage.data.has(SENDS_KEY)).toBe(false);
    expect(store.find('f1')).toBeNull();
  });

  test('a broken value is read as empty', () => {
    const storage = memoryStorage();
    storage.setItem(SENDS_KEY, '{nope');
    expect(createSendStore({ storage }).find('f1')).toBeNull();
    storage.setItem(SENDS_KEY, '[1]');
    expect(createSendStore({ storage }).find('0')).toBeNull();
  });

  test('without storage the entries live in memory', () => {
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
    const store = createSendStore({ storage: broken });
    store.save('f1', { status: 'waiting' });
    expect(store.find('f1')).toEqual({ status: 'waiting' });
    store.drop('f1');
    expect(store.find('f1')).toBeNull();
    expect(() => store.clear()).not.toThrow();
  });
});
