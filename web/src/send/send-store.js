/* What this browser keeps of the documents it sent to be signed: localStorage, by file id.
   An entry is { signerToken, senderToken, signer, sentAt, status, reason, record, expiresAt }; status is waiting, signed or declined.
   A document only sent to read (Solo enviar) is { viewToken, signer (who it went to), sentAt, status: shared, expiresAt }.
   If the storage is unavailable the entries live in memory for the visit. */
export const SENDS_KEY = 'clipito.sends';

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createSendStore({ storage = defaultStorage() } = {}) {
  let memory = null;

  function read() {
    try {
      const parsed = JSON.parse(storage.getItem(SENDS_KEY) || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return memory ?? {};
    }
  }

  function write(all) {
    try {
      storage.setItem(SENDS_KEY, JSON.stringify(all));
      memory = null;
    } catch {
      memory = all;
    }
  }

  return {
    find: fileId => read()[fileId] ?? null,
    count: () => Object.keys(read()).length,
    save(fileId, entry) {
      write({ ...read(), [fileId]: entry });
    },
    drop(fileId) {
      const { [fileId]: _gone, ...rest } = read();
      write(rest);
    },
    clear() {
      memory = null;
      try { storage.removeItem(SENDS_KEY); } catch { /* nothing kept */ }
    },
  };
}
