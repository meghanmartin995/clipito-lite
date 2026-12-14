import { beforeEach, describe, expect, test, vi } from 'vitest';

const found = { spots: [], lines: [] };
vi.mock('../pdf/index.js', () => ({ findSignSpots: async () => found }));

let setupSigning;
let signForMe;
let host;
let item;
beforeEach(async () => {
  vi.resetModules();
  ({ setupSigning, signForMe } = await import('./index.js'));
  item = { t: 'sig', x: 0, y: 0 };
  const el = {};
  host = {
    isReal: () => true, hasSignature: () => true, details: () => ({}), state: () => ({ pages: [{ id: 1, adds: [item] }] }),
    placeSignature: vi.fn(), selected: () => ({ page: 0, index: 0, item, el }), refreshItem: vi.fn(), toast: vi.fn(),
    startPlace: vi.fn(), openSignature: vi.fn(),
  };
  setupSigning(host);
});

const site = extra => ({ page: 0, kind: 'label', label: 'Fdo. A', x: 50, y: 30, box: { x0: 0, x1: 1, y0: 0, y1: 1 }, ...extra });

describe('placing the signature at a site', () => {
  test('a site at full scale is placed as it is, with no scale on the signature', async () => {
    found.spots = [site({ s: 1, w: 20, h: 6 })];
    await signForMe();
    expect(host.placeSignature).toHaveBeenCalledWith(found.spots[0]);
    expect(item.s).toBeUndefined();
  });

  test('a site with a smaller scale gives that scale to the placed signature', async () => {
    found.spots = [site({ s: 0.55, w: 11, h: 3.5 })];
    await signForMe();
    expect(host.placeSignature).toHaveBeenCalledWith({ page: 0, x: 50, y: 30 });
    expect(item.s).toBe(0.55);
    expect(host.refreshItem).toHaveBeenCalledWith(expect.anything(), item);
  });

  test('a site aligned left with a smaller scale is placed by its centre, its left edge where the site says', async () => {
    found.spots = [site({ s: 0.6, w: 12, h: 4, x: 30, align: 'start' })];
    await signForMe();
    expect(host.placeSignature).toHaveBeenCalledWith({ page: 0, x: 36, y: 30 });
    expect(item.s).toBe(0.6);
  });
});
