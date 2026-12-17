/* Opening an IndexedDB database that can never hang the app: a browser whose database is stuck (a deleteDatabase still pending, an
   upgrade blocked by another tab) answers no open at all. After ms the open fails, and every later open of this page fails at once,
   so the caller falls back to memory and the document opens anyway. Infrastructure: no business rules. */
export const IDB_OPEN_MS = 2000;
export const IDB_TX_MS = 6000;

const stuck = new Set();

/* upgrade(db) creates what is missing. Resolves with the database or rejects with an Error. */
export function openIdb(factory, name, version, upgrade, ms = IDB_OPEN_MS) {
  return new Promise((resolve, reject) => {
    if (!factory) return reject(new Error('IndexedDB is not available'));
    if (stuck.has(name)) return reject(new Error('IndexedDB did not answer'));
    let done = false;
    const finish = (fn, value) => {
      if (done) return false;
      done = true;
      clearTimeout(timer);
      fn(value);
      return true;
    };
    const timer = setTimeout(() => { stuck.add(name); finish(reject, new Error('IndexedDB did not answer')); }, ms);
    let req;
    try { req = factory.open(name, version); } catch (e) { finish(reject, e); return; }
    req.onupgradeneeded = () => { try { upgrade(req.result); } catch { /* the open fails on its own */ } };
    req.onsuccess = () => {
      const db = req.result;
      // another tab that needs a newer version must not wait on this one
      try { db.onversionchange = () => db.close(); } catch { /* old browsers */ }
      if (!finish(resolve, db)) { try { db.close(); } catch { /* already closed */ } }
    };
    req.onerror = () => finish(reject, req.error ?? new Error('IndexedDB open failed'));
    req.onblocked = () => { stuck.add(name); finish(reject, new Error('IndexedDB blocked')); };
  });
}

/* A transaction (or any storage promise) that neither completes nor fails within ms rejects. */
export function timed(promise, ms = IDB_TX_MS) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('IndexedDB transaction did not finish')), ms); }),
  ]);
}

/* For tests. */
export const resetStuck = () => stuck.clear();
