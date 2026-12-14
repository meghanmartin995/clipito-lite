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
  test('the contract has two Fdo. labels on page 3, above their label', async () => {
    const { pages } = await api.openPdf(sample('contrato-servicios.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots.map(s => [s.page, s.kind, s.label])).toEqual([[2, 'label', 'Fdo. El cliente'], [2, 'label', 'Fdo. El profesional']]);
    expect(spots[0].x).toBeLessThan(spots[1].x);
    const label = spots[1].box;
    expect(spots[1].y).toBeLessThan(label.y0);
  });

  test('a label that ends in two points puts the signature to its right on the same line', async () => {
    const { pages } = await api.openPdf(sample('formulario-domiciliacion.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(spots).toHaveLength(1);
    expect(spots[0].label).toBe('Firma del titular:');
    expect(spots[0].x).toBeGreaterThan(spots[0].box.x1);
    expect(spots[0].y).toBeCloseTo((spots[0].box.y0 + spots[0].box.y1) / 2, 0);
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
});
