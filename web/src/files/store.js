/* IndexedDB access for saved files. Infrastructure: no business rules. */
const DB_NAME = 'clipito';
const DB_VERSION = 1;
const FILES = 'files';
const SOURCES = 'sources';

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
        req.result.createObjectStore(FILES, { keyPath: 'id' });
        req.result.createObjectStore(SOURCES, { keyPath: 'id' });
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
export const clearAll = () => tx([FILES, SOURCES], 'readwrite', s => { s[FILES].clear(); s[SOURCES].clear(); });
