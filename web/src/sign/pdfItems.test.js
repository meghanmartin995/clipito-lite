import { beforeEach, describe, expect, test, vi } from 'vitest';
import { setupSigning, pdfItems } from './index.js';

vi.mock('./render.js', () => ({
  handPng: vi.fn(async text => ({ png: new Uint8Array([1, 2, text.length]), w: 4, h: 1.8 })),
  textPng: vi.fn(async () => ({ png: new Uint8Array([9]), w: 5, h: 2.3 })),
  readPngDataUrl: vi.fn(() => ({ bytes: new Uint8Array([7]), w: 200, h: 100 })),
}));
vi.mock('./stamp-art.js', () => ({ stampArt: vi.fn(() => ({ src: 'data:image/png;base64,AA==', aspect: 2, wPt: 119 })) }));

const saved = { png: null, text: 'Laura', ink: '#222222', initials: 'L', today: 'hoy' };
beforeEach(() => {
  setupSigning({ state: () => ({ pages: [] }), signing: () => saved });
});

describe('pdfItems', () => {
  test('gives the elements of each page, in the page order, and leaves out what draws nothing', async () => {
    const out = await pdfItems([
      { adds: [{ t: 'text', text: 'Hola', x: 10, y: 20 }, { t: 'text', text: ' ', x: 1, y: 1 }, { t: 'check', x: 5, y: 5 }] },
      {},
      { adds: [{ t: 'date', x: 50, y: 50 }] },
    ]);
    expect(out.map(l => l.map(i => i.kind))).toEqual([['text', 'check'], [], ['text']]);
  });

  test('handwriting becomes an image sized as the text it replaces', async () => {
    const [[sig, ini]] = await pdfItems([{ adds: [{ t: 'sig', x: 10, y: 20 }, { t: 'ini', x: 90, y: 95 }] }]);
    expect(sig).toMatchObject({ kind: 'image', x: 0.1, y: 0.2 });
    expect(sig.w).toBeCloseTo(0.06 * 4, 5);
    expect(sig.h).toBeCloseTo(0.06 * 1.8, 5);
    expect(ini.png).toEqual(new Uint8Array([1, 2, 1]));
  });

  test('a drawn signature keeps its proportions', async () => {
    setupSigning({ state: () => ({ pages: [] }), signing: () => ({ ...saved, png: 'data:image/png;base64,AA==' }) });
    const [[sig]] = await pdfItems([{ adds: [{ t: 'sig', x: 10, y: 20 }] }]);
    expect(sig).toMatchObject({ kind: 'image', h: 0.09 });
    expect(sig.w).toBeCloseTo(0.18, 5);
  });

  test('the company stamp is its picture at its real size on an A4 page, times its scale, with its proportions', async () => {
    const [[st]] = await pdfItems([{ adds: [{ t: 'stamp', name: 'Estudio', x: 70, y: 80, s: 2 }] }]);
    expect(st).toMatchObject({ kind: 'image', x: 0.7, y: 0.8, png: new Uint8Array([7]) });
    expect(st.w).toBeCloseTo((119 / 595) * 2, 5);
    expect(st.h).toBeCloseTo(st.w / 2, 5);
  });

  test('a text with characters Helvetica lacks becomes an image', async () => {
    const [[t]] = await pdfItems([{ adds: [{ t: 'text', text: 'Hola 🙂', x: 50, y: 50 }] }]);
    expect(t.kind).toBe('image');
    expect(t.png).toEqual(new Uint8Array([9]));
  });
});
