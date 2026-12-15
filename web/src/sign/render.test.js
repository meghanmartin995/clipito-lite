import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { handPng, handWidth } from './render.js';

const order = [];
let load;

beforeEach(() => {
  order.length = 0;
  load = vi.fn(async () => { order.push('load'); });
  Object.defineProperty(document, 'fonts', { value: { load }, configurable: true });
  const ctx = {
    measureText: () => ({ width: 96, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 }),
    fillText: vi.fn(() => order.push('draw')),
  };
  Object.defineProperty(ctx, 'font', { set: value => order.push(`font:${value}`), get: () => '' });
  HTMLCanvasElement.prototype.getContext = () => ctx;
  HTMLCanvasElement.prototype.toBlob = function toBlob(cb) { cb(new Blob([new Uint8Array([1, 2, 3])])); };
});

afterEach(() => { delete document.fonts; });

describe('the typed signature', () => {
  test('the typed signature waits for allura', async () => {
    const { w } = await handPng('Laura', '#123456');
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0][0]).toMatch(/Allura/);
    expect(order.indexOf('load')).toBeLessThan(order.indexOf('draw'));
    expect(order.find(entry => entry.startsWith('font:'))).toMatch(/"Allura"/);
    expect(w).toBeGreaterThan(0);
  });

  test('the width also waits for the font', async () => {
    await handWidth('Laura');
    expect(load.mock.calls[0][0]).toMatch(/Allura/);
  });

  test('without the font loading API it draws without waiting', async () => {
    delete document.fonts;
    const { png } = await handPng('Laura', '#000');
    expect(png.length).toBe(3);
  });
});
