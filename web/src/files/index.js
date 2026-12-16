/* Saved files: public API. Originals and page lists live in IndexedDB, never leave the browser. */
import * as store from './store.js';

export { recordOf, docOf } from './service.js';

let persistAsked = false;
let forgetCount = 0; /* a write that began before a forget must not bring a file back */

const newId = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random().toString(36).slice(2)}`);

const removedListeners = new Set();

/* listener(ids) runs when originals are deleted: ids lists them, or is null when every original is (Olvidar).
   pdf/ uses it to close what it has open. Returns a function that removes the listener. */
export function onSourcesRemoved(listener) {
  removedListeners.add(listener);
  return () => removedListeners.delete(listener);
}

function tellRemoved(ids) {
  for (const listener of removedListeners) {
    try { listener(ids); } catch { /* a listener never stops a removal */ }
  }
}

export async function saveSource(name, bytes) {
  const id = newId();
  await store.putSource({ id, name, bytes });
  return id;
}

export const findSource = id => store.getSource(id);

/* Keeps on a saved original that the AI box changed a document made from it: ai is { model, at }. */
export async function markSourceAi(id, ai) {
  const source = await store.getSource(id);
  if (source) await store.putSource({ ...source, ai });
}

/* record: { id, name, pages, sources } */
export async function saveFile(record) {
  const now = Date.now();
  const epoch = forgetCount;
  const previous = await store.getFile(record.id);
  if (epoch !== forgetCount) return;
  await store.putFile({ ...record, createdAt: previous?.createdAt ?? now, updatedAt: now });
}

/* The signed PDF of a file: { key, bytes }. One copy per file; saving another replaces it. */
export async function saveSignedCopy(id, { key, bytes }) {
  const epoch = forgetCount;
  if (!(await store.getFile(id)) || epoch !== forgetCount) return;
  await store.putSigned({ id, key, bytes });
}

export async function findSignedCopy(id) {
  const record = await store.getSigned(id);
  return record ? { key: record.key, bytes: record.bytes } : null;
}

export const findFile = id => store.getFile(id);

/* The conversation of the box about a file (#211): { dropped, turns }, by the file's id. It can come before the file's first save;
   it goes with the file: removing the file or Olvidar deletes it. */
export async function saveConversation(id, conversation) {
  if (typeof id !== 'string' || !id) return;
  const epoch = forgetCount;
  await Promise.resolve();
  if (epoch !== forgetCount) return;
  await store.putConversation({ id, conversation });
}

export async function findConversation(id) {
  return (await store.getConversation(id))?.conversation ?? null;
}

export async function listFiles() {
  const all = await store.allFiles();
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function renameFile(id, name) {
  const epoch = forgetCount;
  const record = await store.getFile(id);
  if (!record || epoch !== forgetCount) return;
  await store.putFile({ ...record, name, updatedAt: Date.now() });
}

/* Removes the record and the originals no other file uses. Returns what restoreFile needs. */
export async function removeFile(id) {
  const record = await store.getFile(id);
  if (!record) {
    await store.deleteConversation(id);
    return null;
  }
  const others = (await store.allFiles()).filter(f => f.id !== id);
  const used = new Set(others.flatMap(f => f.sources ?? []));
  const orphans = (record.sources ?? []).filter(s => !used.has(s));
  const sources = (await Promise.all(orphans.map(s => store.getSource(s)))).filter(Boolean);
  const signed = (await store.getSigned(id)) ?? null;
  const conversation = (await store.getConversation(id)) ?? null;
  await store.deleteFile(id);
  await store.deleteSources(orphans);
  await store.deleteSigned(id);
  await store.deleteConversation(id);
  if (orphans.length) tellRemoved(orphans);
  return { record, sources, signed, conversation };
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
  const epoch = forgetCount;
  for (const s of removed.sources) {
    if (epoch !== forgetCount) return;
    await store.putSource(s);
  }
  if (epoch !== forgetCount) return;
  await store.putFile(removed.record);
  if (removed.signed && epoch === forgetCount) await store.putSigned(removed.signed);
  if (removed.conversation && epoch === forgetCount) await store.putConversation(removed.conversation);
}

export function forgetFiles() {
  forgetCount += 1;
  tellRemoved(null);
  return store.clearAll();
}

export async function keepStorage() {
  if (persistAsked) return;
  persistAsked = true;
  try { await navigator.storage?.persist?.(); } catch { /* the browser may refuse; the files stay saved */ }
}
