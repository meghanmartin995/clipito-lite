/* IndexedDB access for the saved certificate: one record in its own database. Infrastructure: no business rules. */
import { storageFailed } from './errors.js';

const DB_NAME = 'clipito-certificate';
const DB_VERSION = 1;
const STORE = 'certificate';
const KEY = 'current';

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'id' }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(e => { dbPromise = null; throw storageFailed(e); });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let req;
    let t;
    try {
      t = db.transaction(STORE, mode);
      req = fn(t.objectStore(STORE));
    } catch (e) { return reject(storageFailed(e)); }
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(storageFailed(t.error));
    t.onabort = () => reject(storageFailed(t.error));
  });
}

const isBytes = v => v instanceof Uint8Array || ArrayBuffer.isView(v);
const readable = r => r && isBytes(r.bytes) && typeof r.holder === 'string' && typeof r.issuer === 'string' && typeof r.fileName === 'string' && !Number.isNaN(new Date(r.notAfter).getTime());

/* The saved certificate { bytes, fileName, holder, issuer, notAfter } or null: none saved, or a damaged record. Throws storage_failed. */
export async function findStoredCertificate() {
  const record = await run('readonly', s => s.get(KEY));
  if (!readable(record)) return null;
  return { bytes: new Uint8Array(record.bytes), fileName: record.fileName, holder: record.holder, issuer: record.issuer, notAfter: new Date(record.notAfter) };
}

/* Replaces the saved certificate. record: { bytes, fileName, holder, issuer, notAfter }. Throws storage_failed. */
export async function storeCertificate({ bytes, fileName, holder, issuer, notAfter }) {
  await run('readwrite', s => s.put({ id: KEY, bytes: new Uint8Array(bytes), fileName, holder, issuer, notAfter: new Date(notAfter) }));
}

/* Deletes the saved certificate. Throws storage_failed. */
export async function forgetCertificate() {
  await run('readwrite', s => s.delete(KEY));
}
