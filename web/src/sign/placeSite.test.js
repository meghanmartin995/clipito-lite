import { beforeEach, describe, expect, test, vi } from 'vitest';

const found = { spots: [], lines: [] };
const captureError = vi.hoisted(() => vi.fn());
vi.mock('../pdf/index.js', () => ({ findSignSpots: async () => found }));
vi.mock('../sentry.js', () => ({ captureError }));

let setupSigning;
let signing;
let signForMe;
let isSigning;
let host;
let item;
beforeEach(async () => {
  vi.resetModules();
  ({ setupSigning, signForMe, isSigning } = await import('./index.js'));
  item = { t: 'sig', x: 0, y: 0 };
  const el = {};
  host = {
    isReal: () => true, hasSignature: () => true, details: () => ({}), state: () => ({ pages: [{ id: 1, adds: [item] }] }),
    placeSignature: vi.fn(), selected: () => ({ page: 0, index: 0, item, el }), refreshItem: vi.fn(), toast: vi.fn(),
    startPlace: vi.fn(), openSignature: vi.fn(), signing: () => signing,
  };
  signing = {};
  captureError.mockClear();
  found.lines = [];
  setupSigning(host);
});

const site = extra => ({ page: 0, kind: 'label', label: 'Fdo. A', x: 50, y: 30, box: { x0: 0, x1: 1, y0: 0, y1: 1 }, ...extra });
const rule = (x, x1, y = 29) => ({ page: 0, x, x1, y, y0: y - 0.6, y1: y + 0.6, text: '__________' });
const labelBox = { x0: 40, x1: 60, y0: 20, y1: 22 };
const pngUrl = (w, h) => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47]);
  new DataView(bytes.buffer).setUint32(16, w);
  new DataView(bytes.buffer).setUint32(20, h);
  return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
};
const placedAt = () => host.placeSignature.mock.calls[0][0];

describe('placing the signature at a site', () => {
  test('a line wider than the signature gives the placed signature the scale that fills it, centred, its lower edge on the line', async () => {
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 70)];
    await signForMe();
    expect(host.placeSignature).toHaveBeenCalledTimes(1);
    expect(placedAt().page).toBe(0);
    expect(placedAt().x).toBeCloseTo(55, 5);
    expect(item.s).toBe(1.5);
    expect(placedAt().y + 3 * item.s).toBeLessThanOrEqual(29.6);
    expect(placedAt().y + 3 * item.s).toBeGreaterThan(28);
    expect(placedAt().align).toBeUndefined();
    expect(host.refreshItem).toHaveBeenCalledWith(expect.anything(), item);
  });

  test('isSigning holds from the press until the signature is on the page, so the ask box waits before its next step', async () => {
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 70)];
    expect(isSigning()).toBe(false);
    const signed = signForMe();
    expect(isSigning()).toBe(true);
    await signed;
    expect(host.placeSignature).toHaveBeenCalledTimes(1);
    expect(isSigning()).toBe(false);
  });

  test('a signature field gets the signature scaled to fit inside it and centred', async () => {
    found.spots = [{ page: 0, kind: 'field', label: 'Firma', x: 50, y: 80, s: 1, w: 20, h: 6, box: { x0: 30, x1: 70, y0: 75, y1: 85 } }];
    await signForMe();
    expect(placedAt()).toMatchObject({ page: 0, x: 50, y: 80 });
    expect(item.s).toBeCloseTo(1.66, 2); // 10 % of the height over a signature 6 % high; the 40 % width would allow 2
    expect(20 * item.s).toBeLessThanOrEqual(40);
  });

  test('a line narrower than the signature gives the placed signature the scale that fits', async () => {
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 52)];
    await signForMe();
    expect(placedAt().x).toBeCloseTo(46, 5);
    expect(20 * item.s).toBeLessThanOrEqual(12 + 1e-9);
    expect(item.s).toBeGreaterThan(0.5);
    expect(host.refreshItem).toHaveBeenCalledWith(expect.anything(), item);
  });

  test('a site with no line is placed by the centre of its box, its left edge where the site says', async () => {
    found.spots = [site({ s: 1, w: 20, h: 6, x: 30, y: 30, align: 'start', box: { x0: 20, x1: 29, y0: 29, y1: 31 } })];
    found.lines = [{ page: 0, x: 45, x1: 90, y: 30, y0: 29.5, y1: 30.5, text: 'texto de al lado' }];
    await signForMe();
    expect(placedAt().x - 20 * item.s / 2).toBeCloseTo(30, 5);
    expect(placedAt().x + 20 * item.s / 2).toBeLessThanOrEqual(45 + 1e-9);
    expect(item.s).toBeLessThan(1);
    expect(placedAt().y).toBeCloseTo(30, 5);
  });

  test('the size of the saved drawn signature, not the nominal one, decides the scale', async () => {
    signing = { png: pngUrl(200, 100) };
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 49)];
    await signForMe();
    expect(captureError).not.toHaveBeenCalled();
    expect(item.s).toBeCloseTo(0.5, 5);
  });

  test('a drawn signature narrower than the line is not scaled', async () => {
    signing = { png: pngUrl(100, 100) };
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 49)];
    await signForMe();
    expect(item.s).toBeUndefined();
    expect(placedAt().x).toBeCloseTo(44.5, 5);
  });

  test('CB-04: when the signature cannot be measured the nominal width is used and the failure is reported', async () => {
    signing = { png: pngUrl(0, 0) };
    found.spots = [site({ s: 1, w: 20, h: 6, box: labelBox })];
    found.lines = [rule(40, 52)];
    await signForMe();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(host.placeSignature).toHaveBeenCalledTimes(1);
    expect(20 * item.s).toBeLessThanOrEqual(12 + 1e-9);
  });
});
