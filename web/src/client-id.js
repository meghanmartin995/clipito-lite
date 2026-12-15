/* Anonymous id of this browser, sent as X-Client-Id. Kept in localStorage; in memory if that is unavailable. */
export const CLIENT_ID_KEY = 'clipito.client-id';

let memoryId = null;

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function getClientId({ storage = defaultStorage(), newId = () => crypto.randomUUID() } = {}) {
  try {
    const stored = storage?.getItem(CLIENT_ID_KEY);
    if (stored) return stored;
    const id = memoryId || newId();
    storage.setItem(CLIENT_ID_KEY, id);
    memoryId = null;
    return id;
  } catch {
    memoryId = memoryId || newId();
    return memoryId;
  }
}
