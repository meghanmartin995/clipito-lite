import { describe, expect, test } from 'vitest';
import { createModelStore, MODEL_KEY } from './model-store.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), data };
};

describe('model store', () => {
  test('Haiku by default', () => {
    expect(createModelStore({ storage: memoryStorage() }).find()).toBe('haiku');
  });

  test('remembers Sonnet in localStorage', () => {
    const storage = memoryStorage();
    createModelStore({ storage }).save('sonnet');
    expect(storage.data.get(MODEL_KEY)).toBe('sonnet');
    expect(createModelStore({ storage }).find()).toBe('sonnet');
  });

  test('ignores a model outside the two', () => {
    const storage = memoryStorage();
    storage.setItem(MODEL_KEY, 'opus');
    const store = createModelStore({ storage });
    expect(store.find()).toBe('haiku');
    store.save('opus');
    expect(storage.data.get(MODEL_KEY)).toBe('opus');
  });

  test('keeps the choice in memory when storage fails', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    const store = createModelStore({ storage: broken });
    store.save('sonnet');
    expect(store.find()).toBe('sonnet');
  });
});
