import { describe, expect, test, vi } from 'vitest';
import { zlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from '@cantoo/pdf-lib';
import '../test-support/test-env.js';
import { compressPdf, dropUnreferenced, jpegOrientation } from './compress.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

/* A photo-like RGB picture: smooth colour with grain, which compresses badly as it is. */
function photo(width, height) {
  const pixels = new Uint8Array(width * height * 3);
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 16) % 24; };
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 3) {
      pixels[i] = (x * 255) / width + noise();
      pixels[i + 1] = (y * 255) / height + noise();
      pixels[i + 2] = 128 + noise();
    }
  }
  return pixels;
}

/* A two-page PDF: a full-page photo stored as Flate RGB, and a text page. */
async function photoPdf({ width = 2400, height = 1800 } = {}) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const image = context.register(context.flateStream(photo(width, height), {
    Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
  }));
  const page = doc.addPage([595, 842]);
  const name = page.node.newXObject('Photo', image);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 446, 0, 396), drawObject(name), popGraphicsState());
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('Página de texto', { x: 50, y: 780, size: 14, font });
  // an object nothing points to
  context.register(context.flateStream(new Uint8Array(40000).fill(3), {}));
  return new Uint8Array(await doc.save());
}

/* The test encoder: what the browser does, without a canvas. Halves the picture until it fits and writes it back as Flate RGB. */
const shrink = async (image, { maxSide }) => {
  const { pixels, width, height } = image;
  const step = Math.ceil(Math.max(width, height) / maxSide);
  const w = Math.floor(width / step);
  const h = Math.floor(height / step);
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = pixels[(y * step * width + x * step) * 3 + c];
  return { bytes: zlibSync(out), width: w, height: h, filter: 'FlateDecode' };
};

const images = doc => doc.context.enumerateIndirectObjects()
  .map(([, obj]) => obj)
  .filter(obj => obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));

describe('compressPdf', () => {
  test('a photo-heavy PDF comes out smaller and still opens with its pages', async () => {
    const before = await photoPdf();
    const { bytes, report } = await compressPdf(before, { encode: shrink, maxSide: 800 });
    expect(report).toMatchObject({ images: 1, redrawn: 1 });
    expect(report.dropped).toBeGreaterThan(0);
    expect(bytes.length).toBeLessThan(before.length * 0.5);

    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    const [image] = images(doc);
    expect(image.dict.get(PDFName.of('Width')).asNumber()).toBe(800);
    expect(image.dict.get(PDFName.of('Height')).asNumber()).toBe(600);

    // pdf.js reads it and draws both pages
    const { loadPdf, readText } = await import('./reader.js');
    const { pdf, pageCount } = await loadPdf(bytes, {});
    expect(pageCount).toBe(2);
    expect((await (await pdf.getPage(1)).getOperatorList()).fnArray.length).toBeGreaterThan(0);
    expect((await readText(pdf, 1)).map(i => i.str).join('')).toContain('Página de texto');
  }, 60000);

  test('keeps an image when the redrawn one is not smaller', async () => {
    const before = await photoPdf({ width: 400, height: 300 });
    const same = async image => ({ bytes: new Uint8Array(10 * 1024 * 1024), width: image.width, height: image.height });
    const { report, bytes } = await compressPdf(before, { encode: same });
    expect(report.redrawn).toBe(0);
    const [image] = images(await PDFDocument.load(bytes));
    expect(image.dict.get(PDFName.of('Width')).asNumber()).toBe(400);
  });

  test('a scan stored as a JPEG inside ASCII85 is given to the encoder as a JPEG', async () => {
    const { readFileSync } = await import('node:fs');
    const scan = new Uint8Array(readFileSync('../docs/samples/corpus/escaneado.pdf'));
    const encode = vi.fn(async image => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: image.width / 2, height: image.height / 2 }));
    const { bytes, report } = await compressPdf(scan, { encode });
    expect(encode).toHaveBeenCalledTimes(1);
    const [image] = encode.mock.calls[0];
    expect(image).toMatchObject({ kind: 'jpeg', components: 1 });
    expect([...image.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect(report.redrawn).toBe(1);
    const [out] = images(await PDFDocument.load(bytes));
    expect(out.dict.get(PDFName.of('Filter'))).toBe(PDFName.of('DCTDecode'));
    expect(out.dict.get(PDFName.of('ColorSpace'))).toBe(PDFName.of('DeviceRGB'));
  });

  test('a text-only PDF has nothing to redraw', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Hola', { x: 50, y: 700 });
    const { report } = await compressPdf(await doc.save(), { encode: shrink });
    expect(report).toMatchObject({ images: 0, redrawn: 0 });
  });

  test('dropUnreferenced keeps what the catalog reaches', async () => {
    const doc = await PDFDocument.load(await photoPdf({ width: 200, height: 150 }));
    expect(dropUnreferenced(doc)).toBeGreaterThan(0);
    expect(dropUnreferenced(doc)).toBe(0);
    expect(doc.getPageCount()).toBe(2);
  });

  test('reads the EXIF orientation of a JPEG', () => {
    const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, app1.length + 2, ...app1, 0xff, 0xda, 0, 2]);
    expect(jpegOrientation(jpeg)).toBe(6);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toBe(1);
  });
});
