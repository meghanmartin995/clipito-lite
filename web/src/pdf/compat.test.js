import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { INVENTORY, removeInventory, present } from './compat-inventory.js';

let restore;

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  restore?.();
  restore = null;
});

const load = async () => { await import('./compat.js'); };
const native = () => INVENTORY.filter(([, owner, key]) => owner && key in owner).map(([label, owner, key]) => [label, owner[key]]);

describe('compat polyfill', () => {
  test('installs every inventory API when it is missing', async () => {
    restore = removeInventory();
    const missing = INVENTORY.filter(([, owner, key]) => owner && !(key in owner)).map(([label]) => label);
    expect(missing.length).toBeGreaterThan(20);
    await load();
    const stillMissing = INVENTORY.filter(([, owner, key]) => owner && !(key in owner)).map(([label]) => label);
    expect(stillMissing).toEqual([]);
    expect(typeof globalThis.Iterator).toBe('function');
    expect(Object.getOwnPropertyDescriptor(Math, 'sumPrecise').enumerable).toBe(false);
  });

  test('the installed APIs answer like the native ones', async () => {
    restore = removeInventory();
    await load();

    const bytes = new Uint8Array([0, 15, 255, 16]);
    expect(bytes.toHex()).toBe('000fff10');
    expect(bytes.toBase64()).toBe('AA//EA==');
    expect([...Uint8Array.fromHex('000fff10')]).toEqual([0, 15, 255, 16]);
    expect([...Uint8Array.fromBase64('AA//EA==')]).toEqual([0, 15, 255, 16]);

    for (const C of [Map, WeakMap]) {
      const m = new C();
      const key = {};
      expect(m.getOrInsert(key, 1)).toBe(1);
      expect(m.getOrInsert(key, 2)).toBe(1);
      expect(m.getOrInsertComputed({}, k => k)).toBeTypeOf('object');
    }

    expect(Math.sumPrecise([1e20, 0.1, -1e20])).toBe(0.1);
    expect(Math.sumPrecise([])).toBe(-0);
    expect(Math.sumPrecise([1, 2, 3])).toBe(6);
    expect(() => Math.sumPrecise(['1'])).toThrow(TypeError);

    expect([1, 2, 3, 4].values().map(x => x * 2).filter(x => x > 2).toArray()).toEqual([4, 6, 8]);
    expect([1, 2, 3].values().take(2).toArray()).toEqual([1, 2]);
    expect([1, 2, 3].values().drop(1).toArray()).toEqual([2, 3]);
    expect([[1], [2]].values().flatMap(x => x).toArray()).toEqual([1, 2]);
    expect([1, 2, 3].values().reduce((a, b) => a + b)).toBe(6);
    expect([1, 2, 3].values().some(x => x === 2)).toBe(true);
    expect([1, 2, 3].values().every(x => x < 3)).toBe(false);
    expect([1, 2, 3].values().find(x => x > 1)).toBe(2);
    const seen = [];
    new Set([5, 6]).values().forEach(x => seen.push(x));
    expect(seen).toEqual([5, 6]);
    expect(Iterator.prototype).toBe(Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())));

    await expect(Promise.try(() => 7)).resolves.toBe(7);
    await expect(Promise.try(() => { throw new Error('x'); })).rejects.toThrow('x');
    const r = Promise.withResolvers();
    r.resolve(3);
    await expect(r.promise).resolves.toBe(3);

    expect(URL.parse('https://a.test/x').pathname).toBe('/x');
    expect(URL.parse('/x', 'https://a.test').href).toBe('https://a.test/x');

    expect([...await new Response(new Uint8Array([1, 2])).bytes()]).toEqual([1, 2]);
    if (globalThis.Blob?.prototype.bytes) expect([...await new Blob([new Uint8Array([3])]).bytes()]).toEqual([3]);

    const buf = new Uint8Array([1, 2, 3, 4]).buffer;
    const moved = buf.transferToFixedLength(2);
    expect([...new Uint8Array(moved)]).toEqual([1, 2]);

    expect([...new Set([1, 2, 3]).intersection(new Set([2, 3, 4]))]).toEqual([2, 3]);

    const a = new AbortController();
    const any = AbortSignal.any([new AbortController().signal, a.signal]);
    expect(any.aborted).toBe(false);
    a.abort('why');
    expect(any.aborted).toBe(true);
    expect(any.reason).toBe('why');
    expect(AbortSignal.any([AbortSignal.abort('early')]).reason).toBe('early');

    const stream = new ReadableStream({ start(c) { c.enqueue('a'); c.enqueue('b'); c.close(); } });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(chunks).toEqual(['a', 'b']);
  });

  test('does not replace a native implementation', async () => {
    const before = native();
    expect(before.length).toBeGreaterThan(0);
    // a marker in every slot the environment already fills, so a replacement is visible
    const marks = new Map();
    for (const [label, owner, key] of INVENTORY) {
      if (!owner || !(key in owner)) continue;
      const mark = function mark() {};
      const descriptor = Object.getOwnPropertyDescriptor(owner, key);
      if (!descriptor || !descriptor.configurable) continue;
      marks.set(label, [owner, key, descriptor]);
      Object.defineProperty(owner, key, { ...descriptor, ...(descriptor.get ? {} : { value: mark }) });
    }
    const marked = new Map([...marks].map(([label, [owner, key]]) => [label, owner[key]]));
    restore = () => { for (const [owner, key, descriptor] of marks.values()) Object.defineProperty(owner, key, descriptor); };
    await load();
    for (const [label, [owner, key]] of marks) if (!Object.getOwnPropertyDescriptor(owner, key).get) expect(owner[key], label).toBe(marked.get(label));
  });

  test('still reports what it keeps native', () => {
    expect(present().length).toBeGreaterThan(0);
  });

  test('fromHex throws SyntaxError on odd length or non-hex characters', async () => {
    restore = removeInventory();
    await load();
    expect(() => Uint8Array.fromHex('abc')).toThrow(SyntaxError);
    expect(() => Uint8Array.fromHex('zz')).toThrow(SyntaxError);
  });

  test('URL.parse answers null on an invalid URL', async () => {
    restore = removeInventory();
    await load();
    expect(URL.parse('not a url')).toBeNull();
  });

  test('getOrInsertComputed calls the function only when the key is missing', async () => {
    restore = removeInventory();
    await load();
    const m = new Map([['a', 1]]);
    const fn = vi.fn(() => 2);
    expect(m.getOrInsertComputed('a', fn)).toBe(1);
    expect(fn).not.toHaveBeenCalled();
    expect(m.getOrInsertComputed('b', fn)).toBe(2);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('b');
  });
});
