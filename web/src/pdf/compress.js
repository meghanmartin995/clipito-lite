/* Makes a PDF smaller in the browser: its large raster images are drawn again as JPEG at a lower resolution and quality,
   the objects nothing reaches are dropped and the rest is written in object streams. Infrastructure. */
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFNumber, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from '@cantoo/pdf-lib';

/* The longest side of a redrawn image (about 140 dpi on a full A4 page) and its JPEG quality. */
export const MAX_SIDE = 1600;
export const QUALITY = 0.6;
/* Images smaller than this in the file are left as they are: redrawing them gains nothing. */
const MIN_BYTES = 16 * 1024;
/* A redrawn image replaces the original only when it is at least this much smaller. */
const KEEP_BELOW = 0.9;
/* The size the encoder aims for, against the original, before it stops lowering the quality. */
const AIM_BELOW = 0.6;

const name = (dict, key) => {
  const value = dict.lookup(PDFName.of(key));
  return value instanceof PDFName ? value.decodeText() : undefined;
};
/* Filters pdf-lib decodes; a JPEG may come wrapped in them. */
const PLAIN_FILTERS = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']);
/* The stream's filters as names ([] when it has none), or null when they cannot be read. */
function filtersOf(dict) {
  const value = dict.lookup(PDFName.of('Filter'));
  if (value === undefined) return [];
  if (value instanceof PDFName) return [value.decodeText()];
  if (!(value instanceof PDFArray)) return null;
  const names = value.asArray().map(v => dict.context.lookup(v));
  return names.every(v => v instanceof PDFName) ? names.map(v => v.decodeText()) : null;
}
const number = (dict, key) => dict.lookup(PDFName.of(key))?.asNumber?.();

/* 3 for RGB, 1 for grey, 0 for anything else (CMYK, indexed, Lab, separations). */
function componentsOf(dict) {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  if (cs instanceof PDFName) return { DeviceRGB: 3, DeviceGray: 1 }[cs.decodeText()] ?? 0;
  if (cs instanceof PDFArray && cs.size() === 2 && dict.context.lookup(cs.get(0))?.decodeText?.() === 'ICCBased') {
    const n = dict.context.lookup(cs.get(1))?.dict?.lookup(PDFName.of('N'))?.asNumber?.();
    return n === 3 || n === 1 ? n : 0;
  }
  return 0;
}

/* The EXIF orientation of a JPEG (1 when it has none): PDF readers ignore it, a browser decoding the JPEG does not. */
export function jpegOrientation(bytes) {
  let i = 2;
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker === 0xda) break;
    if (marker === 0xe1 && String.fromCharCode(...bytes.subarray(i + 4, i + 8)) === 'Exif') {
      const t = i + 10;
      const le = bytes[t] === 0x49;
      const u16 = o => (le ? bytes[o] | (bytes[o + 1] << 8) : (bytes[o] << 8) | bytes[o + 1]);
      const u32 = o => (le ? (u16(o) | (u16(o + 2) << 16)) >>> 0 : ((u16(o) << 16) | u16(o + 2)) >>> 0);
      const ifd = t + u32(t + 4);
      for (let k = 0, n = u16(ifd); k < n; k++) {
        const entry = ifd + 2 + k * 12;
        if (u16(entry) === 0x0112) return u16(entry + 8);
      }
      return 1;
    }
    i += 2 + length;
  }
  return 1;
}

/* What can be redrawn of an image stream: { kind: 'jpeg', bytes } or { kind: 'raw', pixels, width, height, components }, or null. */
function readImage(stream) {
  const { dict } = stream;
  if (name(dict, 'Subtype') !== 'Image' || dict.lookup(PDFName.of('ImageMask'))?.asBoolean?.()) return null;
  if (number(dict, 'BitsPerComponent') !== 8 || dict.has(PDFName.of('Decode')) || dict.lookup(PDFName.of('Mask')) instanceof PDFArray) return null;
  if (stream.contents.length < MIN_BYTES) return null;
  const width = number(dict, 'Width');
  const height = number(dict, 'Height');
  const components = componentsOf(dict);
  if (!width || !height || !components) return null;
  const filters = filtersOf(dict);
  if (!filters || dict.has(PDFName.of('DecodeParms'))) return null;
  const last = filters.at(-1);
  const before = last === 'DCTDecode' ? filters.slice(0, -1) : filters;
  if (!before.every(f => PLAIN_FILTERS.has(f))) return null;
  if (last === 'DCTDecode') {
    const bytes = before.length ? decodePDFRawStream(PDFRawStream.of(dict.context.obj({ Filter: before }), stream.contents)).decode() : stream.contents;
    if (jpegOrientation(bytes) !== 1) return null;
    return { kind: 'jpeg', bytes, width, height, components };
  }
  const pixels = decodePDFRawStream(stream).decode();
  if (pixels.length < width * height * components) return null;
  return { kind: 'raw', pixels, width, height, components };
}

const canvasOf = (width, height) => {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};
const jpegOf = (canvas, quality) => (canvas.convertToBlob
  ? canvas.convertToBlob({ type: 'image/jpeg', quality })
  : new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/jpeg', quality)));

/* The browser's encoder: decodes the image, draws it at most maxSide wide or tall and writes it as JPEG,
   at a lower quality when the first one is not under limit bytes. Returns { bytes, width, height, filter: 'DCTDecode' }. */
export async function encodeInBrowser(image, { maxSide = MAX_SIDE, quality = QUALITY, limit = Infinity } = {}) {
  let source;
  if (image.kind === 'jpeg') source = await createImageBitmap(new Blob([image.bytes], { type: 'image/jpeg' }));
  else {
    const { pixels, width, height, components } = image;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let p = 0, s = 0, d = 0; p < width * height; p++, s += components, d += 4) {
      rgba[d] = pixels[s];
      rgba[d + 1] = pixels[s + (components === 3 ? 1 : 0)];
      rgba[d + 2] = pixels[s + (components === 3 ? 2 : 0)];
      rgba[d + 3] = 255;
    }
    source = await createImageBitmap(new ImageData(rgba, width, height));
  }
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  source.close?.();
  // the same quality gives larger files in Safari than in Chrome: lower it in steps, down to half, until the image is under limit
  let blob;
  for (const q of [quality, quality * 0.75, quality * 0.5]) {
    blob = await jpegOf(canvas, q);
    if (!(blob.size >= limit)) break;
  }
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height, filter: 'DCTDecode' };
}

/* Deletes every object that the catalog and the document information do not reach. */
export function dropUnreferenced(doc) {
  const { context } = doc;
  const reached = new Set();
  const stack = [context.trailerInfo.Root, context.trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const obj = stack.pop();
    if (obj instanceof PDFRef) {
      if (reached.has(obj)) continue;
      reached.add(obj);
      const target = context.lookup(obj);
      if (target !== undefined) stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) stack.push(value);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
  let dropped = 0;
  for (const [ref] of [...context.enumerateIndirectObjects()]) {
    if (!reached.has(ref)) { context.delete(ref); dropped++; }
  }
  return dropped;
}

/* bytes: an unencrypted PDF. Returns { bytes, report }: the PDF written again, smaller when it could be (the caller compares),
   and report { images, redrawn, dropped }.
   options.encode replaces the browser's encoder (tests); it gets what readImage returns and gives { bytes, width, height, filter }, or null. */
export async function compressPdf(bytes, { encode = encodeInBrowser, maxSide = MAX_SIDE, quality = QUALITY } = {}) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  const report = { images: 0, redrawn: 0, dropped: 0 };
  const objects = [...context.enumerateIndirectObjects()];
  // a soft mask is an image too, but stays grey and exact
  const masks = new Set(objects.map(([, obj]) => obj?.dict?.get?.(PDFName.of('SMask'))).filter(m => m instanceof PDFRef));
  for (const [ref, obj] of objects) {
    if (!(obj instanceof PDFRawStream) || masks.has(ref)) continue;
    let image;
    try { image = readImage(obj); } catch { image = null; }
    if (!image) continue;
    report.images++;
    let out;
    try { out = await encode(image, { maxSide, quality, limit: obj.contents.length * AIM_BELOW }); } catch { out = null; }
    if (!out || out.bytes.length >= obj.contents.length * KEEP_BELOW) continue;
    const dict = obj.dict.clone(context);
    for (const key of ['Filter', 'DecodeParms', 'Length', 'ColorSpace']) dict.delete(PDFName.of(key));
    dict.set(PDFName.of('Width'), PDFNumber.of(out.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(out.height));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    dict.set(PDFName.of('ColorSpace'), PDFName.of(out.colorSpace ?? 'DeviceRGB'));
    dict.set(PDFName.of('Filter'), PDFName.of(out.filter ?? 'DCTDecode'));
    context.assign(ref, PDFRawStream.of(dict, out.bytes));
    report.redrawn++;
  }
  report.dropped = dropUnreferenced(doc);
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), report };
}
