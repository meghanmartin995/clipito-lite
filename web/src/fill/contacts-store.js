/* What the guided fill keeps in this browser (#224), in IndexedDB: the other party's details as contacts, the values that repeat per
   document template (price per night, deposit) and the field map of each document. Nothing of it leaves the browser; Olvidar clears
   it. Without IndexedDB (a private window that refuses it) it lasts for the visit, in memory. */
const DB_NAME = 'clipito-fill';
const DB_VERSION = 1;
const CONTACTS = 'contacts';
const TEMPLATES = 'templates';
const MAPS = 'maps';
const STORES = [CONTACTS, TEMPLATES, MAPS];
export const MAX_CONTACTS = 50;

function memoryBackend() {
  const data = Object.fromEntries(STORES.map(s => [s, new Map()]));
  return {
    get: async (store, key) => data[store].get(key),
    all: async store => [...data[store].values()],
    put: async (store, value) => { data[store].set(value.id, value); },
    remove: async (store, key) => { data[store].delete(key); },
    clear: async () => { STORES.forEach(s => data[s].clear()); },
  };
}

function idbBackend(idb) {
  let opened = null;
  const open = () => {
    opened ||= new Promise((resolve, reject) => {
      const req = idb.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(error => { opened = null; throw error; });
    return opened;
  };
  const run = async (stores, mode, fn) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      const req = fn(t);
      t.oncomplete = () => resolve(req?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    get: (store, key) => run([store], 'readonly', t => t.objectStore(store).get(key)),
    all: store => run([store], 'readonly', t => t.objectStore(store).getAll()),
    put: (store, value) => run([store], 'readwrite', t => { t.objectStore(store).put(value); }),
    remove: (store, key) => run([store], 'readwrite', t => { t.objectStore(store).delete(key); }),
    clear: () => run(STORES, 'readwrite', t => { STORES.forEach(s => t.objectStore(s).clear()); }),
  };
}

const fold = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const contactId = c => (c.dni ? `dni:${String(c.dni).toUpperCase().replace(/[\s-]/g, '')}` : `name:${fold(c.name)}`);
const CONTACT_KEYS = ['name', 'dni', 'address', 'email', 'phone'];

/* idb: the IndexedDB factory (globalThis.indexedDB by default). Every call falls back to memory once IndexedDB fails. */
export function createContactsStore({ idb = globalThis.indexedDB, now = () => Date.now() } = {}) {
  const memory = memoryBackend();
  let backend = idb ? idbBackend(idb) : memory;
  const safe = async (fn, fallback) => {
    try {
      return await fn(backend);
    } catch {
      backend = memory;
      try { return await fn(memory); } catch { return fallback; }
    }
  };

  /* The contacts, most recent first. */
  const contacts = () => safe(async b => (await b.all(CONTACTS)).sort((a, c) => (c.savedAt ?? 0) - (a.savedAt ?? 0)), []);

  /* Saves a contact ({ name, dni, address, email, phone }); the same DNI, or the same name without a DNI, updates it. */
  async function saveContact(contact) {
    const clean = Object.fromEntries(CONTACT_KEYS.filter(k => typeof contact?.[k] === 'string' && contact[k].trim()).map(k => [k, contact[k].trim().slice(0, 200)]));
    if (!clean.name && !clean.dni) return null;
    const id = contactId(clean);
    return safe(async b => {
      const all = await b.all(CONTACTS);
      const old = all.find(c => c.id === id || (clean.name && fold(c.name) === fold(clean.name) && (!c.dni || !clean.dni)));
      if (old && old.id !== id) await b.remove(CONTACTS, old.id);
      const record = { ...(old ?? {}), ...clean, id, savedAt: now() };
      await b.put(CONTACTS, record);
      const extra = (await b.all(CONTACTS)).sort((a, c) => (c.savedAt ?? 0) - (a.savedAt ?? 0)).slice(MAX_CONTACTS);
      for (const c of extra) await b.remove(CONTACTS, c.id);
      return record;
    }, null);
  }

  const removeContact = id => safe(b => b.remove(CONTACTS, id), undefined);
  const template = hash => safe(async b => (await b.get(TEMPLATES, hash))?.values ?? null, null);
  const saveTemplate = (hash, values) => safe(b => b.put(TEMPLATES, { id: hash, values, savedAt: now() }), undefined);
  const map = (hash, version) => safe(async b => {
    const found = await b.get(MAPS, hash);
    return found?.version === version ? found.map : null;
  }, null);
  const saveMap = (hash, version, value) => safe(b => b.put(MAPS, { id: hash, version, map: value, savedAt: now() }), undefined);
  const forget = () => safe(b => b.clear(), undefined).then(() => memory.clear());

  return { contacts, saveContact, removeContact, template, saveTemplate, map, saveMap, forget };
}
