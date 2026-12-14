/* The six saved details of this browser, in localStorage; in memory if that is unavailable or full. */
import { DETAIL_KEYS } from './service.js';

export const DETAILS_KEY = 'clipito.details';
export const PENDING_KEY = 'clipito.forget-pending';

const empty = () => Object.fromEntries(DETAIL_KEYS.map(key => [key, '']));
const clean = value => {
  const details = empty();
  for (const key of DETAIL_KEYS) if (typeof value?.[key] === 'string') details[key] = value[key];
  return details;
};

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createDetailsStore({ storage = defaultStorage() } = {}) {
  let memory = null;
  let unsaved = false; // the browser refused the last save: the session copy is the truth
  let pending = false;

  /* The saved details, always with the six keys. */
  function find() {
    if (!unsaved) {
      try {
        const raw = storage.getItem(DETAILS_KEY);
        return raw ? clean(JSON.parse(raw)) : empty();
      } catch {
        // Unavailable or unreadable storage: use the session copy.
      }
    }
    return memory ? { ...memory } : empty();
  }

  /* { ok: true }, or { ok: false, reason: 'not_saved' } when the browser could not keep them: they last for this visit. */
  function save(details) {
    memory = clean(details);
    try {
      storage.setItem(DETAILS_KEY, JSON.stringify(memory));
      unsaved = false;
      return { ok: true };
    } catch {
      unsaved = true;
      return { ok: false, reason: 'not_saved' };
    }
  }

  function forget() {
    memory = null;
    unsaved = false;
    try {
      storage.removeItem(DETAILS_KEY);
    } catch {
      // Nothing is kept in memory either.
    }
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

  return { find, save, forget, isPending, setPending };
}
