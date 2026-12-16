/* Test helper: where the certificate stamp landed in a downloaded PDF and which characters of the original document it covers.
   Everything is in points of the page as it is seen (top-left origin), read with pdf.js. Nothing here runs in the app. */
import '../pdf/compat.js'; // the app's polyfills only: test-env.js registers vitest hooks, and Playwright imports this file too
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const CERT_PAD = { x: 0.8, y: 0.6 }; // as pdf/overlay.js draws the stamp
const LINE_HEIGHT = 1.15;
const BASELINE = 0.92;
const CERT_EM = 0.36 / 0.0145; // the stamp's width in font sizes (CERT_WIDTH / SIZE.cert in sign/items.js)

const standardFontDataUrl = fileURLToPath(new URL('../../node_modules/pdfjs-dist/standard_fonts/', import.meta.url));

async function load(bytes, password) {
  return pdfjs.getDocument({ data: new Uint8Array(bytes), password, standardFontDataUrl, isEvalSupported: false }).promise;
}

/* The text pieces of each page: { str, font, x0, x1, y0, y1, size } with the box from the font's ascent to its descent. */
async function pieces(doc) {
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const { items, styles } = await page.getTextContent();
    const list = [];
    for (const it of items) {
      if (typeof it.str !== 'string' || !it.str.trim()) continue;
      const size = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
      const style = styles[it.fontName] ?? {};
      const ascent = style.ascent || 0.8;
      const descent = style.descent || -0.2;
      const [bx, by] = [it.transform[4], it.transform[5]];
      const corners = [[bx, by + ascent * size], [bx + it.width, by + ascent * size], [bx, by + descent * size], [bx + it.width, by + descent * size]]
        .map(([x, y]) => viewport.convertToViewportPoint(x, y));
      const xs = corners.map(c => c[0]);
      const ys = corners.map(c => c[1]);
      list.push({ str: it.str, font: style.fontFamily ?? '', size, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), baseline: viewport.convertToViewportPoint(bx, by)[1] });
    }
    out.push({ width: viewport.width, height: viewport.height, list });
  }
  return out;
}

const same = (a, b) => a.str === b.str && Math.abs(a.x0 - b.x0) < 0.01 && Math.abs(a.baseline - b.baseline) < 0.01;

/* original and signed: PDF bytes; password: of the original, when it has one.
   Returns { page, rect, size, covered } for the stamp: page index, its rectangle { x0, x1, y0, y1 } as overlay.js draws it,
   its font size in points and the pieces of the original it touches. Throws when the signed file has no stamp. */
export async function checkStamp(original, signed, { password } = {}) {
  const before = await pieces(await load(original, password));
  const after = await pieces(await load(signed).catch(() => load(signed, password)));
  for (let k = 0; k < after.length; k++) {
    const added = after[k].list.filter(p => !before[k]?.list.some(q => same(p, q)));
    if (!added.length || !/^Firmado por/.test(added.map(p => p.str).join(' ').trim())) continue;
    const size = Math.max(...added.map(p => p.size));
    const left = Math.min(...added.map(p => p.x0)) - CERT_PAD.x * size;
    const top = Math.min(...added.map(p => p.baseline)) - BASELINE * size - CERT_PAD.y * size;
    const rows = new Set(added.map(p => p.baseline.toFixed(1))).size;
    const rect = { x0: left, x1: left + CERT_EM * size, y0: top, y1: top + rows * LINE_HEIGHT * size + 2 * CERT_PAD.y * size };
    const covered = before[k].list.filter(p => p.x0 < rect.x1 && p.x1 > rect.x0 && p.y0 < rect.y1 && p.y1 > rect.y0).map(p => p.str);
    return { page: k, rect, size, covered, pageSize: { w: after[k].width, h: after[k].height } };
  }
  throw new Error('the signed PDF has no certificate stamp');
}

/* Where a piece of text of the document starts: { page, x, y } with x and y as fractions of the page (its middle height), or null. */
export async function findText(bytes, needle, { password } = {}) {
  const pages = await pieces(await load(bytes, password));
  for (let k = 0; k < pages.length; k++) {
    const p = pages[k].list.find(q => q.str.includes(needle));
    if (p) return { page: k, x: (p.x0 + p.x1) / 2 / pages[k].width, y: (p.y0 + p.y1) / 2 / pages[k].height };
  }
  return null;
}
