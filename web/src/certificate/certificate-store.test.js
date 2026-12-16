import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';

let store;

const record = () => ({ bytes: new Uint8Array([1, 2, 3, 4]), fileName: 'mi.p12', holder: 'Ada Prueba', issuer: 'Autoridad', notAfter: new Date('2027-05-06T00:00:00Z') });

beforeEach(async () => {
  vi.resetModules();
  indexedDB = new IDBFactory(); // eslint-disable-line no-global-assign
  store = await import('./certificate-store.js');
});

describe('certificate store', () => {
  test('nothing saved gives null', async () => {
    expect(await store.findStoredCertificate()).toBeNull();
  });

  test('stores and finds the file with holder, issuer and expiry', async () => {
    await store.storeCertificate(record());
    const found = await store.findStoredCertificate();
    expect(found).toEqual(record());
    expect(found.bytes).toBeInstanceOf(Uint8Array);
  });

  test('keeps a single record: the next one replaces it', async () => {
    await store.storeCertificate(record());
    await store.storeCertificate({ ...record(), holder: 'Otra Persona', fileName: 'otro.pfx' });
    expect((await store.findStoredCertificate()).holder).toBe('Otra Persona');
    const db = await new Promise(resolve => { const r = indexedDB.open('clipito-certificate'); r.onsuccess = () => resolve(r.result); });
    const count = await new Promise(resolve => { const r = db.transaction('certificate').objectStore('certificate').count(); r.onsuccess = () => resolve(r.result); });
    expect(count).toBe(1);
  });

  test('forgetting deletes the record', async () => {
    await store.storeCertificate(record());
    await store.forgetCertificate();
    expect(await store.findStoredCertificate()).toBeNull();
  });

  test('a damaged record is read as none', async () => {
    await store.storeCertificate(record());
    const db = await new Promise(resolve => { const r = indexedDB.open('clipito-certificate'); r.onsuccess = () => resolve(r.result); });
    await new Promise(resolve => { const t = db.transaction('certificate', 'readwrite'); t.objectStore('certificate').put({ id: 'current', bytes: 'roto' }); t.oncomplete = resolve; });
    expect(await store.findStoredCertificate()).toBeNull();
  });

  test('failures come out as storage_failed with the cause', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('private mode'); } });
    for (const call of [() => store.findStoredCertificate(), () => store.storeCertificate(record()), () => store.forgetCertificate()]) {
      vi.resetModules();
      store = await import('./certificate-store.js');
      const error = await call.call(null).catch(e => e);
      expect(error.code).toBe('storage_failed');
      expect(error.cause).toBeInstanceOf(Error);
    }
    vi.unstubAllGlobals();
  });

  test('the password and the key are not part of what is stored', async () => {
    await store.storeCertificate({ ...record(), password: 'no', key: 'no' });
    const db = await new Promise(resolve => { const r = indexedDB.open('clipito-certificate'); r.onsuccess = () => resolve(r.result); });
    const stored = await new Promise(resolve => { const r = db.transaction('certificate').objectStore('certificate').get('current'); r.onsuccess = () => resolve(r.result); });
    expect(Object.keys(stored).sort()).toEqual(['bytes', 'fileName', 'holder', 'id', 'issuer', 'notAfter']);
  });

  const wrapped = () => ({ credentialId: new Uint8Array([9, 9]), iv: new Uint8Array(12).fill(1), ciphertext: new Uint8Array([5, 6, 7]), chain: [new Uint8Array([3, 0, 1])] });
  const raw = async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('clipito-certificate'); r.onsuccess = () => resolve(r.result); });
    return new Promise(resolve => { const r = db.transaction('certificate').objectStore('certificate').get('touchid'); r.onsuccess = () => resolve(r.result); });
  };

  test('keeps and finds the encrypted key with only ciphertext, IV, credential id and the public chain', async () => {
    await store.storeCertificate(record());
    expect(await store.findWrappedKey()).toBeNull();
    await store.storeWrappedKey({ ...wrapped(), password: 'no', key: 'no', prf: 'no' });
    expect(await store.findWrappedKey()).toEqual(wrapped());
    expect(Object.keys(await raw()).sort()).toEqual(['chain', 'ciphertext', 'credentialId', 'id', 'iv']);
    expect(await store.findStoredCertificate()).toEqual(record());
  });

  test('forgetting the certificate deletes the encrypted key too', async () => {
    await store.storeCertificate(record());
    await store.storeWrappedKey(wrapped());
    await store.forgetCertificate();
    expect(await store.findWrappedKey()).toBeNull();
    expect(await raw()).toBeUndefined();
  });

  test('saving another certificate deletes the encrypted key of the one before', async () => {
    await store.storeCertificate(record());
    await store.storeWrappedKey(wrapped());
    await store.storeCertificate({ ...record(), holder: 'Otra Persona' });
    expect(await store.findWrappedKey()).toBeNull();
  });

  test('forgetWrappedKey keeps the certificate', async () => {
    await store.storeCertificate(record());
    await store.storeWrappedKey(wrapped());
    await store.forgetWrappedKey();
    expect(await store.findWrappedKey()).toBeNull();
    expect(await store.findStoredCertificate()).toEqual(record());
  });
});

