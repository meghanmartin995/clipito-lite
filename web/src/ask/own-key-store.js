/* The person's own Anthropic key, in localStorage; in memory if that is unavailable. */
export const OWN_KEY = 'clipito.own-key';

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createOwnKeyStore({ storage = defaultStorage() } = {}) {
  let memory = '';
  let inMemory = false;

  function find() {
    if (inMemory) return memory;
    try {
      // localStorage wins, also when it answers null (another tab removed the key).
      const stored = storage.getItem(OWN_KEY);
      return typeof stored === 'string' ? stored.trim() : '';
    } catch {
      // Unavailable storage: use the session copy.
      return memory;
    }
  }

  function save(key) {
    memory = String(key).trim();
    try {
      storage.setItem(OWN_KEY, memory);
    } catch {
      // The session copy is enough from now on.
      inMemory = true;
    }
  }

  function remove() {
    memory = '';
    try {
      storage.removeItem(OWN_KEY);
    } catch {
      // The session copy is already empty.
    }
  }

  return { find, save, remove };
}
