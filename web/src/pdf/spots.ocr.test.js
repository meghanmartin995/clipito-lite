import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { asFile } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: drawing the page for the OCR and the OCR itself are doubles; reading the PDF is real
vi.mock('./reader.js', async importActual => ({ ...(await importActual()), drawPage: vi.fn(async () => ({ width: 100, height: 100 })) }));
vi.mock('../ocr/index.js', async importActual => ({ ...(await importActual()), findImageText: vi.fn() }));

const PNG = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

/* A page that is only a picture, as a scan or a photo: 400 × 600 points, turned by rotate. */
async function scanPdf({ rotate = 0 } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 600]);
  page.drawImage(await doc.embedPng(PNG), { x: 0, y: 0, width: 400, height: 600 });
  if (rotate) page.setRotation({ type: 'degrees', angle: rotate });
  return asFile(new Uint8Array(await doc.save()), 'escaneo.pdf');
}

/* An OCR item as ocr/ gives it: points of the unrotated page, y on the baseline. */
const item = (str, x, y, size = 12) => ({ str, x, y, w: str.length * size * 0.5, h: size, size });

let api;
let ocr;
beforeEach(async () => {
  vi.resetModules();
  api = await import('./index.js');
  ocr = await import('../ocr/index.js');
  ocr.findImageText.mockReset();
});

describe('findSignSpots on a photo or a scan', () => {
  test('«Firma:» read with OCR is a site beside the label, and the page is read once for filling and signing', async () => {
    ocr.findImageText.mockResolvedValue({ items: [item('Fecha:', 60, 260), item('Firma:', 60, 200), item('Se ruega devolver los libros a tiempo.', 60, 80)], blurry: false });
    const { pages } = await api.openPdf(await scanPdf());
    await api.findPageReading(pages[0]);
    const { spots, lines } = await api.findSignSpots(pages);
    expect(ocr.findImageText).toHaveBeenCalledTimes(1);
    expect(lines.map(l => l.text)).toEqual(['Fecha:', 'Firma:', 'Se ruega devolver los libros a tiempo.']);
    expect(spots).toHaveLength(1);
    const [s] = spots;
    expect(s).toMatchObject({ page: 0, kind: 'label', label: 'Firma:', align: 'start' });
    expect(s.box.x0).toBeCloseTo(15, 0);
    expect(s.x).toBeGreaterThan(s.box.x1);
    expect(s.y).toBeGreaterThan(s.box.y0);
    expect(s.y).toBeLessThan(s.box.y1);
    const fecha = lines.find(l => l.text === 'Fecha:');
    expect(s.y - s.h / 2).toBeGreaterThan(fecha.y1);
  });

  test('when the reading misses «Firma:», the words alone in the blanks are read once more and only what it missed is added', async () => {
    const first = [item('Fecha:', 60, 260), item('Se ruega devolver los libros a tiempo.', 60, 80)];
    const sparse = [item('Fec', 60, 260), item('ha:', 78, 260), item('Firma:', 60, 200)];
    ocr.findImageText.mockImplementation(async (canvas, { sparse: alone }) => ({ items: alone ? sparse : first, blurry: false }));
    const { pages } = await api.openPdf(await scanPdf());
    const { spots, lines } = await api.findSignSpots(pages);
    expect(ocr.findImageText).toHaveBeenCalledTimes(2);
    expect(ocr.findImageText.mock.calls.map(([, o]) => Boolean(o.sparse))).toEqual([false, true]);
    expect(lines.map(l => l.text)).toEqual(['Fecha:', 'Firma:', 'Se ruega devolver los libros a tiempo.']);
    expect(spots.map(s => [s.label, s.align])).toEqual([['Firma:', 'start']]);
    await api.findSignSpots(pages);
    expect(ocr.findImageText).toHaveBeenCalledTimes(2);
  });

  test('on a page turned 90°, the OCR lines are placed as the page is seen', async () => {
    // seen 600 × 400: «Firma:» 100 points from the left, its baseline 150 points from the bottom (unrotated x = 400 - 150, y = 100)
    const firma = { ...item('Firma:', 250, 100), w: 36 };
    ocr.findImageText.mockResolvedValue({ items: [firma], blurry: false });
    const { pages } = await api.openPdf(await scanPdf({ rotate: 90 }));
    const { spots } = await api.findSignSpots(pages);
    expect(spots).toHaveLength(1);
    expect(spots[0].box.x0).toBeCloseTo(100 / 600 * 100, 0);
    expect(spots[0].box.x1).toBeCloseTo(136 / 600 * 100, 0);
    expect(spots[0].box.y1).toBeGreaterThan(62.5);
    expect(spots[0].box.y0).toBeLessThan(62.5);
  });

  test('a page whose OCR fails or reads nothing has no sites', async () => {
    ocr.findImageText.mockRejectedValue(new Error('no OCR'));
    const { pages } = await api.openPdf(await scanPdf());
    expect(await api.findSignSpots(pages)).toEqual({ spots: [], lines: [] });
  });

  test('a page with a text layer is not read with OCR', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.drawImage(await doc.embedPng(PNG), { x: 0, y: 0, width: 40, height: 40 });
    page.drawText('Firma:', { x: 60, y: 200, size: 12 });
    const { pages } = await api.openPdf(asFile(new Uint8Array(await doc.save()), 'texto.pdf'));
    const { spots } = await api.findSignSpots(pages);
    expect(ocr.findImageText).not.toHaveBeenCalled();
    expect(spots.map(s => s.label)).toEqual(['Firma:']);
  });
});
