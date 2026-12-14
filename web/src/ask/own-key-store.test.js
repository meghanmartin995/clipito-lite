import { describe, expect, test } from 'vitest';
import { OWN_KEY, createOwnKeyStore } from './own-key-store.js';

const memoryStorage = () => {
  const data = new Map();
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
    data,
  };
};
const brokenStorage = () => {
  const denied = () => { throw new Error('denied'); };
  return { getItem: denied, setItem: denied, removeItem: denied };
};

describe('own key store', () => {
  test('starts empty', () => {
    expect(createOwnKeyStore({ storage: memoryStorage() }).find()).toBe('');
  });

  test('saves, reads and removes the key', () => {
    const storage = memoryStorage();
    const store = createOwnKeyStore({ storage });
    store.save('sk-ant-123');
    expect(store.find()).toBe('sk-ant-123');
    expect(storage.data.get(OWN_KEY)).toBe('sk-ant-123');
    store.remove();
    expect(store.find()).toBe('');
    expect(storage.data.has(OWN_KEY)).toBe(false);
  });

  test('trims the spaces around the key', () => {
    const store = createOwnKeyStore({ storage: memoryStorage() });
    store.save('  sk-ant-123 \n');
    expect(store.find()).toBe('sk-ant-123');
  });

  test('a new store reads what an earlier one saved in the same storage', () => {
    const storage = memoryStorage();
    createOwnKeyStore({ storage }).save('sk-ant-123');
    expect(createOwnKeyStore({ storage }).find()).toBe('sk-ant-123');
  });

  test('works in memory when the storage fails', () => {
    const store = createOwnKeyStore({ storage: brokenStorage() });
    expect(store.find()).toBe('');
    store.save('sk-ant-123');
    expect(store.find()).toBe('sk-ant-123');
    store.remove();
    expect(store.find()).toBe('');
  });

  test('find() is empty when another tab removed the key after a save', () => {
    const storage = memoryStorage();
    const store = createOwnKeyStore({ storage });
    store.save('sk-ant-123');
    storage.data.delete(OWN_KEY);
    expect(store.find()).toBe('');
  });

  test('find() returns the session copy when getItem throws after a save', () => {
    const storage = memoryStorage();
    const store = createOwnKeyStore({ storage });
    store.save('sk-ant-123');
    storage.getItem = () => { throw new Error('denied'); };
    expect(store.find()).toBe('sk-ant-123');
  });

  test('find() returns the session copy when setItem throws', () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new Error('quota'); };
    const store = createOwnKeyStore({ storage });
    store.save('sk-ant-123');
    expect(store.find()).toBe('sk-ant-123');
  });

  test('works in memory without a storage', () => {
    const store = createOwnKeyStore({ storage: null });
    store.save('sk-ant-123');
    expect(store.find()).toBe('sk-ant-123');
    store.remove();
    expect(store.find()).toBe('');
  });

  test('ignores a stored value that is not text', () => {
    const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    expect(createOwnKeyStore({ storage }).find()).toBe('');
  });

  test('uses the browser localStorage by default', () => {
    localStorage.clear();
    const store = createOwnKeyStore();
    store.save('sk-ant-123');
    expect(localStorage.getItem(OWN_KEY)).toBe('sk-ant-123');
    store.remove();
    expect(localStorage.getItem(OWN_KEY)).toBeNull();
  });
});
