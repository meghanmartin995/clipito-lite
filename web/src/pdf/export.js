/* What the Descargar window does to a PDF, in the browser: page numbers, a watermark, an invisible OCR text layer on scanned pages,
   compression by level, a password or the locked copy, one PDF per part (a .zip), the pages as JPG, PNG or PowerPoint slides, and the
   text as Text, Markdown, HTML, Word, Excel or EPUB. Infrastructure: pdf-lib, pdf.js (reader.js), the OCR (ocr/) and fflate. */
import {
  PDFDocument, StandardFonts, rgb, degrees, beginText, endText, setFontAndSize, setTextRenderingMode, TextRenderingMode,
  setTextMatrix, setCharacterSqueeze, showText, pushGraphicsState, popGraphicsState,
} from '@cantoo/pdf-lib';
import { zipSync } from 'fflate';
import { compressPdf } from './compress.js';
import { lockPdf, randomPassword } from './lock.js';
import { loadPdf, drawPage, readText, hasImages } from './reader.js';
import { textFile, linesOf, TEXT_FORMATS } from './text-formats.js';
import { toPptx } from './slides.js';
import { findImageText } from '../ocr/index.js';

/* The compression levels of the window: the longest side of a redrawn image and its JPEG quality. */
export const LEVELS = {
  low: { maxSide: 2400, quality: 0.8 },
  medium: { maxSide: 1600, quality: 0.6 },
  high: { maxSide: 1000, quality: 0.42 },
};
/* Below this gain a compressed copy is not worth it and the PDF stays as it was. */
export const MIN_GAIN = 0.05;
/* Page number styles: 1 · 1 / 3 · Página 1 de 3 · Page 1 of 3. */
export const PAGE_NUMBERS = {
  n: (n) => `${n}`,
  'n-of': (n, total) => `${n} / ${total}`,
  es: (n, total) => `Página ${n} de ${total}`,
  en: (n, total) => `Page ${n} of ${total}`,
};
/* A sede electrónica counts megabytes in thousands. */
const MB = 1000 * 1000;
const EXT = { txt: 'txt', md: 'md', html: 'html', docx: 'docx', xlsx: 'xlsx', epub: 'epub' };

const turn = r => ((r % 360) + 360) % 360;

/* Only what Helvetica (WinAnsi) can write; the rest is dropped. */
function writable(font, text) {
  return [...String(text)].filter(c => { try { font.encodeText(c); return true; } catch { return false; } }).join('');
}

/* A point of the page as shown (from its top left, y down) in the page's own space, for a page turned R degrees. */
function fromDisplay(dx, dy, R, W, H) {
  if (R === 90) return [dy, dx];
  if (R === 180) return [W - dx, dy];
  if (R === 270) return [W - dy, H - dx];
  return [dx, H - dy];
}

/* A point of the page's own space as shown (from its top left, y down). */
function toDisplay(x, y, R, W, H) {
  if (R === 90) return [y, x];
  if (R === 180) return [W - x, y];
  if (R === 270) return [H - y, W - x];
  return [x, H - y];
}

/* Page numbers at the foot of each page and a watermark across it, upright however the page is turned. */
export async function decoratePdf(bytes, { pageNumbers = '', watermark = '' } = {}) {
  const numberOf = PAGE_NUMBERS[pageNumbers];
  const mark = String(watermark || '').trim();
  if (!numberOf && !mark) return bytes;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const text = writable(font, mark);
  pages.forEach((page, i) => {
    const R = turn(page.getRotation().angle);
    const crop = page.getCropBox();
    const W = crop.width;
    const H = crop.height;
    const Dw = R % 180 ? H : W;
    const Dh = R % 180 ? W : H;
    const at = (dx, dy) => { const [x, y] = fromDisplay(dx, dy, R, W, H); return { x: x + crop.x, y: y + crop.y }; };
    if (numberOf) {
      const label = writable(font, numberOf(i + 1, pages.length));
      const size = 9;
      const tw = font.widthOfTextAtSize(label, size);
      page.drawText(label, { ...at(Dw / 2 - tw / 2, Dh - 22), size, font, color: rgb(0.35, 0.35, 0.38), rotate: degrees(R) });
    }
    if (text) {
      const theta = Math.atan2(Dh, Dw); // along the diagonal, rising
      const diag = Math.hypot(Dw, Dh);
      const size = Math.min(110, Math.max(24, (diag * 0.7) / Math.max(1, font.widthOfTextAtSize(text, 1))));
      const tw = font.widthOfTextAtSize(text, size);
      const dir = [Math.cos(theta), -Math.sin(theta)];
      const perp = [Math.sin(theta), Math.cos(theta)];
      const sx = Dw / 2 - (dir[0] * tw) / 2 + perp[0] * size * 0.35;
      const sy = Dh / 2 - (dir[1] * tw) / 2 + perp[1] * size * 0.35;
      page.drawText(text, { ...at(sx, sy), size, font, color: rgb(0.55, 0.55, 0.6), opacity: 0.18, rotate: degrees(R + (theta * 180) / Math.PI) });
    }
  });
  return doc.save({ useObjectStreams: true, updateFieldAppearances: false });
}

/* OCR of page n of a pdf.js document as Rellenar por mí reads it: drawn at up to 300 dpi, text items in the page's own space. */
export async function readScan(pdf, n, { w, h, rot }) {
  const turned = turn(rot) % 180 !== 0;
  const [tw, th] = turned ? [h, w] : [w, h];
  const k = Math.min(300 / 72, 3000 / Math.max(tw, th));
  const canvas = await drawPage(pdf, n, tw * k, 0, { dpr: 1 });
  return (await findImageText(canvas, { w, h, rot: turn(rot) })).items;
}

/* True when page n has no text and paints an image: only OCR can read it. */
async function isScan(pdf, n) {
  const items = await readText(pdf, n);
  return !items.some(t => t.str.trim()) && (await hasImages(pdf, n).catch(() => false));
}

const closeDoc = pdf => pdf?.loadingTask?.destroy().catch(() => {});

/* Writes the text OCR reads on each scanned page as invisible text over it, so the PDF can be searched and copied.
   ocr(pdf, n, size) gives the page's text items. Returns { bytes, pages }: pages is how many pages got text. */
export async function addTextLayer(bytes, { ocr = readScan } = {}) {
  const { pdf, sizes } = await loadPdf(bytes);
  const found = [];
  try {
    for (let n = 0; n < pdf.numPages; n++) {
      if (!(await isScan(pdf, n).catch(() => false))) continue;
      const items = await ocr(pdf, n, sizes[n]).catch(() => []);
      if (items?.length) found.push([n, items]);
    }
  } finally {
    closeDoc(pdf);
  }
  if (!found.length) return { bytes, pages: 0 };
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const [n, items] of found) {
    const page = doc.getPage(n);
    const R = turn(page.getRotation().angle);
    const crop = page.getCropBox();
    const key = page.node.newFontDictionary('OcrText', font.ref);
    const cos = Math.cos((R * Math.PI) / 180);
    const sin = Math.sin((R * Math.PI) / 180);
    const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
    for (const item of items) {
      const text = writable(font, item.str).trim();
      if (!text) continue;
      const size = Math.max(1, item.size || item.h || 10);
      const natural = font.widthOfTextAtSize(text, size);
      ops.push(
        setFontAndSize(key, size),
        setCharacterSqueeze(natural > 0 && item.w > 0 ? (item.w / natural) * 100 : 100),
        setTextMatrix(cos, sin, -sin, cos, item.x + crop.x, item.y + crop.y),
        showText(font.encodeText(text)),
      );
    }
    ops.push(endText(), popGraphicsState());
    page.pushOperators(...ops);
  }
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), pages: found.length };
}

const compressed = new WeakMap();

/* The PDF compressed at a level ('low', 'medium', 'high'), once per bytes and level: { bytes, smaller }.
   When it gains less than MIN_GAIN, bytes are the original ones and smaller is false. */
export function compressAt(bytes, level, { encode } = {}) {
  if (!LEVELS[level]) return Promise.resolve({ bytes, smaller: false });
  if (!compressed.has(bytes)) compressed.set(bytes, new Map());
  const cache = compressed.get(bytes);
  if (!cache.has(level)) {
    const job = compressPdf(bytes, { ...LEVELS[level], ...(encode ? { encode } : {}) }).then(({ bytes: out }) => (
      out.length > bytes.length * (1 - MIN_GAIN) ? { bytes, smaller: false } : { bytes: out, smaller: true }
    ));
    job.catch(() => cache.delete(level));
    cache.set(level, job);
  }
  return cache.get(level);
}

/* Encrypts with the person's password (AES with every permission), or locks it (read-only) with that password to open it. */
export async function protectPdf(bytes, { password = '', locked = false } = {}) {
  if (locked) return lockPdf(bytes, { userPassword: password });
  if (!password) return bytes;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  doc.encrypt({ userPassword: password, ownerPassword: randomPassword(), permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true } });
  return doc.save({ updateFieldAppearances: false });
}

/* One PDF per group of 0-based page indexes: [{ label, bytes }]. */
export async function splitPdf(bytes, groups) {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  const out = [];
  for (const g of groups) {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const copied = await doc.copyPages(source, g.pages);
    copied.forEach(p => doc.addPage(p));
    out.push({ label: g.label, bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }) });
  }
  return out;
}

/* Lines of every page as shown, top to bottom: the PDF's text, or what OCR reads on a scanned page. */
export async function readPagesText(bytes, { ocr = readScan } = {}) {
  const { pdf, sizes } = await loadPdf(bytes);
  try {
    const pages = [];
    for (let n = 0; n < pdf.numPages; n++) {
      const { w, h, rot } = sizes[n];
      let items = await readText(pdf, n);
      if (!items.some(t => t.str.trim()) && (await hasImages(pdf, n).catch(() => false))) items = (await ocr(pdf, n, sizes[n]).catch(() => [])) ?? [];
      const R = turn(rot);
      pages.push(linesOf(items.map(t => { const [x, y] = toDisplay(t.x, t.y, R, w, h); return { ...t, x, y }; })));
    }
    return pages;
  } finally {
    closeDoc(pdf);
  }
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('image failed'))), type, quality));

/* Each page as a JPG or PNG at dpi dots per inch (the canvas limit of the browser caps it). */
export async function pdfImages(bytes, { format = 'png', dpi = 150 } = {}) {
  const { pdf, sizes } = await loadPdf(bytes);
  try {
    const out = [];
    for (let n = 0; n < pdf.numPages; n++) {
      const { w, h, rot } = sizes[n];
      const width = ((turn(rot) % 180 ? h : w) * dpi) / 72;
      const canvas = await drawPage(pdf, n, width, 0, { dpr: 1 });
      out.push(await toBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
      canvas.width = 0;
      canvas.height = 0;
    }
    return out;
  } finally {
    closeDoc(pdf);
  }
}

/* A name a sede electrónica takes: no accents, no spaces, no brackets. */
export function plainName(name) {
  const plain = String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ñ/gi, 'n')
    .replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/-+\./g, '.').replace(/^[-.]+|[-.]+$/g, '').toLowerCase();
  return plain || 'documento';
}

/* Draws the same close-up of the first page (its upper part, where there is most to see) of a PDF on a canvas. */
export async function drawCloseUp(bytes, canvas) {
  const { pdf, sizes } = await loadPdf(bytes);
  try {
    const { w, h, rot } = sizes[0];
    const full = await drawPage(pdf, 0, (turn(rot) % 180 ? h : w) * 2, 0, { dpr: 1 });
    const cw = Math.min(full.width, 700);
    const ch = Math.round((cw * 120) / 260);
    canvas.width = cw;
    canvas.height = ch;
    canvas.getContext('2d').drawImage(full, Math.round(full.width * 0.08), Math.round(full.height * 0.06), cw, ch, 0, 0, cw, ch);
    full.width = 0;
  } finally {
    closeDoc(pdf);
  }
}

/* The PDF of the options, in this order: numbers and watermark, the OCR layer, compression, then the password or the lock
   (encryption goes last). Returns { bytes, changed, before, smaller, over }: before is the size before compressing,
   over says it stays above the size a sede allows. */
export async function finishPdf(bytes, o, { ocr, encode } = {}) {
  let out = bytes;
  if (o.pageNumbers || String(o.watermark || '').trim()) out = await decoratePdf(out, o);
  if (o.searchable || o.gov) out = (await addTextLayer(out, { ocr })).bytes;
  const before = out.length;
  let smaller = false;
  let over = false;
  if (o.gov) {
    const limit = Number(o.gov) * MB;
    let best = out;
    for (const level of ['low', 'medium', 'high']) {
      if (best.length <= limit) break;
      const r = await compressAt(out, level, { encode });
      if (r.bytes.length < best.length) best = r.bytes;
    }
    smaller = best !== out;
    out = best;
    over = out.length > limit;
  } else if (o.compress) {
    const r = await compressAt(out, o.compress, { encode });
    smaller = r.smaller;
    out = r.bytes;
  }
  // a sede takes no encrypted file
  if (!o.gov && (o.locked || o.password)) out = await protectPdf(out, { password: o.password || '', locked: o.locked });
  return { bytes: out, changed: out !== bytes, before, smaller, over };
}

/* True when a choice changes the PDF, so a digital signature on it stops being valid. */
export const rewritesPdf = o => o.format === 'pdf' && Boolean(o.pageNumbers || String(o.watermark || '').trim() || o.searchable || o.gov || o.compress || o.password || o.locked || (o.split?.length > 1));

const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });
const zipBlob = files => new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });

/* The file of one choice of the window. base: { bytes, name (without .pdf), suffix (of a PDF of some pages), skipped, numbers (the page numbers in the document) }.
   o: { format: 'pdf' | 'jpg' | 'png' | 'txt' | 'md' | 'html' | 'docx' | 'xlsx' | 'pptx' | 'epub', dpi, pageNumbers, watermark, searchable, compress, gov,
   password, locked, split: [{ label, pages }] }. Returns { blob, filename, skipped, before?, after?, smaller?, over?, empty? }. */
export async function exportFile(base, o, { ocr, encode, lang = 'es', render = pdfImages } = {}) {
  const { bytes, skipped = 0 } = base;
  const name = o.gov ? plainName(base.name) : base.name;
  // the PDF and the text name what they hold (« p2», « (extracto)»); images carry the page number each
  const whole = o.gov ? plainName(`${base.name}${base.suffix ?? ''}`) : `${base.name}${base.suffix ?? ''}`;
  if (o.format === 'jpg' || o.format === 'png') {
    const images = await pdfImages(bytes, o);
    const numbers = base.numbers ?? images.map((_, i) => i + 1);
    const nameOf = i => `${name} p${numbers[i] ?? i + 1}.${o.format}`;
    if (images.length === 1) return { blob: images[0], filename: nameOf(0), skipped };
    const files = {};
    for (let i = 0; i < images.length; i++) files[nameOf(i)] = new Uint8Array(await images[i].arrayBuffer());
    return { blob: zipBlob(files), filename: `${name} (imágenes).zip`, skipped };
  }
  if (o.format === 'pptx') {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    const sizes = doc.getPages().map(p => { const { width, height } = p.getSize(); return turn(p.getRotation().angle) % 180 ? { w: height, h: width } : { w: width, h: height }; });
    const pictures = await render(bytes, { format: 'jpg', dpi: 150 });
    const slides = await Promise.all(pictures.map(async (blob, i) => ({ jpeg: new Uint8Array(await blob.arrayBuffer()), ...sizes[i] })));
    return { blob: new Blob([toPptx(slides, { title: base.name })], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }), filename: `${whole}.pptx`, skipped };
  }
  if (TEXT_FORMATS[o.format]) {
    const pages = await readPagesText(bytes, { ocr });
    const file = textFile(o.format, pages, { title: base.name, lang });
    return { blob: new Blob([file.bytes], { type: file.type }), filename: `${whole}.${EXT[o.format]}`, skipped, empty: file.empty };
  }
  if (o.split?.length > 1) {
    const parts = await splitPdf(bytes, o.split);
    const files = {};
    for (const part of parts) files[`${whole}-${part.label}.pdf`] = (await finishPdf(part.bytes, o, { ocr, encode })).bytes;
    return { blob: zipBlob(files), filename: `${whole} (partes).zip`, skipped };
  }
  const r = await finishPdf(bytes, o, { ocr, encode });
  const suffix = o.gov ? '' : o.locked ? ' (bloqueado)' : r.smaller ? ' (reducido)' : '';
  return { blob: pdfBlob(r.bytes), filename: `${whole}${suffix}.pdf`, skipped, before: r.before, after: r.bytes.length, smaller: r.smaller, over: r.over };
}
