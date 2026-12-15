/* Photo decoding and photo to PDF conversion. Infrastructure: pdf-lib, createImageBitmap, canvas. */
import { PDFDocument } from '@cantoo/pdf-lib';
import { fitPage, jpegOrientation } from './service.js';

export const HEIC_UNSUPPORTED = 'heic_unsupported';
const BIG_PHOTO_PIXELS = 1_500_000;

const isHeic = file => /\.(heic|heif)$/i.test(file.name || '') || /^image\/hei[cf]/i.test(file.type || '');
const startsWith = (bytes, sig) => sig.every((b, i) => bytes[i] === b);
const isJpeg = bytes => startsWith(bytes, [0xff, 0xd8, 0xff]);
const isPng = bytes => startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);

function newCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/* <img> decoding of a .heic that createImageBitmap rejects (Safari reads it). The blob URL is revoked when done. */
async function decodeWithImg(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const unsupported = cause => Object.assign(new Error('this browser cannot decode .heic', { cause }), { code: HEIC_UNSUPPORTED });

/* The browser decodes the photo and applies its EXIF orientation. A .heic the browser cannot read goes through heic-to;
   without WebAssembly or when the library does not load it throws HEIC_UNSUPPORTED, and when the library cannot decode it, its own error. */
export async function decodePhoto(file) {
  try {
    return await createImageBitmap(file);
  } catch (e) {
    if (!isHeic(file)) throw e;
    try {
      return await decodeWithImg(file);
    } catch { /* not decoded by <img> either: try the library */ }
    if (typeof WebAssembly === 'undefined') throw unsupported(e);
    // heic-to (libheif in WebAssembly, build without eval, worker embedded) is imported only here, the first time a .heic needs it
    let heicTo;
    try {
      heicTo = (await import('heic-to/csp')).heicTo;
    } catch (loadError) {
      throw unsupported(loadError);
    }
    return heicTo({ blob: file, type: 'bitmap' });
  }
}

const toBlob = (canvas, type, quality) =>
  new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('canvas export failed'))), type, quality));

async function viaCanvas(file) {
  const bitmap = await decodePhoto(file);
  try {
    const canvas = newCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    const big = bitmap.width * bitmap.height > BIG_PHOTO_PIXELS;
    if (big) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(bitmap, 0, 0);
    const blob = big ? await toBlob(canvas, 'image/jpeg', 0.92) : await toBlob(canvas, 'image/png');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), jpeg: big };
  } finally {
    bitmap.close?.();
  }
}

/* Source bytes of the image to embed: the file as is for a straight JPEG or PNG, a canvas copy for the rest. */
async function embeddable(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isPng(bytes)) return { bytes, jpeg: false };
  if (isJpeg(bytes) && jpegOrientation(bytes) === 1) return { bytes, jpeg: true };
  return viaCanvas(file);
}

/* One-page PDF with the photo filling a page that fits an A4. */
export async function photoPdf(file) {
  let { bytes, jpeg } = await embeddable(file);
  const doc = await PDFDocument.create();
  let image;
  try {
    image = jpeg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  } catch {
    ({ bytes, jpeg } = await viaCanvas(file));
    image = jpeg ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  }
  const { w, h } = fitPage(image.width, image.height);
  const page = doc.addPage([w, h]);
  page.drawImage(image, { x: 0, y: 0, width: w, height: h });
  return doc.save();
}

/* Canvas copy no longer than `side` pixels on its long side; the same canvas when it already fits. */
export function scaledCopy(canvas, side) {
  const k = side / Math.max(canvas.width, canvas.height);
  if (k >= 1) return canvas;
  const copy = newCanvas(Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)));
  const ctx = copy.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
  return copy;
}

/* Reduced gray copy: { data, width, height } with one 0..255 value per pixel. */
export function grayCopy(canvas, side) {
  const small = scaledCopy(canvas, side);
  const { width, height } = small;
  const { data: rgba } = small.getContext('2d').getImageData(0, 0, width, height);
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    data[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
  }
  return { data, width, height };
}
