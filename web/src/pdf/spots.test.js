import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { makePdf, asFile } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let api;
beforeEach(async () => {
  vi.resetModules();
  api = await import('./index.js');
});

const sample = name => asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name);

async function textPdf(lines, { rotate = 0 } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 600]);
  lines.forEach(([text, x, y]) => page.drawText(text, { x, y, size: 12, font }));
  if (rotate) page.setRotation({ type: 'degrees', angle: rotate });
  return new Uint8Array(await doc.save());
}

describe('findSignSpots', () => {
  test('the contract has two Fdo. labels on page 3, between the label and its rule', async () => {
    const { pages } = await api.openPdf(sample('contrato-servicios.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots.map(s => [s.page, s.kind, s.label])).toEqual([[2, 'label', 'Fdo. El cliente'], [2, 'label', 'Fdo. El profesional']]);
    expect(spots[0].x).toBeLessThan(spots[1].x);
    const label = spots[1].box;
    expect(spots[1].y).toBeGreaterThan(label.y1);
    const rule = (await api.findSignSpots(pages)).lines.find(l => l.page === 2 && /^_{3,}$/.test(l.text) && l.x < spots[1].x && l.x1 > spots[1].x && l.y0 > label.y1);
    expect(spots[1].y).toBeLessThan(rule.y0);
    expect(spots[1].x).toBeCloseTo((rule.x + rule.x1) / 2, 0);
  });

  test('cada etiqueta Fdo. usa la línea de su columna', async () => {
    const rule = '_'.repeat(14);
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 40, 300], ['Fdo. El profesional', 240, 300], [rule, 40, 240], [rule, 240, 240]]), 'a.pdf'));
    const { spots } = await api.findSignSpots(pages);
    const [c, p] = spots.filter(s => s.kind === 'label');
    expect(c.x).toBeLessThan(p.x);
    expect(c.x).toBeLessThan(50);
    expect(p.x).toBeGreaterThan(50);
    const rules = (await api.findSignSpots(pages)).lines.filter(l => /^_{3,}$/.test(l.text));
    expect(rules).toHaveLength(2);
    const [rc, rp] = rules.sort((a, b) => a.x - b.x);
    expect(c.x).toBeCloseTo((rc.x + rc.x1) / 2, 0);
    expect(p.x).toBeCloseTo((rp.x + rp.x1) / 2, 0);
  });

  test('«Firma del padre» with «Fdo.» right under it, in each of two columns, is one site per column', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Firma del padre/madre/tutor 1', 40, 300], ['Firma del padre/madre/tutor 2', 230, 300], ['Fdo.', 40, 288], ['Fdo.', 230, 288]]), 'a.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots.map(s => s.label)).toEqual(['Firma del padre/madre/tutor 1', 'Firma del padre/madre/tutor 2']);
  });

  test('without a rule below, the spot stays above the label', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 100, 300]]), 'a.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots[0].y).toBeLessThan(spots[0].box.y0);
  });

  test('a label that ends in two points puts the signature to its right on the same line', async () => {
    const { pages } = await api.openPdf(sample('formulario-domiciliacion.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots).toHaveLength(1);
    expect(spots[0].label).toBe('Firma del titular:');
    expect(spots[0].x).toBeGreaterThan(spots[0].box.x1);
    expect(spots[0].y).toBeCloseTo((spots[0].box.y0 + spots[0].box.y1) / 2, 0);
  });

  test('a label that ends in two points asks to align the signature left, just after the label', async () => {
    const { pages } = await api.openPdf(sample('formulario-domiciliacion.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots[0].align).toBe('start');
    expect(spots[0].x - spots[0].box.x1).toBeGreaterThan(0);
    expect(spots[0].x - spots[0].box.x1).toBeLessThan(3);
  });

  test('a label without two points does not align left', async () => {
    const { pages } = await api.openPdf(sample('contrato-servicios.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots.length).toBeGreaterThan(0);
    expect(spots.every(s => s.align === undefined)).toBe(true);
  });

  test('a sentence with "firma" inside is not a site', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['El precio es el 50 % a la firma y el resto a la entrega', 20, 500], ['Se firma el contrato', 20, 400]])));
    expect((await api.findSignSpots(pages)).spots).toEqual([]);
  });

  test('a line that starts with Firma is a site; a scanned page has none', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['firma del contratante', 50, 100]])));
    const { spots } = await api.findSignSpots(pages);
    expect(spots).toHaveLength(1);
    const blank = await api.openPdf(asFile(await makePdf({ pages: 1 })));
    expect((await api.findSignSpots(blank.pages)).spots).toEqual([]);
  });

  test('a signed signature field is not a site', async () => {
    const { pages } = await api.openPdf(asFile(await makePdf({ pages: 1, signature: true })));
    expect((await api.findSignSpots(pages)).spots).toEqual([]);
  });

  test('a page that is turned back to upright gives the same site as one never turned', async () => {
    const flat = await api.openPdf(asFile(await textPdf([['Fdo. Ana', 40, 100]])));
    const spun = await api.openPdf(asFile(await textPdf([['Fdo. Ana', 40, 100]], { rotate: 180 })));
    const [a] = (await api.findSignSpots(flat.pages)).spots;
    expect((await api.findSignSpots(spun.pages)).spots).toEqual([]); // upside down: not a readable line
    const [b] = (await api.findSignSpots([{ ...spun.pages[0], rot: 180 }])).spots;
    expect(b.x).toBeCloseTo(a.x, 0);
    expect(b.y).toBeCloseTo(a.y, 0);
  });

  test('a rule with a gap smaller than the signature takes a smaller one, centred in the gap', async () => {
    const rule = '_'.repeat(14);
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 40, 300], [rule, 40, 260]]), 'a.pdf'));
    const [spot] = (await api.findSignSpots(pages)).spots;
    const found = await api.findSignSpots(pages);
    const r = found.lines.find(l => /^_{3,}$/.test(l.text));
    expect(spot.s).toBeGreaterThanOrEqual(0.5);
    expect(spot.s).toBeLessThan(1);
    expect(spot.w).toBeCloseTo(20 * spot.s, 1);
    expect(spot.y - spot.h / 2).toBeGreaterThan(spot.box.y1);
    expect(spot.y + spot.h / 2).toBeLessThan(r.y0);
    expect(spot.y).toBeCloseTo((spot.box.y1 + r.y0) / 2, 1);
  });

  test('a rule with room for the whole signature gives scale 1 and the size of the signature', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 40, 400], ['_'.repeat(14), 40, 200]]), 'a.pdf'));
    const [spot] = (await api.findSignSpots(pages)).spots;
    expect(spot.s).toBe(1);
    expect(spot.w).toBe(20);
    expect(spot.h).toBeCloseTo(9 * 400 / 600, 1);
  });

  test('a rule too close for half a signature does not count: the spot stays above the label', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 40, 300], ['_'.repeat(14), 40, 290]]), 'a.pdf'));
    const [spot] = (await api.findSignSpots(pages)).spots;
    expect(spot.y).toBeLessThan(spot.box.y0);
    expect(spot.s).toBe(1);
  });

  test('a rule in the other column is never taken', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Fdo. El cliente', 40, 300], ['_'.repeat(14), 260, 240]]), 'a.pdf'));
    const [spot] = (await api.findSignSpots(pages)).spots;
    expect(spot.y).toBeLessThan(spot.box.y0);
  });

  test('a label with two points gets a scale and a size, and the box does not touch the line below', async () => {
    const { pages } = await api.openPdf(asFile(await textPdf([['Firma del titular:', 40, 300], ['Nombre y apellidos', 40, 274]]), 'a.pdf'));
    const found = await api.findSignSpots(pages);
    const [spot] = found.spots;
    const below = found.lines.find(l => l.text === 'Nombre y apellidos');
    expect(spot.align).toBe('start');
    expect(spot.s).toBeGreaterThanOrEqual(0.5);
    expect(spot.s).toBeLessThanOrEqual(1);
    expect(spot.w).toBeCloseTo(20 * spot.s, 1);
    expect(spot.y + spot.h / 2).toBeLessThanOrEqual(below.y0 + 0.01);
  });
});
