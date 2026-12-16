import { describe, expect, test } from 'vitest';
import { createModelStore, MODEL_KEY } from './model-store.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, String(value)), data };
};

describe('model store', () => {
  test('Sonnet by default', () => {
    expect(createModelStore({ storage: memoryStorage() }).find()).toBe('sonnet');
  });

  test('remembers Haiku in localStorage', () => {
    const storage = memoryStorage();
    createModelStore({ storage }).save('haiku');
    expect(storage.data.get(MODEL_KEY)).toBe('haiku');
    expect(createModelStore({ storage }).find()).toBe('haiku');
  });

  test('ignores a model outside the two', () => {
    const storage = memoryStorage();
    storage.setItem(MODEL_KEY, 'opus');
    const store = createModelStore({ storage });
    expect(store.find()).toBe('sonnet');
    store.save('opus');
    expect(storage.data.get(MODEL_KEY)).toBe('opus');
  });

  test('keeps the choice in memory when storage fails', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    const store = createModelStore({ storage: broken });
    store.save('haiku');
    expect(store.find()).toBe('haiku');
  });
});
