/* The six saved details of this browser, in localStorage, encrypted with the browser's own key (details-vault.js); in memory if
   that is unavailable or full. find() and save() stay synchronous: the details are read into memory once (ready), and each save
   is written sealed right after. A browser without IndexedDB or WebCrypto keeps them as before, in plain text. */
import { DETAIL_KEYS } from './service.js';
import { createVault, isSealed } from './details-vault.js';

export const DETAILS_KEY = 'clipito.details';
export const PENDING_KEY = 'clipito.forget-pending';
const PENDING_SAVE_KEY = 'clipito.details-check';

const empty = () => Object.fromEntries(DETAIL_KEYS.map(key => [key, '']));
/* A detail as plain text: the bold marks and backticks of a chat answer (a «** Calle…» saved from one, 22 Dec) and a list dash
   at its start go, so they are never written into a document. */
export const plainDetail = text => text.replace(/[*`]+/g, '').replace(/^\s*[-•]\s+/, '').replace(/\s+/g, ' ').trim();
const clean = value => {
  const details = empty();
  for (const key of DETAIL_KEYS) if (typeof value?.[key] === 'string') details[key] = plainDetail(value[key]);
  return details;
};

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createDetailsStore({ storage = defaultStorage(), vault = createVault() } = {}) {
  let memory = null;
  let pending = false;
  let writing = Promise.resolve();
  let known; // the stored text the memory copy stands for: when storage holds something else (another tab, Borrar), it is read again
  let failed = false; // the browser refused the last save: the session copy is the truth

  const rawNow = () => {
    try {
      return storage.getItem(DETAILS_KEY);
    } catch {
      return undefined; // unavailable storage
    }
  };
  const parse = raw => {
    try {
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null; // unreadable
    }
  };
  const write = value => {
    const raw = JSON.stringify(value);
    storage.setItem(DETAILS_KEY, raw);
    known = raw;
  };

  /* Reads what storage holds now into memory. Plain details (saved before encryption, or by a browser with no vault) are read at
     once and sealed in their place; sealed ones are opened with the key. Resolves when memory is up to date; null when storage holds what memory stands for. */
  function sync() {
    const raw = rawNow();
    if (raw === undefined || raw === known) return null; // nothing new
    known = raw;
    failed = false;
    const stored = parse(raw);
    if (!stored) { memory = null; return Promise.resolve(); }
    if (!isSealed(stored)) {
      memory = clean(stored);
      if (!vault) return Promise.resolve();
      const plain = memory;
      return vault.seal(plain).then(sealed => { if (memory === plain && rawNow() === raw) write(sealed); }, () => {});
    }
    memory = null;
    return (vault ? vault.open(stored) : Promise.reject(new Error('no vault'))).then(
      value => { if (known === raw && memory === null) memory = clean(value); }, // a save meanwhile wins
      () => { if (known === raw && memory === null) memory = empty(); }, // the key is gone (site data cleared in part): what was sealed with it cannot be read
    );
  }
  let ready = sync() ?? Promise.resolve();

  /* The saved details, always with the six keys. */
  function find() {
    if (!failed) {
      const next = sync();
      if (next) ready = next;
    }
    return memory ? { ...memory } : empty();
  }

  /* { ok: true }, or { ok: false, reason: 'not_saved' } when the browser could not keep them: they last for this visit. */
  function save(details) {
    sync(); // what storage holds now (another tab, Borrar) is the base this save replaces
    const next = clean(details);
    memory = next;
    try {
      storage.setItem(PENDING_SAVE_KEY, '1'); // the browser takes a write now: the sealed one follows
      storage.removeItem(PENDING_SAVE_KEY);
    } catch {
      failed = true;
      return { ok: false, reason: 'not_saved' };
    }
    failed = false;
    writing = writing.then(async () => {
      if (memory !== next) return; // a later save or Borrar won
      let value = next;
      try {
        if (vault) value = await vault.seal(next);
      } catch {
        // No vault in this browser: plain, as before.
      }
      // storage changed meanwhile (another tab, Borrar): that wins, and find() reads it
      if (memory === next && rawNow() === known) try { write(value); } catch { failed = true; }
    });
    return { ok: true };
  }

  function forget() {
    memory = null;
    failed = false;
    known = null;
    try {
      storage.removeItem(DETAILS_KEY);
    } catch {
      // Nothing is kept in memory either.
    }
    vault?.destroy().catch(() => {});
  }

  function isPending() {
    try {
      const stored = storage.getItem(PENDING_KEY);
      if (stored !== null) return stored === '1';
    } catch {
      // Use the session copy.
    }
    return pending;
  }

  function setPending(value) {
    pending = Boolean(value);
    try {
      if (pending) storage.setItem(PENDING_KEY, '1');
      else storage.removeItem(PENDING_KEY);
    } catch {
      // The session copy is enough.
    }
  }

  /* settled(): resolves once the details are read and the last save is written (tests, and the app before it shows them). */
  const settled = () => ready.then(() => writing);
  return { find, save, forget, isPending, setPending, get ready() { return ready; }, settled };
}
