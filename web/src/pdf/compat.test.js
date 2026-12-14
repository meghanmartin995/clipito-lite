import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const PROTO = ['toHex', 'toBase64'];
const STATIC = ['fromHex', 'fromBase64'];
const saved = {};

beforeEach(() => {
  for (const k of PROTO) saved[k] = Object.getOwnPropertyDescriptor(Uint8Array.prototype, k);
  for (const k of STATIC) saved[k] = Object.getOwnPropertyDescriptor(Uint8Array, k);
  vi.resetModules();
});

afterEach(() => {
  for (const k of PROTO) saved[k] ? Object.defineProperty(Uint8Array.prototype, k, saved[k]) : delete Uint8Array.prototype[k];
  for (const k of STATIC) saved[k] ? Object.defineProperty(Uint8Array, k, saved[k]) : delete Uint8Array[k];
});

describe('compat polyfill', () => {
  test('installs the hex and base64 methods when they are missing', async () => {
    for (const k of PROTO) delete Uint8Array.prototype[k];
    for (const k of STATIC) delete Uint8Array[k];
    await import('./compat.js');
    const bytes = new Uint8Array([0, 15, 255, 16]);
    expect(bytes.toHex()).toBe('000fff10');
    expect(bytes.toBase64()).toBe('AA//EA==');
    expect([...Uint8Array.fromHex('000fff10')]).toEqual([0, 15, 255, 16]);
    expect([...Uint8Array.fromBase64('AA//EA==')]).toEqual([0, 15, 255, 16]);
    expect(() => Uint8Array.fromHex('abc')).toThrow(SyntaxError);
  });

  test('does not replace a native implementation', async () => {
    const marks = {};
    for (const k of PROTO) Object.defineProperty(Uint8Array.prototype, k, { configurable: true, writable: true, value: (marks[k] = function mark() { return k; }) });
    for (const k of STATIC) Object.defineProperty(Uint8Array, k, { configurable: true, writable: true, value: (marks[k] = function mark() { return k; }) });
    await import('./compat.js');
    for (const k of PROTO) expect(Uint8Array.prototype[k]).toBe(marks[k]);
    for (const k of STATIC) expect(Uint8Array[k]).toBe(marks[k]);
  });
});
