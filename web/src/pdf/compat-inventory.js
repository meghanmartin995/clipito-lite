/* Test support: the APIs compat.js polyfills, and a way to take them out of the environment and put them back. */
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
const HELPERS = ['map', 'filter', 'some', 'every', 'find', 'reduce', 'forEach', 'flatMap', 'take', 'drop', 'toArray'];

/* [label, owner, key]. The owner is read lazily because some classes are missing in some environments. */
export const INVENTORY = [
  ...[['Map', Map], ['WeakMap', WeakMap]].flatMap(([name, C]) => [
    [`${name}.prototype.getOrInsert`, C.prototype, 'getOrInsert'],
    [`${name}.prototype.getOrInsertComputed`, C.prototype, 'getOrInsertComputed'],
  ]),
  ['Math.sumPrecise', Math, 'sumPrecise'],
  ['Iterator', globalThis, 'Iterator'],
  ...HELPERS.map(name => [`Iterator.prototype.${name}`, iteratorProto, name]),
  ['Promise.try', Promise, 'try'],
  ['Promise.withResolvers', Promise, 'withResolvers'],
  ['URL.parse', URL, 'parse'],
  ['Response.prototype.bytes', globalThis.Response?.prototype, 'bytes'],
  ['Blob.prototype.bytes', globalThis.Blob?.prototype, 'bytes'],
  ['ArrayBuffer.prototype.transferToFixedLength', ArrayBuffer.prototype, 'transferToFixedLength'],
  ['Set.prototype.intersection', Set.prototype, 'intersection'],
  ['AbortSignal.any', globalThis.AbortSignal, 'any'],
  ['ReadableStream.prototype.values', globalThis.ReadableStream?.prototype, 'values'],
  ['ReadableStream.prototype[Symbol.asyncIterator]', globalThis.ReadableStream?.prototype, Symbol.asyncIterator],
  ['Uint8Array.prototype.toHex', Uint8Array.prototype, 'toHex'],
  ['Uint8Array.prototype.toBase64', Uint8Array.prototype, 'toBase64'],
  ['Uint8Array.fromHex', Uint8Array, 'fromHex'],
  ['Uint8Array.fromBase64', Uint8Array, 'fromBase64'],
];

/* Deletes every inventory API from the environment. Returns a function that puts back what was there. */
export function removeInventory() {
  const saved = [];
  for (const [, owner, key] of INVENTORY) {
    if (!owner) continue;
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (!descriptor) continue;
    saved.push([owner, key, descriptor]);
    delete owner[key];
  }
  return () => {
    for (const [owner, key, descriptor] of saved) Object.defineProperty(owner, key, descriptor);
  };
}

/* The inventory entries the environment has right now. */
export const present = () => INVENTORY.filter(([, owner, key]) => owner && key in owner).map(([label]) => label);
