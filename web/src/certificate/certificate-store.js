/* IndexedDB access for the saved certificates: several records in their own database. Infrastructure: no business rules.
   Each certificate is a record { id, bytes, fileName, holder, issuer, notAfter, addedAt }; its encrypted key, when kept, is the record
   touchid:<id>. The certificate saved before there could be several keeps its records as they were ('current' and 'touchid'):
   it is the first of the list with the id 'current', so nothing is moved or rewritten and an older tab still finds it.
   The record 'chosen' names the certificate used last. */
import { storageFailed } from './errors.js';
import { openIdb, timed } from '../files/idb.js';

const DB_NAME = 'clipito-certificate';
const DB_VERSION = 1;
const STORE = 'certificate';
const LEGACY = 'current'; // the one certificate saved before there could be several
const PREFIX = 'cert:';
const CHOSEN = 'chosen';
const TOUCH = 'touchid'; // the private key encrypted with the passkey, next to the certificate it belongs to

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = openIdb(globalThis.indexedDB, DB_NAME, DB_VERSION, db => {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    }).catch(e => { dbPromise = null; throw storageFailed(e); });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const db = await openDb();
  return timed(new Promise((resolve, reject) => {
    let req;
    let t;
    try {
      t = db.transaction(STORE, mode);
      req = fn(t.objectStore(STORE));
    } catch (e) { return reject(storageFailed(e)); }
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(storageFailed(t.error));
    t.onabort = () => reject(storageFailed(t.error));
  })).catch(e => { throw e?.code === 'storage_failed' ? e : storageFailed(e); });
}

const isBytes = v => v instanceof Uint8Array || ArrayBuffer.isView(v);
const readable = r => r && isBytes(r.bytes) && typeof r.holder === 'string' && typeof r.issuer === 'string' && typeof r.fileName === 'string' && !Number.isNaN(new Date(r.notAfter).getTime());
const isCertId = id => id === LEGACY || (typeof id === 'string' && id.startsWith(PREFIX));
const touchId = id => (id === LEGACY ? TOUCH : `${TOUCH}:${id}`);

/* Names saved before the fix as raw UTF-8 bytes («RepresentaciÃ³n») read as text again; correct ones stay as they are. */
const utf8 = text => { try { return decodeURIComponent(escape(text)); } catch { return text; } };

const wrappedReadable = r => r && [r.credentialId, r.iv, r.ciphertext].every(isBytes) && Array.isArray(r.chain) && r.chain.length > 0 && r.chain.every(isBytes);
const toWrapped = r => (wrappedReadable(r) ? { credentialId: new Uint8Array(r.credentialId), iv: new Uint8Array(r.iv), ciphertext: new Uint8Array(r.ciphertext), chain: r.chain.map(c => new Uint8Array(c)) } : null);
const toCertificate = r => ({ id: r.id, bytes: new Uint8Array(r.bytes), fileName: r.fileName, holder: utf8(r.holder), issuer: utf8(r.issuer), notAfter: new Date(r.notAfter) });
const order = (a, b) => (a.id === LEGACY ? -1 : b.id === LEGACY ? 1 : (a.addedAt ?? 0) - (b.addedAt ?? 0));
const sameCertificate = (r, { holder, issuer, notAfter }) => r.holder === holder && r.issuer === issuer && new Date(r.notAfter).getTime() === new Date(notAfter).getTime();
const newId = () => PREFIX + (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/* Every record of the store, as they are. */
const allRecords = () => run('readonly', s => s.getAll());

function pick(records, id) {
  const list = records.filter(r => isCertId(r.id) && readable(r)).sort(order);
  const chosen = id ?? records.find(r => r.id === CHOSEN)?.certId;
  return { list, found: list.find(r => r.id === chosen) ?? (id ? null : list.at(-1) ?? null) };
}

/* The saved certificates { id, bytes, fileName, holder, issuer, notAfter }, oldest first; damaged records are left out. Throws storage_failed. */
export async function listCertificates() {
  return pick(await allRecords()).list.map(toCertificate);
}

/* In one read: the saved certificates, each with its encrypted key or null ({ ...certificate, wrapped }), and the id of the one used last.
   Throws storage_failed. */
export async function listSaved() {
  const records = await allRecords();
  const { list, found } = pick(records);
  const keys = new Map(records.map(r => [r.id, r]));
  return { list: list.map(r => ({ ...toCertificate(r), wrapped: toWrapped(keys.get(touchId(r.id))) })), chosen: found?.id ?? null };
}

/* The id of the certificate used last, or of the one saved last when none was used yet; null with none. Throws storage_failed. */
export async function findChosenId() {
  return pick(await allRecords()).found?.id ?? null;
}

/* One saved certificate { id, bytes, fileName, holder, issuer, notAfter } or null: with id that one, without the one used last.
   Throws storage_failed. */
export async function findStoredCertificate(id) {
  const { found } = pick(await allRecords(), id);
  return found ? toCertificate(found) : null;
}

/* The certificate used last becomes id. Throws storage_failed. */
export async function chooseCertificate(id) {
  await run('readwrite', s => s.put({ id: CHOSEN, certId: id }));
}

/* Keeps a certificate next to the others and makes it the one used last; returns its id. The same certificate saved again
   (holder, issuer and expiry) replaces its record and deletes its old encrypted key. record: { bytes, fileName, holder, issuer, notAfter }.
   Throws storage_failed. */
export async function storeCertificate({ bytes, fileName, holder, issuer, notAfter }) {
  const records = await allRecords();
  const { list } = pick(records);
  const same = list.find(r => sameCertificate(r, { holder, issuer, notAfter }));
  const id = same?.id ?? newId();
  const addedAt = same?.addedAt ?? Math.max(Date.now(), ...list.map(r => (r.addedAt ?? 0) + 1)); // always after the others: the list keeps its order
  await run('readwrite', s => {
    if (same) s.delete(touchId(id));
    s.put({ id: CHOSEN, certId: id });
    return s.put({ id, bytes: new Uint8Array(bytes), fileName, holder, issuer, notAfter: new Date(notAfter), addedAt });
  });
  return id;
}

/* Deletes one certificate and its encrypted key (with id), or all of them (without). Returns what was deleted, for restoreCertificate.
   Throws storage_failed. */
export async function forgetCertificate(id) {
  const records = await allRecords();
  const gone = records.filter(r => (id ? r.id === id || r.id === touchId(id) : r.id === CHOSEN || isCertId(r.id) || r.id === TOUCH || r.id.startsWith(`${TOUCH}:`)));
  const chosen = records.find(r => r.id === CHOSEN);
  await run('readwrite', s => {
    gone.forEach(r => s.delete(r.id));
    if (id && chosen?.certId === id) s.delete(CHOSEN);
  });
  return { records: id && chosen?.certId === id ? [...gone, chosen] : gone };
}

/* Puts back what forgetCertificate deleted (Deshacer). Throws storage_failed. */
export async function restoreCertificate({ records } = {}) {
  if (!records?.length) return;
  await run('readwrite', s => { let last; records.forEach(r => { last = s.put(r); }); return last; });
}


/* The certificate the key calls are about: id, or the one used last. */
const certFor = async id => id ?? (await findChosenId());

/* The encrypted private key { credentialId, iv, ciphertext, chain } of a certificate (id, or the one used last), or null.
   chain: the public certificates as DER bytes. Throws storage_failed. */
export async function findWrappedKey(id) {
  const cert = await certFor(id);
  if (!cert) return null;
  return toWrapped(await run('readonly', s => s.get(touchId(cert))));
}

/* Keeps the encrypted private key of a saved certificate (id, or the one used last). Only ciphertext and public data: never the password
   or the plain key. Throws storage_failed. */
export async function storeWrappedKey({ credentialId, iv, ciphertext, chain }, id) {
  const cert = await certFor(id);
  if (!cert) return;
  await run('readwrite', s => s.put({ id: touchId(cert), credentialId: new Uint8Array(credentialId), iv: new Uint8Array(iv), ciphertext: new Uint8Array(ciphertext), chain: chain.map(c => new Uint8Array(c)) }));
}

/* Deletes the encrypted private key of a certificate (id, or the one used last) and keeps the certificate. Throws storage_failed. */
export async function forgetWrappedKey(id) {
  const cert = await certFor(id);
  if (!cert) return;
  await run('readwrite', s => s.delete(touchId(cert)));
}
