import { describe, expect, test } from 'vitest';
import { DETAILS_KEY, PENDING_KEY, createDetailsStore } from './details-store.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k), data };
};
const broken = () => ({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } });
const ANA = { name: 'Ana', dni: '12345678Z', address: 'Calle 1', email: 'a@b.es', phone: '600', iban: 'ES00' };

describe('details store', () => {
  test('nothing saved gives the six keys empty', () => {
    expect(createDetailsStore({ storage: memoryStorage() }).find()).toEqual({ name: '', dni: '', address: '', email: '', phone: '', iban: '' });
  });

  test('saves the six details in localStorage and finds them again', () => {
    const storage = memoryStorage();
    const store = createDetailsStore({ storage });
    expect(store.save(ANA)).toEqual({ ok: true });
    expect(JSON.parse(storage.data.get(DETAILS_KEY))).toEqual(ANA);
    expect(createDetailsStore({ storage }).find()).toEqual(ANA);
  });

  test('keeps only the six keys and only text', () => {
    const storage = memoryStorage();
    createDetailsStore({ storage }).save({ ...ANA, extra: 'x', phone: 5 });
    expect(JSON.parse(storage.data.get(DETAILS_KEY))).toEqual({ ...ANA, phone: '' });
  });

  test('forget removes them', () => {
    const storage = memoryStorage();
    const store = createDetailsStore({ storage });
    store.save(ANA);
    store.forget();
    expect(storage.data.has(DETAILS_KEY)).toBe(false);
    expect(store.find().name).toBe('');
  });

  test('unreadable saved text is no details', () => {
    const storage = memoryStorage();
    storage.setItem(DETAILS_KEY, '{nope');
    expect(createDetailsStore({ storage }).find().name).toBe('');
  });

  test('with no usable storage the details last for the visit and save says so', () => {
    const store = createDetailsStore({ storage: broken() });
    expect(store.save(ANA)).toEqual({ ok: false, reason: 'not_saved' });
    expect(store.find()).toEqual(ANA);
    store.forget();
    expect(store.find().name).toBe('');
  });

  test('the pending deletion is kept until it is cleared', () => {
    const storage = memoryStorage();
    const store = createDetailsStore({ storage });
    expect(store.isPending()).toBe(false);
    store.setPending(true);
    expect(storage.data.get(PENDING_KEY)).toBe('1');
    expect(createDetailsStore({ storage }).isPending()).toBe(true);
    store.setPending(false);
    expect(createDetailsStore({ storage }).isPending()).toBe(false);
    const volatile = createDetailsStore({ storage: broken() });
    volatile.setPending(true);
    expect(volatile.isPending()).toBe(true);
  });
});
