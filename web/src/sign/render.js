/* Draws with the browser what pdf-lib's standard fonts cannot: the handwritten signature and texts with characters Helvetica lacks.
   Presentation (canvas). Each function returns a PNG and its size in em, so the caller sizes it as the text it replaces. */
const HAND = '"Allura", "Snell Roundhand", "Segoe Script", cursive';
const UI = 'Helvetica, Arial, sans-serif';
const SCALE = 96; // pixels per em
const LINE = 1.15;

function canvasOf(wEm, hEm) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(wEm * SCALE));
  canvas.height = Math.max(1, Math.ceil(hEm * SCALE));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  return { canvas, ctx };
}

const pngOf = canvas => new Promise((resolve, reject) => canvas.toBlob(async b => {
  if (!b) return reject(new Error('PNG failed'));
  resolve(new Uint8Array(await b.arrayBuffer()));
}, 'image/png'));

async function fontReady(font, text) {
  try {
    await document.fonts?.load(font, text);
  } catch { /* the fallback font draws it */ }
}

/* The signature or the initials in the handwritten font. The image is a bit taller than the text so loops and tails are not cut. */
export async function handPng(text, ink) {
  const font = `${SCALE}px ${HAND}`;
  await fontReady(font, text);
  const probe = canvasOf(1, 1).ctx;
  probe.font = font;
  const m = probe.measureText(text);
  const hEm = 1.8;
  const wEm = m.width / SCALE + 0.6;
  const { canvas, ctx } = canvasOf(wEm, hEm);
  ctx.font = font;
  ctx.fillStyle = ink;
  ctx.textBaseline = 'alphabetic';
  // line-height 1: the baseline sits half the difference between ascent and descent below the middle of the line
  const ascent = (m.fontBoundingBoxAscent ?? 0.8 * SCALE) / SCALE;
  const descent = (m.fontBoundingBoxDescent ?? 0.2 * SCALE) / SCALE;
  ctx.fillText(text, 0.3 * SCALE, (hEm / 2 + (ascent - descent) / 2) * SCALE);
  return { png: await pngOf(canvas), w: wEm, h: hEm };
}

/* The width in em handPng gives the signature or the initials, without making the image. */
export async function handWidth(text) {
  const font = `${SCALE}px ${HAND}`;
  await fontReady(font, text);
  const probe = canvasOf(1, 1).ctx;
  probe.font = font;
  return probe.measureText(text).width / SCALE + 0.6;
}

/* A block of text in the standard look: lines, bold, ink and alignment inside a box at least minWidth em wide (em of the text). */
export async function textPng({ lines, bold, color, align, minWidth = 0 }) {
  const font = `${bold ? 'bold ' : ''}${SCALE}px ${UI}`;
  await fontReady(font, lines.join(''));
  const probe = canvasOf(1, 1).ctx;
  probe.font = font;
  const widths = lines.map(l => probe.measureText(l).width / SCALE);
  const wEm = Math.max(minWidth, ...widths);
  const hEm = lines.length * LINE;
  const { canvas, ctx } = canvasOf(wEm, hEm);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  lines.forEach((l, i) => {
    const free = wEm - widths[i];
    const x = align === 'right' ? free : align === 'center' ? free / 2 : 0;
    ctx.fillText(l, x * SCALE, (i * LINE + 0.92) * SCALE);
  });
  return { png: await pngOf(canvas), w: wEm, h: hEm };
}

/* The bytes and the size (width, height in pixels) of a PNG data URL. */
export function readPngDataUrl(src) {
  const bin = atob(String(src).split(',')[1] ?? '');
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  return { bytes, w: isPng ? view.getUint32(16) : 0, h: isPng ? view.getUint32(20) : 0 };
}

/* Parts of a page that are not an empty spot: the document text, what was added, fill spots, signature sites and controls. */
const NOT_EMPTY = [
  '.pl', '.pdftext span[data-item]', '.filllayer', '.blank', '.signerfill', '.pg > h1', '.pg > h2', '.pg > p',
  '.sigrow', '.sigbox', '.sig', '.stamp-box', '.cert', '.tsig', '.signprev', '.certquick', '.addpdf',
  'button', 'a', 'input', 'textarea', 'select', '[contenteditable]',
].join(', ');

/* True when target is inside a page of the document and not on anything in NOT_EMPTY. Presentation (reads the DOM). */
export function isEmptySpot(target) {
  const el = target?.closest ? target : target?.parentElement;
  if (!el?.closest('#pages .sheet .content')) return false;
  return !el.closest(NOT_EMPTY);
}
