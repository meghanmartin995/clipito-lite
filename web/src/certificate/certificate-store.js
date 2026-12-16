/* IndexedDB access for the saved certificate: one record in its own database. Infrastructure: no business rules. */
import { storageFailed } from './errors.js';

const DB_NAME = 'clipito-certificate';
const DB_VERSION = 1;
const STORE = 'certificate';
const KEY = 'current';
const TOUCH = 'touchid'; // the private key encrypted with the passkey, next to the certificate it belongs to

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

/* Names saved before the fix as raw UTF-8 bytes («RepresentaciÃ³n») read as text again; correct ones stay as they are. */
const utf8 = text => { try { return decodeURIComponent(escape(text)); } catch { return text; } };

/* The saved certificate { bytes, fileName, holder, issuer, notAfter } or null: none saved, or a damaged record. Throws storage_failed. */
export async function findStoredCertificate() {
  const record = await run('readonly', s => s.get(KEY));
  if (!readable(record)) return null;
  return { bytes: new Uint8Array(record.bytes), fileName: record.fileName, holder: utf8(record.holder), issuer: utf8(record.issuer), notAfter: new Date(record.notAfter) };
}

/* Replaces the saved certificate and deletes the encrypted key of the one before. record: { bytes, fileName, holder, issuer, notAfter }. Throws storage_failed. */
export async function storeCertificate({ bytes, fileName, holder, issuer, notAfter }) {
  await run('readwrite', s => { s.delete(TOUCH); return s.put({ id: KEY, bytes: new Uint8Array(bytes), fileName, holder, issuer, notAfter: new Date(notAfter) }); });
}

/* Deletes the saved certificate and its encrypted key. Throws storage_failed. */
export async function forgetCertificate() {
  await run('readwrite', s => { s.delete(TOUCH); return s.delete(KEY); });
}

const wrappedReadable = r => r && [r.credentialId, r.iv, r.ciphertext].every(isBytes) && Array.isArray(r.chain) && r.chain.length > 0 && r.chain.every(isBytes);

/* The encrypted private key { credentialId, iv, ciphertext, chain } or null. chain: the public certificates as DER bytes. Throws storage_failed. */
export async function findWrappedKey() {
  const r = await run('readonly', s => s.get(TOUCH));
  if (!wrappedReadable(r)) return null;
  return { credentialId: new Uint8Array(r.credentialId), iv: new Uint8Array(r.iv), ciphertext: new Uint8Array(r.ciphertext), chain: r.chain.map(c => new Uint8Array(c)) };
}

/* Keeps the encrypted private key of the saved certificate. Only ciphertext and public data: never the password or the plain key. Throws storage_failed. */
export async function storeWrappedKey({ credentialId, iv, ciphertext, chain }) {
  await run('readwrite', s => s.put({ id: TOUCH, credentialId: new Uint8Array(credentialId), iv: new Uint8Array(iv), ciphertext: new Uint8Array(ciphertext), chain: chain.map(c => new Uint8Array(c)) }));
}

/* Deletes the encrypted private key and keeps the certificate. Throws storage_failed. */
export async function forgetWrappedKey() {
  await run('readwrite', s => s.delete(TOUCH));
}
