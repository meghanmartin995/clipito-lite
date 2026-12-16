import { beforeEach, describe, expect, test, vi } from 'vitest';

const found = { spots: [], lines: [] };
const captureError = vi.hoisted(() => vi.fn());
vi.mock('../pdf/index.js', () => ({ findSignSpots: async () => found, pageGeometry: () => ({ w: 600, h: 800, rot: 0 }) }));
vi.mock('../sentry.js', () => ({ captureError }));

let setupSigning;
let signing;
let signForMe;
let isSigning;
let findSignSite;
let host;
let item;
beforeEach(async () => {
  vi.resetModules();
  ({ setupSigning, signForMe, isSigning, findSignSite } = await import('./index.js'));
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

describe('what Rellenar por mí wrote never decides the side', () => {
  const text = (t, y, x = 10) => ({ page: 0, x, x1: x + 50, y, y0: y - 1, y1: y + 1, text: t });
  const labelSite = (label, x) => ({ page: 0, kind: 'label', label, x: x + 10, y: 66, s: 1, w: 20, h: 6, box: { x0: x, x1: x + 15, y0: 69, y1: 71 } });
  const cliente = labelSite('Fdo. El cliente', 10);
  const profesional = labelSite('Fdo. El profesional', 50);
  const doc = fills => ({ pages: [{ id: 'p1', src: 's1', n: 0, adds: [] }], fills });
  // a value over the blank at y 23 % of a page of 600 x 800 points: its box in points of the page, y from the bottom
  const over = (value, yPct) => ({ key: 'name', kind: 'gap', value, x: 120, w: 150, h: 12, y: 800 - (yPct / 100) * 800 - 6 });

  beforeEach(() => {
    found.spots = [cliente, profesional];
    found.lines = [
      text('De una parte, EL CLIENTE: Estudio Pérez, S.L., representada', 10), text('por D. Juan Pérez Gómez, con DNI 12345678Z.', 13),
      text('De otra parte, EL PROFESIONAL:', 20), text('Nombre: ______________', 23), text('DNI/NIE: ______________', 26),
      text('Ambas partes se reconocen capacidad', 34), text('Fdo. El cliente', 70), text('Fdo. El profesional', 70, 50),
    ];
    host.details = () => ({ name: 'Laura Martín Ruiz', dni: '12345678Z' });
  });

  test('without fills the DNI in the client\'s paragraph picks the client', async () => {
    host.state = () => doc({});
    expect(await findSignSite()).toMatchObject({ x: cliente.x });
  });

  test('what Rellenar por mí wrote over the blanks of a party does not turn the side: the DNI in the text still picks the client', async () => {
    host.state = () => doc({ p1: [over('Laura Martín Ruiz', 23), { ...over('12345678Z', 26), key: 'dni' }, { ...over('', 30), key: 'email' }] });
    expect(await findSignSite()).toMatchObject({ x: cliente.x });
  });

  test('with details that are only in what was filled there is no clear site: the person chooses', async () => {
    host.details = () => ({ name: 'Laura Martín Ruiz', dni: '00000000T' });
    host.state = () => doc({ p1: [over('Laura Martín Ruiz', 23), { ...over('00000000T', 26), key: 'dni' }] });
    expect(await findSignSite()).toBeNull();
  });
});
