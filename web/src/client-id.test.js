import { beforeEach, describe, expect, test, vi } from 'vitest';

let getClientId;
beforeEach(async () => {
  vi.resetModules();
  ({ getClientId } = await import('./client-id.js'));
});

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

describe('getClientId', () => {
  test('creates, stores and reuses the id', () => {
    const storage = memoryStorage();
    const newId = vi.fn(() => 'abc');
    expect(getClientId({ storage, newId })).toBe('abc');
    expect(getClientId({ storage, newId })).toBe('abc');
    expect(newId).toHaveBeenCalledTimes(1);
  });

  test('keeps the id of a previous load', () => {
    const storage = memoryStorage();
    getClientId({ storage, newId: () => 'first' });
    expect(getClientId({ storage, newId: () => 'second' })).toBe('first');
  });

  test('falls back to memory when storage fails', () => {
    const storage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const newId = vi.fn(() => 'mem');
    expect(getClientId({ storage, newId })).toBe('mem');
    expect(getClientId({ storage, newId })).toBe('mem');
    expect(newId).toHaveBeenCalledTimes(1);
  });

  test('works with the default storage and random id', () => {
    const id = getClientId();
    expect(id).toMatch(/[0-9a-f-]{36}/);
    expect(getClientId()).toBe(id);
  });
});
