/* Reads and draws PDFs with pdf.js. Infrastructure. */
import './compat.js';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from './pdf.worker.js?worker&url';
import { damaged, notPdf, passwordCancelled } from './errors.js';
import { inspectPdf, repairBytes, rewriteWithPdfjs } from './repair.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/* pdf.js operator codes, to read what a page draws. */
export const { OPS } = pdfjs;

const NEEDED = pdfjs.PasswordResponses?.NEED_PASSWORD ?? 1;

/* Safari on iPhone draws nothing on a canvas over this many pixels. */
export const MAX_CANVAS_PIXELS = 16_777_216;

/* pdf.js cmaps (text of CJK and other CID fonts) and standard fonts (PDFs that do not embed them), served from /pdfjs/
   of the app's own origin: scripts/copy-ocr-assets.mjs copies them from node_modules to public/. */
export function pdfjsAssets(origin = globalThis.location?.origin) {
  const base = new URL('/pdfjs/', origin).href;
  return { cMapUrl: `${base}cmaps/`, standardFontDataUrl: `${base}standard_fonts/` };
}

/* Opens bytes with pdf.js. askPassword(reason) resolves with the password or null; reason is "needed" or "incorrect". */
async function openWithPdfjs(bytes, { askPassword, password } = {}) {
  let used = password;
  let cancelled = false;
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    ...pdfjsAssets(),
    cMapPacked: true,
    fontExtraProperties: true, // the font's name, to tell bold titles (blanks.js)
  });
  // a destroyed task does not always settle its promise: a cancelled password ends the wait itself, or the opening would hang
  let stop;
  const stopped = new Promise((resolve, reject) => { stop = reject; });
  stopped.catch(() => {});
  task.onPassword = (update, reason) => {
    if (!askPassword) return task.destroy();
    askPassword(reason === NEEDED ? 'needed' : 'incorrect').then(p => {
      if (p == null) { cancelled = true; task.destroy(); stop(new Error('Password cancelled')); } else { used = p; update(p); }
    });
  };
  try {
    return { pdf: await Promise.race([task.promise, stopped]), password: used };
  } catch (e) {
    if (cancelled) throw passwordCancelled(e);
    if (e?.name === 'PasswordException') throw damaged(e);
    return { error: e };
  }
}

/* Size of each page in points, its own giro, and the corner its visible box starts at (x, y): text and fields are read from there. */
async function sizesOf(pdf) {
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
  return pages.map(page => {
    const [x0, y0, x1, y1] = page.view;
    return { w: x1 - x0, h: y1 - y0, rot: page.rotate || 0, x: x0, y: y0 };
  });
}

/* Opens a PDF for showing and writing. A file pdf.js cannot open is repaired with pdf-lib; a file pdf.js opens and pdf-lib cannot
   write is written again by pdf.js. Returns { pdf, pageCount, sizes, signed, password, bytes, repaired, xfa }: bytes are the ones
   to keep (the repaired ones when repaired), xfa is 'dynamic', 'static' or null. */
export async function loadPdf(bytes, { askPassword, password } = {}) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw notPdf();
  let repaired = false;
  let opened = await openWithPdfjs(bytes, { askPassword, password });
  if (opened.error) {
    const fixed = await repairBytes(bytes);
    const again = fixed && await openWithPdfjs(fixed);
    if (!again?.pdf) throw damaged(opened.error);
    [bytes, opened, repaired] = [fixed, again, true];
  }
  let { pdf, password: used } = opened;
  let info = await inspectPdf(bytes, used, pdf.numPages);
  if (!info.writable) {
    const rewritten = await rewriteWithPdfjs(pdf);
    // pdf.js keeps the encryption of the file it writes from, so the same password opens it
    const again = rewritten && await openWithPdfjs(rewritten, { password: used });
    if (again?.pdf && (await inspectPdf(rewritten, used, again.pdf.numPages)).writable) {
      pdf.loadingTask?.destroy().catch(() => {});
      [bytes, pdf, repaired] = [rewritten, again.pdf, true];
      info = { ...info, writable: true };
    } else again?.pdf?.loadingTask?.destroy().catch(() => {});
  }
  // pdf.js opens a file with only an owner password without asking; pdf-lib decrypts it only with a defined password, so it is ''.
  return { pdf, pageCount: pdf.numPages, sizes: await sizesOf(pdf), signed: info.signed, password: used ?? '', bytes, repaired, xfa: info.xfa };
}

/* Draws page n (0-based) at the given CSS width plus an extra rotation. Returns a canvas.
   dpr multiplies the width (the screen's by default); the canvas never has more than MAX_CANVAS_PIXELS. */
export async function drawPage(pdf, n, width, rot = 0, { dpr = globalThis.devicePixelRatio || 1 } = {}) {
  const page = await pdf.getPage(n + 1);
  const rotation = ((page.rotate || 0) + rot) % 360;
  const natural = page.getViewport({ scale: 1, rotation });
  const pixelsAt = s => Math.ceil(natural.width * s) * Math.ceil(natural.height * s);
  let scale = (width / natural.width) * dpr;
  if (pixelsAt(scale) > MAX_CANVAS_PIXELS) {
    scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixelsAt(scale));
    while (pixelsAt(scale) > MAX_CANVAS_PIXELS) scale *= 0.999;
  }
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/* Page n (0-based) as it is seen, with every annotation and form field it shows, at dpi pixels per inch: the picture a redacted page
   is downloaded as. Kept under MAX_CANVAS_PIXELS. */
export async function drawFlat(pdf, n, dpi) {
  const page = await pdf.getPage(n + 1);
  const natural = page.getViewport({ scale: 1 });
  let scale = dpi / 72;
  const pixels = s => Math.ceil(natural.width * s) * Math.ceil(natural.height * s);
  if (pixels(scale) > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / pixels(scale)) * 0.999;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
  return canvas;
}

const FAMILIES = ['serif', 'sans-serif', 'monospace'];

/* Text items of page n (0-based) in PDF points from the corner of the visible box, in the order pdf.js gives them. y is the baseline.
   font is the kind of the item's font as pdf.js reads it (serif, sans-serif or monospace), when it says one. */
export async function readText(pdf, n) {
  const page = await pdf.getPage(n + 1);
  const [ox, oy] = page.view;
  const { items, styles = {} } = await page.getTextContent();
  return items
    .filter(item => typeof item.str === 'string')
    .map(item => {
      const font = styles[item.fontName]?.fontFamily;
      return {
        str: item.str,
        x: item.transform[4] - ox,
        y: item.transform[5] - oy,
        w: item.width,
        h: item.height,
        size: Math.hypot(item.transform[2], item.transform[3]) || item.height,
        ...(FAMILIES.includes(font) ? { font } : {}),
      };
    });
}

const IMAGE_OPS = ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageXObjectRepeat', 'paintImageMaskXObjectRepeat', 'paintImageMaskXObjectGroup', 'paintJpegXObject']
  .map(name => pdfjs.OPS?.[name]).filter(op => op !== undefined);

/* True when page n (0-based) paints at least one image. */
export async function hasImages(pdf, n) {
  const page = await pdf.getPage(n + 1);
  const { fnArray } = await page.getOperatorList();
  return fnArray.some(op => IMAGE_OPS.includes(op));
}

const kindOf = a => {
  if (a.fieldType === 'Tx') return 'text';
  if (a.fieldType === 'Ch') return 'choice';
  if (a.fieldType === 'Sig') return 'sign';
  if (a.fieldType === 'Btn') return a.checkBox || a.radioButton ? 'check' : 'other';
  return 'other';
};

/* Form fields with a widget, one entry per widget, in points from the corner of the visible box. n is the 0-based page. */
export async function readFields(pdf) {
  const out = [];
  for (let n = 0; n < pdf.numPages; n++) {
    const page = await pdf.getPage(n + 1);
    const [ox, oy] = page.view;
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Widget' || !a.fieldName || !a.rect) continue;
      const [x0, y0, x1, y1] = [a.rect[0] - ox, a.rect[1] - oy, a.rect[2] - ox, a.rect[3] - oy];
      const value = Array.isArray(a.fieldValue) ? a.fieldValue.join(', ') : String(a.fieldValue ?? '');
      out.push({
        name: a.fieldName, n, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0),
        kind: kindOf(a), value, readOnly: !!a.readOnly,
      });
    }
  }
  return out;
}
