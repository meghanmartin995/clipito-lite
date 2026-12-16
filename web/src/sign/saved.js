/* The signature, the initials and the stamp, kept in this browser only (localStorage). Infrastructure. Nothing here uses the network. */
export const SIGNING_KEY = 'clipito.signing';

function storage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/* What is saved: { signature?: { text, png, ink }, initials?: string, stamp?: { shape, ink, name, cif, address, city, phone } }, or null. An unreadable value counts as nothing saved. */
export function findSaved() {
  try {
    const raw = storage()?.getItem(SIGNING_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

/* Throws when the browser does not let it save (storage full or blocked): the caller warns and keeps the value for this visit. */
function write(change) {
  const store = storage();
  if (!store) throw new Error('storage unavailable');
  store.setItem(SIGNING_KEY, JSON.stringify({ ...findSaved(), ...change }));
}

export const saveSignature = ({ text = '', png = null, ink }) => write({ signature: { text, png, ink } });
export const saveInitials = initials => write({ initials });
export const saveStamp = ({ shape = 'rect', ink = 'blue', name = '', cif = '', address = '', city = '', phone = '' }) => write({ stamp: { shape, ink, name, cif, address, city, phone } });

export function forgetSaved() {
  try {
    storage()?.removeItem(SIGNING_KEY);
  } catch { /* nothing to forget if the browser blocks storage */ }
}
