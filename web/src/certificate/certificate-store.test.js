import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';

let store;

const record = () => ({ bytes: new Uint8Array([1, 2, 3, 4]), fileName: 'mi.p12', holder: 'Ada Prueba', issuer: 'Autoridad', notAfter: new Date('2027-05-06T00:00:00Z') });
const other = () => ({ bytes: new Uint8Array([7, 7]), fileName: 'empresa.pfx', holder: 'Empresa Prueba SL', issuer: 'AC Representación', notAfter: new Date('2028-01-02T00:00:00Z') });
const strip = ({ id, ...rest }) => rest; // eslint-disable-line no-unused-vars

const db = () => new Promise(resolve => { const r = indexedDB.open('clipito-certificate'); r.onsuccess = () => resolve(r.result); });
const rawGet = async key => { const d = await db(); return new Promise(resolve => { const r = d.transaction('certificate').objectStore('certificate').get(key); r.onsuccess = () => resolve(r.result); }); };
const rawAll = async () => { const d = await db(); return new Promise(resolve => { const r = d.transaction('certificate').objectStore('certificate').getAll(); r.onsuccess = () => resolve(r.result); }); };
const rawPut = async (...records) => { const d = await db(); await new Promise(resolve => { const t = d.transaction('certificate', 'readwrite'); records.forEach(r => t.objectStore('certificate').put(r)); t.oncomplete = resolve; }); d.close(); };

/* The database as the code before several certificates left it: version 1, the store 'certificate', the records 'current' and 'touchid'. */
async function oldFormat(records) {
  await new Promise((resolve, reject) => {
    const r = indexedDB.open('clipito-certificate', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('certificate', { keyPath: 'id' });
    r.onsuccess = () => { const d = r.result; const t = d.transaction('certificate', 'readwrite'); records.forEach(x => t.objectStore('certificate').put(x)); t.oncomplete = () => { d.close(); resolve(); }; t.onerror = reject; };
    r.onerror = reject;
  });
}

beforeEach(async () => {
  vi.resetModules();
  indexedDB = new IDBFactory(); // eslint-disable-line no-global-assign
  store = await import('./certificate-store.js');
});

describe('certificate store', () => {
  test('nothing saved gives null and an empty list', async () => {
    expect(await store.findStoredCertificate()).toBeNull();
    expect(await store.listCertificates()).toEqual([]);
    expect(await store.findChosenId()).toBeNull();
  });

  test('stores and finds the file with holder, issuer and expiry', async () => {
    const id = await store.storeCertificate(record());
    const found = await store.findStoredCertificate();
    expect(found).toEqual({ id, ...record() });
    expect(found.bytes).toBeInstanceOf(Uint8Array);
  });

  test('keeps two certificates side by side, oldest first, the one saved last chosen', async () => {
    const a = await store.storeCertificate(record());
    const b = await store.storeCertificate(other());
    expect(a).not.toBe(b);
    const list = await store.listCertificates();
    expect(list.map(strip)).toEqual([record(), other()]);
    expect(list.map(c => c.id)).toEqual([a, b]);
    expect(await store.findChosenId()).toBe(b);
    expect((await store.findStoredCertificate()).holder).toBe('Empresa Prueba SL');
    expect((await store.findStoredCertificate(a)).holder).toBe('Ada Prueba');
  });

  test('choosing one makes it the one found without an id', async () => {
    const a = await store.storeCertificate(record());
    await store.storeCertificate(other());
    await store.chooseCertificate(a);
    expect(await store.findChosenId()).toBe(a);
    expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba');
  });

  test('an unknown id finds nothing; a chosen id that is gone falls back to the last saved', async () => {
    await store.storeCertificate(record());
    expect(await store.findStoredCertificate('cert:nope')).toBeNull();
    await store.chooseCertificate('cert:nope');
    expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba');
  });

  test('the same certificate saved again replaces its record and drops its old encrypted key', async () => {
    const a = await store.storeCertificate(record());
    await store.storeWrappedKey(wrapped(), a);
    const again = await store.storeCertificate({ ...record(), bytes: new Uint8Array([9]), fileName: 'nuevo.p12' });
    expect(again).toBe(a);
    const list = await store.listCertificates();
    expect(list).toHaveLength(1);
    expect(list[0].fileName).toBe('nuevo.p12');
    expect(await store.findWrappedKey(a)).toBeNull();
  });

  test('removing one keeps the other and its key; Deshacer puts it back with its key and as the chosen one', async () => {
    const a = await store.storeCertificate(record());
    const b = await store.storeCertificate(other());
    await store.storeWrappedKey(wrapped(), a);
    await store.storeWrappedKey({ ...wrapped(), ciphertext: new Uint8Array([8]) }, b);
    await store.chooseCertificate(a);
    const gone = await store.forgetCertificate(a);
    expect((await store.listCertificates()).map(c => c.id)).toEqual([b]);
    expect(await store.findWrappedKey(a)).toBeNull();
    expect((await store.findWrappedKey(b)).ciphertext).toEqual(new Uint8Array([8]));
    expect(await store.findChosenId()).toBe(b);
    await store.restoreCertificate(gone);
    expect((await store.listCertificates()).map(c => c.id)).toEqual([a, b]);
    expect(await store.findWrappedKey(a)).toEqual(wrapped());
    expect(await store.findChosenId()).toBe(a);
  });

  test('forgetting without an id deletes every certificate, key and the choice', async () => {
    const a = await store.storeCertificate(record());
    await store.storeCertificate(other());
    await store.storeWrappedKey(wrapped(), a);
    await store.forgetCertificate();
    expect(await store.findStoredCertificate()).toBeNull();
    expect(await rawAll()).toEqual([]);
  });

  test('a damaged record is left out of the list', async () => {
    await store.storeCertificate(record());
    await rawPut({ id: 'cert:roto', bytes: 'roto', addedAt: Date.now() + 10 });
    const list = await store.listCertificates();
    expect(list.map(strip)).toEqual([record()]);
    expect(await store.findStoredCertificate('cert:roto')).toBeNull();
  });

  test('failures come out as storage_failed with the cause', async () => {
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('private mode'); } });
    for (const call of [() => store.findStoredCertificate(), () => store.listCertificates(), () => store.storeCertificate(record()), () => store.forgetCertificate(), () => store.chooseCertificate('x')]) {
      vi.resetModules();
      store = await import('./certificate-store.js');
      const error = await call.call(null).catch(e => e);
      expect(error.code).toBe('storage_failed');
      expect(error.cause).toBeInstanceOf(Error);
    }
    vi.unstubAllGlobals();
  });

  test('the password and the key are not part of what is stored', async () => {
    const id = await store.storeCertificate({ ...record(), password: 'no', key: 'no' });
    expect(Object.keys(await rawGet(id)).sort()).toEqual(['addedAt', 'bytes', 'fileName', 'holder', 'id', 'issuer', 'notAfter']);
  });

  const wrapped = () => ({ credentialId: new Uint8Array([9, 9]), iv: new Uint8Array(12).fill(1), ciphertext: new Uint8Array([5, 6, 7]), chain: [new Uint8Array([3, 0, 1])] });

  test('keeps and finds the encrypted key with only ciphertext, IV, credential id and the public chain', async () => {
    const id = await store.storeCertificate(record());
    expect(await store.findWrappedKey()).toBeNull();
    await store.storeWrappedKey({ ...wrapped(), password: 'no', key: 'no', prf: 'no' });
    expect(await store.findWrappedKey()).toEqual(wrapped());
    expect(await store.findWrappedKey(id)).toEqual(wrapped());
    expect(Object.keys(await rawGet(`touchid:${id}`)).sort()).toEqual(['chain', 'ciphertext', 'credentialId', 'id', 'iv']);
    expect(await store.findStoredCertificate()).toEqual({ id, ...record() });
  });

  test('each certificate has its own encrypted key', async () => {
    const a = await store.storeCertificate(record());
    const b = await store.storeCertificate(other());
    await store.storeWrappedKey(wrapped(), a);
    expect(await store.findWrappedKey(a)).toEqual(wrapped());
    expect(await store.findWrappedKey(b)).toBeNull();
    expect(await store.findWrappedKey()).toBeNull(); // b is the one used last
  });

  test('forgetWrappedKey keeps the certificate', async () => {
    const id = await store.storeCertificate(record());
    await store.storeWrappedKey(wrapped());
    await store.forgetWrappedKey();
    expect(await store.findWrappedKey()).toBeNull();
    expect(await store.findStoredCertificate()).toEqual({ id, ...record() });
  });
});

describe('the certificate saved before there could be several', () => {
  const legacy = () => ({ id: 'current', ...record() });
  const legacyKey = () => ({ id: 'touchid', ...wrappedOld() });
  const wrappedOld = () => ({ credentialId: new Uint8Array([4, 4]), iv: new Uint8Array(12).fill(2), ciphertext: new Uint8Array([1, 1, 1]), chain: [new Uint8Array([3, 0, 2])] });

  test('is found as before, first in the list, with its encrypted key', async () => {
    await oldFormat([legacy(), legacyKey()]);
    expect(await store.findStoredCertificate()).toEqual({ id: 'current', ...record() });
    expect((await store.listCertificates()).map(c => c.id)).toEqual(['current']);
    expect(await store.findChosenId()).toBe('current');
    expect(await store.findWrappedKey()).toEqual(wrappedOld());
    expect(await store.findWrappedKey('current')).toEqual(wrappedOld());
  });

  test('stays untouched, byte for byte, when a second one is added, and keeps its key', async () => {
    await oldFormat([legacy(), legacyKey()]);
    const before = [await rawGet('current'), await rawGet('touchid')];
    const b = await store.storeCertificate(other());
    expect([await rawGet('current'), await rawGet('touchid')]).toEqual(before);
    const list = await store.listCertificates();
    expect(list.map(c => c.id)).toEqual(['current', b]);
    expect(list.map(strip)).toEqual([record(), other()]);
    expect(await store.findWrappedKey('current')).toEqual(wrappedOld());
    expect(await store.findWrappedKey(b)).toBeNull();
    await store.chooseCertificate('current');
    expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba');
    expect(await store.findWrappedKey()).toEqual(wrappedOld());
  });

  test('names saved as raw UTF-8 bytes read as text', async () => {
    await oldFormat([{ ...legacy(), holder: 'RepresentaciÃ³n' }]);
    expect((await store.findStoredCertificate()).holder).toBe('Representación');
  });

  test('can be removed alone, with its key, and put back', async () => {
    await oldFormat([legacy(), legacyKey()]);
    const before = [await rawGet('current'), await rawGet('touchid')];
    const b = await store.storeCertificate(other());
    const gone = await store.forgetCertificate('current');
    expect(await rawGet('current')).toBeUndefined();
    expect(await rawGet('touchid')).toBeUndefined();
    expect((await store.listCertificates()).map(c => c.id)).toEqual([b]);
    await store.restoreCertificate(gone);
    expect([await rawGet('current'), await rawGet('touchid')]).toEqual(before);
    expect(await store.findStoredCertificate('current')).toEqual({ id: 'current', ...record() });
  });

  test('a damaged old record is read as none', async () => {
    await oldFormat([{ id: 'current', bytes: 'roto' }]);
    expect(await store.findStoredCertificate()).toBeNull();
    expect(await store.listCertificates()).toEqual([]);
  });
});
