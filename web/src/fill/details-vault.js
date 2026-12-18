/* Encryption of the saved details at rest. The key is an AES-GCM 256 key that this browser creates once and keeps in IndexedDB as a
   non-extractable CryptoKey: the page can use it but never read its bytes, so a copy of localStorage alone (a backup, a synced
   profile, a script that dumps storage) shows only ciphertext. No prompt, no password. Infrastructure: no business rules. */
import { openIdb, timed } from '../idb.js';

const DB_NAME = 'clipito-vault';
const STORE = 'keys';
const KEY_ID = 'details';
export const SEALED_VERSION = 1;

const toB64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const fromB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/* A stored value is sealed when it is the JSON this vault writes: { v: 1, iv, data }. */
export const isSealed = value => value?.v === SEALED_VERSION && typeof value.iv === 'string' && typeof value.data === 'string';

/* factory: indexedDB; subtle: crypto.subtle. seal(object) → { v, iv, data }; open(sealed) → object. Both reject when the browser has
   no IndexedDB or WebCrypto, or the key is gone (then the sealed value cannot be read). */
export function createVault({ factory = globalThis.indexedDB, subtle = globalThis.crypto?.subtle, random = n => globalThis.crypto.getRandomValues(new Uint8Array(n)) } = {}) {
  let keyPromise = null;

  async function load() {
    if (!subtle) throw new Error('WebCrypto is not available');
    // made before the transaction (an await would end it); kept only if no key is there yet, so two tabs never end with two keys
    const fresh = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const db = await openIdb(factory, DB_NAME, 1, d => { if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE); });
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const keys = tx.objectStore(STORE);
      let key = null;
      keys.get(KEY_ID).onsuccess = e => {
        key = e.target.result ?? null;
        if (!key) { key = fresh; keys.put(fresh, KEY_ID); }
      };
      await timed(new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }));
      return key;
    } finally {
      db.close();
    }
  }

  /* The key, made the first time it is needed. A failed load is tried again next time. */
  function key() {
    keyPromise ??= load().catch(error => { keyPromise = null; throw error; });
    return keyPromise;
  }

  async function seal(value) {
    const iv = random(12);
    const data = await subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(JSON.stringify(value)));
    return { v: SEALED_VERSION, iv: toB64(iv), data: toB64(data) };
  }

  async function open(sealed) {
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) }, await key(), fromB64(sealed.data));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /* Borrar mis datos: the key goes too, so nothing sealed with it can be read again. Only the record is deleted, not the database:
     a pending deleteDatabase would hold every open after it. */
  async function destroy() {
    keyPromise = null;
    if (!factory || !subtle) return;
    const db = await openIdb(factory, DB_NAME, 1, d => { if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE); });
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY_ID);
      await timed(new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }));
    } finally {
      db.close();
    }
  }

  return { seal, open, destroy };
}
