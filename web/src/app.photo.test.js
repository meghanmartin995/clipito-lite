import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf, asFile } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the page drawing and the OCR itself are doubles; the rest is real
vi.mock('./pdf/reader.js', async importActual => ({ ...(await importActual()), drawPage: vi.fn(async () => ({ width: 100, height: 100 })) }));
const heicLib = vi.hoisted(() => ({ loads: true }));
// jsdom has no Worker: heic-to is a double that either does not load or does not decode
vi.mock('heic-to/csp', () => {
  if (!heicLib.loads) throw new Error('no se puede cargar');
  return { heicTo: async () => { throw new Error('ERR_LIBHEIF format not supported'); } };
});
vi.mock('./ocr/index.js', async importActual => ({ ...(await importActual()), findImageText: vi.fn() }));

const fixture = name => readFileSync(new URL(name, import.meta.url));
const photo = (name = 'formulario-nitido.png') => new File([fixture(`./ocr/__fixtures__/${name}`)], name, { type: 'image/png' });

let api;
let ocr;

beforeEach(async () => {
  vi.resetModules();
  await (await import('./files/index.js')).forgetFiles();
  api = await import('./pdf/index.js');
  ocr = await import('./ocr/index.js');
  ocr.findImageText.mockReset();
});

describe('fotos', () => {
  test('una foto PNG se abre como una página que cabe en A4', async () => {
    const r = await api.openPdf(photo());
    expect(r.name).toBe('formulario-nitido');
    expect(r.pages).toHaveLength(1);
    const { w, h } = api.pageGeometry(r.pages[0]);
    expect(h).toBeCloseTo(842, 0);
    expect(w / h).toBeCloseTo(1404 / 1988, 2);
    expect(r.saved).toBe(true);
  });

  test('una foto añadida da su página al final', async () => {
    const base = await api.openPdf(asFile(await makePdf({ pages: 2 }), 'dos.pdf'));
    const added = await api.addPdf(photo());
    expect(added).toHaveLength(1);
    expect(added[0].src).not.toBe(base.srcId);
  });

  test('un jpg dañado falla con bad_image y no se guarda nada', async () => {
    const files = await import('./files/index.js');
    const before = (await files.listFiles?.())?.length;
    for (const bytes of [new Uint8Array([1, 2, 3, 4, 5]), new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0])]) {
      await expect(api.openPdf(new File([bytes], 'rota.jpg', { type: 'image/jpeg' }))).rejects.toMatchObject({ code: api.BAD_IMAGE });
      await expect(api.addPdf(new File([bytes], 'rota.jpg', { type: 'image/jpeg' }))).rejects.toMatchObject({ code: api.BAD_IMAGE });
    }
    expect((await files.listFiles?.())?.length).toBe(before);
  });
});

describe('heic', () => {
  const heic = () => new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], 'iphone.heic', { type: 'image/heic' });

  test('una .heic sin decodificador falla con heic_unsupported y no se guarda nada', async () => {
    heicLib.loads = false;
    const files = await import('./files/index.js');
    const before = (await files.listFiles()).length;
    await expect(api.openPdf(heic())).rejects.toMatchObject({ code: api.HEIC_UNSUPPORTED });
    await expect(api.addPdf(heic())).rejects.toMatchObject({ code: api.HEIC_UNSUPPORTED });
    expect((await files.listFiles()).length).toBe(before);
    heicLib.loads = true;
  });

  test('una .heic dañada falla con bad_image y no se guarda nada', async () => {
    heicLib.loads = true;
    const files = await import('./files/index.js');
    const before = (await files.listFiles()).length;
    await expect(api.openPdf(heic())).rejects.toMatchObject({ code: api.BAD_IMAGE });
    await expect(api.addPdf(heic())).rejects.toMatchObject({ code: api.BAD_IMAGE });
    expect((await files.listFiles()).length).toBe(before);
  });
});

describe('findPageReading', () => {
  const scan = async () => {
    const r = await api.openPdf(new File([fixture('./pdf/__fixtures__/escaneado.pdf')], 'escaneado.pdf', { type: 'application/pdf' }));
    return r;
  };

  test('un PDF con texto no llama al OCR', async () => {
    const r = await api.openPdf(asFile(await makePdf({ pages: 1 }), 'texto.pdf'));
    expect(r.scanned).toBe(false);
    const reading = await api.findPageReading(r.pages[0]);
    expect(reading).toMatchObject({ ocr: false, failed: false, blurry: false });
    expect(reading.items.length).toBeGreaterThan(0);
    expect(ocr.findImageText).not.toHaveBeenCalled();
  });

  test('el escaneado se lee una vez por página', async () => {
    ocr.findImageText.mockResolvedValue({ items: [{ str: 'Hola', x: 1, y: 2, w: 3, h: 4, size: 5 }], blurry: false });
    const r = await scan();
    expect(r.scanned).toBe(true);
    const [a, b, c] = await Promise.all([api.findPageText(r.pages[0]), api.findPageText(r.pages[0]), api.findPageText(r.pages[0])]);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(a[0].str).toBe('Hola');
    await api.findPageText(r.pages[0]);
    expect(ocr.findImageText).toHaveBeenCalledTimes(1);
  });

  test('una lectura borrosa no da texto', async () => {
    ocr.findImageText.mockResolvedValue({ items: [], blurry: true, sharpness: 3 });
    const r = await scan();
    const reading = await api.findPageReading(r.pages[0]);
    expect(reading).toMatchObject({ items: [], ocr: true, blurry: true, failed: false });
    expect(await api.findPageText(r.pages[0])).toEqual([]);
  });

  test('un fallo del OCR resuelve failed y se reintenta', async () => {
    const boom = new Error('sin red');
    ocr.findImageText.mockRejectedValueOnce(boom).mockResolvedValueOnce({ items: [{ str: 'ok', x: 0, y: 0, w: 1, h: 1, size: 1 }], blurry: false });
    const r = await scan();
    const first = await api.findPageReading(r.pages[0]);
    expect(first).toMatchObject({ items: [], ocr: true, failed: true, error: boom });
    const second = await api.findPageReading(r.pages[0]);
    expect(second).toMatchObject({ failed: false });
    expect(second.items[0].str).toBe('ok');
    expect(ocr.findImageText).toHaveBeenCalledTimes(2);
  });

  test('una página sin texto ni imágenes no corre el OCR', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    const r = await api.openPdf(asFile(new Uint8Array(await doc.save()), 'blanco.pdf'));
    expect(r.scanned).toBe(false);
    expect(await api.findPageReading(r.pages[0])).toMatchObject({ items: [], ocr: false });
    expect(ocr.findImageText).not.toHaveBeenCalled();
  });
});
