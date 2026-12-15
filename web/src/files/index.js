/* Saved files: public API. Originals and page lists live in IndexedDB, never leave the browser. */
import * as store from './store.js';

let persistAsked = false;

const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`);

export async function saveSource(name, bytes) {
  const id = newId();
  await store.putSource({ id, name, bytes });
  return id;
}

export const findSource = id => store.getSource(id);

/* record: { id, name, pages, sources } */
export async function saveFile(record) {
  const now = Date.now();
  const previous = await store.getFile(record.id);
  await store.putFile({ ...record, createdAt: previous?.createdAt ?? now, updatedAt: now });
}

export const findFile = id => store.getFile(id);

export async function listFiles() {
  const all = await store.allFiles();
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function renameFile(id, name) {
  const record = await store.getFile(id);
  if (!record) return;
  await store.putFile({ ...record, name, updatedAt: Date.now() });
}

/* Removes the record and the originals no other file uses. Returns what restoreFile needs. */
export async function removeFile(id) {
  const record = await store.getFile(id);
  if (!record) return null;
  const others = (await store.allFiles()).filter(f => f.id !== id);
  const used = new Set(others.flatMap(f => f.sources ?? []));
  const orphans = (record.sources ?? []).filter(s => !used.has(s));
  const sources = (await Promise.all(orphans.map(s => store.getSource(s)))).filter(Boolean);
  await store.deleteFile(id);
  await store.deleteSources(orphans);
  return { record, sources };
}

/* Deletes the originals that no saved file uses (the ones a file left behind when its pages were replaced, or one opened only to read). Call it after saving the file that replaces them. */
export async function removeUnusedSources(ids) {
  const used = new Set((await store.allFiles()).flatMap(f => f.sources ?? []));
  const orphans = [...new Set(ids)].filter(id => !used.has(id));
  if (orphans.length) await store.deleteSources(orphans);
  return orphans.length;
}

export async function restoreFile(removed) {
  if (!removed) return;
  for (const s of removed.sources) await store.putSource(s);
  await store.putFile(removed.record);
}

export const forgetFiles = () => store.clearAll();

export async function keepStorage() {
  if (persistAsked) return;
  persistAsked = true;
  try { await navigator.storage?.persist?.(); } catch { /* the browser may refuse; the files stay saved */ }
}
