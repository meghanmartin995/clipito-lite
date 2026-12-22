import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, test } from 'vitest';
import { createVault } from './details-vault.js';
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

  test('without a vault (no WebCrypto or IndexedDB) saves the six details in plain text and finds them again', async () => {
    const storage = memoryStorage();
    const store = createDetailsStore({ storage, vault: null });
    expect(store.save(ANA)).toEqual({ ok: true });
    await store.settled();
    expect(JSON.parse(storage.data.get(DETAILS_KEY))).toEqual(ANA);
    expect(createDetailsStore({ storage, vault: null }).find()).toEqual(ANA);
  });

  test('keeps only the six keys and only text', async () => {
    const storage = memoryStorage();
    const store = createDetailsStore({ storage, vault: null });
    store.save({ ...ANA, extra: 'x', phone: 5 });
    await store.settled();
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

describe('details store, encrypted', () => {
  const vaultOf = factory => createVault({ factory });

  test('saved details are ciphertext in localStorage, and a new visit reads them back', async () => {
    const storage = memoryStorage();
    const factory = new IDBFactory();
    const store = createDetailsStore({ storage, vault: vaultOf(factory) });
    store.save(ANA);
    expect(store.find()).toEqual(ANA); // at once, from memory
    await store.settled();
    const raw = storage.data.get(DETAILS_KEY);
    expect(raw).not.toContain('Ana');
    expect(raw).not.toContain('12345678Z');
    expect(JSON.parse(raw)).toMatchObject({ v: 1 });
    const next = createDetailsStore({ storage, vault: vaultOf(factory) });
    await next.ready;
    expect(next.find()).toEqual(ANA);
  });

  test('plain details saved before are read at once and sealed in their place', async () => {
    const storage = memoryStorage();
    storage.setItem(DETAILS_KEY, JSON.stringify(ANA));
    const store = createDetailsStore({ storage, vault: vaultOf(new IDBFactory()) });
    expect(store.find()).toEqual(ANA);
    await store.settled();
    expect(storage.data.get(DETAILS_KEY)).not.toContain('Ana');
  });

  test('the key is not extractable', async () => {
    const factory = new IDBFactory();
    await createVault({ factory }).seal({ a: 1 });
    const db = await new Promise(r => { const q = factory.open('clipito-vault'); q.onsuccess = () => r(q.result); });
    const key = await new Promise(r => { const q = db.transaction('keys').objectStore('keys').get('details'); q.onsuccess = () => r(q.result); });
    db.close();
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });

  test('Borrar deletes the details and the key: what was sealed cannot be read again', async () => {
    const storage = memoryStorage();
    const factory = new IDBFactory();
    const store = createDetailsStore({ storage, vault: vaultOf(factory) });
    store.save(ANA);
    await store.settled();
    const sealed = storage.data.get(DETAILS_KEY);
    store.forget();
    await new Promise(r => setTimeout(r, 20));
    expect(storage.data.has(DETAILS_KEY)).toBe(false);
    storage.setItem(DETAILS_KEY, sealed); // a copy kept from before
    const later = createDetailsStore({ storage, vault: vaultOf(factory) });
    await later.ready;
    expect(later.find().name).toBe('');
  });

  test('a later save wins over one still being written', async () => {
    const storage = memoryStorage();
    const factory = new IDBFactory();
    const store = createDetailsStore({ storage, vault: vaultOf(factory) });
    store.save(ANA);
    store.save({ ...ANA, name: 'Bea' });
    await store.settled();
    const next = createDetailsStore({ storage, vault: vaultOf(factory) });
    await next.ready;
    expect(next.find().name).toBe('Bea');
  });
});

describe('a detail saved with the marks of a chat answer', () => {
  test('is kept and read as plain text', async () => {
    const { plainDetail } = await import('./details-store.js');
    expect(plainDetail('** Calle de los Almendros, 24, 3º B, 28015')).toBe('Calle de los Almendros, 24, 3º B, 28015');
    expect(plainDetail('**Lucía Gómez**')).toBe('Lucía Gómez');
    expect(plainDetail('- lucia_gomez@ejemplo.es')).toBe('lucia_gomez@ejemplo.es');
    expect(plainDetail('Calle Mayor 3, 2ºB')).toBe('Calle Mayor 3, 2ºB');
  });
});
