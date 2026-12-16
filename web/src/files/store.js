/* IndexedDB access for saved files. Infrastructure: no business rules. */
const DB_NAME = 'clipito';
const DB_VERSION = 3;
const FILES = 'files';
const SOURCES = 'sources';
const SIGNED = 'signed';
const CONVERSATIONS = 'conversations';

export function storageError(cause) {
  const e = new Error('Storage failed', { cause });
  e.code = 'storage_failed';
  return e;
}

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available'));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        /* Only creates what is missing: an older database keeps its files and originals. */
        for (const name of [FILES, SOURCES, SIGNED, CONVERSATIONS]) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(e => { dbPromise = null; throw storageError(e); });
  }
  return dbPromise;
}

/* Runs fn(stores) in one transaction and resolves with its result once the transaction completes. */
async function tx(names, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let result;
    let t;
    try {
      t = db.transaction(names, mode);
      result = fn(Object.fromEntries(names.map(n => [n, t.objectStore(n)])));
    } catch (e) { return reject(storageError(e)); }
    t.oncomplete = () => resolve(result?.__req ? result.__req.result : result);
    t.onerror = () => reject(storageError(t.error));
    t.onabort = () => reject(storageError(t.error));
  });
}

const get = req => ({ __req: req });

export const putFile = record => tx([FILES], 'readwrite', s => { s[FILES].put(record); });
export const getFile = id => tx([FILES], 'readonly', s => get(s[FILES].get(id)));
export const allFiles = () => tx([FILES], 'readonly', s => get(s[FILES].getAll()));
export const putSource = record => tx([SOURCES], 'readwrite', s => { s[SOURCES].put(record); });
export const getSource = id => tx([SOURCES], 'readonly', s => get(s[SOURCES].get(id)));
export const deleteFile = id => tx([FILES], 'readwrite', s => { s[FILES].delete(id); });
export const deleteSources = ids => tx([SOURCES], 'readwrite', s => { ids.forEach(i => s[SOURCES].delete(i)); });
export const putSigned = record => tx([SIGNED], 'readwrite', s => { s[SIGNED].put(record); });
export const getSigned = id => tx([SIGNED], 'readonly', s => get(s[SIGNED].get(id)));
export const deleteSigned = id => tx([SIGNED], 'readwrite', s => { s[SIGNED].delete(id); });
export const putConversation = record => tx([CONVERSATIONS], 'readwrite', s => { s[CONVERSATIONS].put(record); });
export const getConversation = id => tx([CONVERSATIONS], 'readonly', s => get(s[CONVERSATIONS].get(id)));
export const deleteConversation = id => tx([CONVERSATIONS], 'readwrite', s => { s[CONVERSATIONS].delete(id); });
export const clearAll = () => tx([FILES, SOURCES, SIGNED, CONVERSATIONS], 'readwrite', s => { s[FILES].clear(); s[SOURCES].clear(); s[SIGNED].clear(); s[CONVERSATIONS].clear(); });
