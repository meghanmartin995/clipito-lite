/* Pure rules for photos and scanned pages. Application (light service): imports nothing from web/src/. */

export const A4 = { long: 842, short: 595 };
/* Longest side, in pixels, of the copy Tesseract reads and of the copy whose sharpness is measured. */
export const MAX_OCR_SIDE = 3000;
export const SHARPNESS_SIDE = 1000;
/* Starting values; the fixtures in __fixtures__ fall on the right side of each. */
export const MIN_SHARPNESS = 100;
export const MIN_CONFIDENCE = 60;

const PHOTO_EXT = /\.(jpe?g|png|heic|webp)$/i;

/* True for .jpg, .jpeg, .png, .heic and .webp files, or any image/* type. */
export function isPhoto(file) {
  return PHOTO_EXT.test(file?.name || '') || /^image\//i.test(file?.type || '');
}

/* Size in points of a page that fits an A4 (portrait, or landscape for a wide image) keeping the image proportion. */
export function fitPage(px, py) {
  if (!(px > 0) || !(py > 0)) throw new RangeError('image size must be positive');
  const wide = px > py;
  const maxW = wide ? A4.long : A4.short;
  const maxH = wide ? A4.short : A4.long;
  const k = Math.min(maxW / px, maxH / py);
  return { w: px * k, h: py * k };
}

/* EXIF orientation (1..8) of a JPEG; 1 when there is none. */
export function jpegOrientation(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return 1;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    if (marker === 0xda || marker === 0xd9) return 1;
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker === 0xe1 && len >= 8 && matchesExif(bytes, i + 4)) return exifOrientation(bytes, i + 10, i + 2 + len);
    i += 2 + len;
  }
  return 1;
}

function matchesExif(b, at) {
  return b[at] === 0x45 && b[at + 1] === 0x78 && b[at + 2] === 0x69 && b[at + 3] === 0x66 && b[at + 4] === 0 && b[at + 5] === 0;
}

function exifOrientation(b, tiff, end) {
  if (tiff + 8 > end) return 1;
  const little = b[tiff] === 0x49 && b[tiff + 1] === 0x49;
  if (!little && !(b[tiff] === 0x4d && b[tiff + 1] === 0x4d)) return 1;
  const u16 = at => (little ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1]);
  const u32 = at => (little ? (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0 : ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0);
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return 1;
  const count = u16(ifd);
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + k * 12;
    if (entry + 12 > end) return 1;
    if (u16(entry) === 0x0112) {
      const v = u16(entry + 8);
      return v >= 1 && v <= 8 ? v : 1;
    }
  }
  return 1;
}

/* Variance of the 4-neighbour Laplacian over a gray image ({ data, width, height }, values 0..255, one per pixel). */
export function measureSharpness({ data, width, height }) {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = data[i - width] + data[i + width] + data[i - 1] + data[i + 1] - 4 * data[i];
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/* Blurry when the sharpness or, if there is one, the mean confidence is under its threshold. */
export function isBlurry({ sharpness, confidence }) {
  if (sharpness < MIN_SHARPNESS) return true;
  return confidence != null && confidence < MIN_CONFIDENCE;
}

const turn = rot => (((Math.round(rot / 90) * 90) % 360) + 360) % 360;

/*
 Words read on a canvas that shows the page as seen (with its own rotation) become text items in points, in the
 unrotated page space with the origin at the bottom left and y on the baseline.
 words: [{ text, bbox: { x0, y0, x1, y1 }, baselineY?, lineHeight? }] in canvas pixels, origin top left.
 scale: canvas pixels per point. rot: own rotation of the page. w, h: unrotated page size in points.
*/
export function toPageItems(words, { scale, rot = 0, w, h }) {
  const r = turn(rot);
  const vh = r === 90 || r === 270 ? w : h;
  const items = [];
  for (const word of words) {
    const str = (word.text || '').trim();
    if (!str) continue;
    const { x0, y0, x1, y1 } = word.bbox;
    const vx = x0 / scale;
    const vy = vh - (word.baselineY ?? y1) / scale;
    const [x, y] = r === 90 ? [w - vy, vx] : r === 180 ? [w - vx, h - vy] : r === 270 ? [vy, h - vx] : [vx, vy];
    items.push({
      str,
      x,
      y,
      w: (x1 - x0) / scale,
      h: (y1 - y0) / scale,
      size: (word.lineHeight ?? (y1 - y0)) / scale,
    });
  }
  return items;
}
