/* Finds where a signature can go in a real PDF: empty signature fields and lines that start with "Fdo." or "Firma", in the text layer or, on a photo or a scan, in what OCR read. Infrastructure (pdf.js and pdf-lib). */
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber } from '@cantoo/pdf-lib';

/* Size of a placed signature, to put it beside or above a label: 20 % of the page width, 9 % of the width tall (the prototype's .pl-sig). */
const SIG_W = 20;
const SIG_H_OF_W = 9;
const LABEL = /^\s*(fdo\b\.?|firma\b)/i;
const MAX_LABEL = 80;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = v => Math.round(v * 100) / 100;
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/* Joins the text pieces of a page into horizontal lines in the viewport (pixels at scale 1), so the page's giro is already applied. */
function toLines(items, viewport) {
  const parts = [];
  for (const it of items) {
    if (typeof it.str !== 'string' || !it.str.trim()) continue;
    const [a, b, , , e, f] = mul(viewport.transform, it.transform);
    const h = Math.hypot(it.transform[2], it.transform[3]) * viewport.scale || 10;
    if (a <= 0 || Math.abs(b) > Math.abs(a) * 0.2) continue; // vertical or mirrored text is not a line
    parts.push({ str: it.str, x0: e, x1: e + it.width * viewport.scale, f, h });
  }
  parts.sort((p, q) => p.f - q.f);
  const rows = [];
  for (const p of parts) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].f - p.f) < 0.3 * Math.max(row[0].h, p.h)) row.push(p);
    else rows.push([p]);
  }
  const lines = [];
  for (const p of rows.flatMap(row => row.sort((p, q) => p.x0 - q.x0))) {
    const cur = lines.at(-1);
    const sameRow = cur && Math.abs(cur.f - p.f) < 0.3 * Math.max(cur.h, p.h);
    const near = sameRow && p.x0 - cur.x1 < 1.5 * Math.max(cur.h, p.h) && p.x0 >= cur.x0;
    if (near) {
      const gap = p.x0 - cur.x1;
      const space = gap > 0.15 * cur.h && !/\s$/.test(cur.text) && !/^\s/.test(p.str) ? ' ' : '';
      cur.text += space + p.str;
      cur.x1 = Math.max(cur.x1, p.x1);
      cur.h = Math.max(cur.h, p.h);
    } else {
      lines.push({ text: p.str, x0: p.x0, x1: p.x1, f: p.f, h: p.h });
    }
  }
  return lines.map(l => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter(l => l.text);
}

const MIN_SCALE = 0.5;
const MARGIN = 0.4; // % of the page height left between the signature and the text above and below it
const hits = (box, l) => l.x < box.x1 && (l.x1 ?? l.x) > box.x0 && l.y0 < box.y1 && l.y1 > box.y0;

/* The first line of only underscores below a label, in its column (it overlaps the label in width); of several in the row, the one nearest the label's centre.
   A line the label does not reach is no rule. Sizes in % of the page. */
function ruleBelow(label, lines) {
  const below = lines
    .filter(l => /^_{3,}$/.test(l.text) && l.y0 >= label.y1 && l.x < label.x1 && l.x1 > label.x)
    .sort((a, b) => a.y0 - b.y0);
  const row = below.filter(l => l.y0 - below[0].y0 < 0.5 * (l.y1 - l.y0));
  const mid = l => (l.x + l.x1) / 2;
  const own = (label.x + label.x1) / 2;
  return row.sort((a, b) => Math.abs(mid(a) - own) - Math.abs(mid(b) - own))[0] || null;
}

/* The largest scale from top down to MIN_SCALE, in steps of 0.05, for which fits(scale) holds. Null when not even MIN_SCALE does. */
function fitScale(top, fits) {
  for (let s = top; s > MIN_SCALE - 0.05; s -= 0.05) {
    const k = Math.max(Math.floor(s * 100) / 100, MIN_SCALE);
    if (fits(k)) return k;
  }
  return null;
}

/* The site of a label that does not end in ":": between the label and its rule, centred on the rule. Null when there is no rule, or it leaves less room than MIN_SCALE needs. */
function siteBetween(label, rule, others, sigW, sigH) {
  const gap = rule.y0 - label.y1 - 2 * MARGIN;
  const cx = clamp((rule.x + rule.x1) / 2, sigW * MIN_SCALE / 2, 100 - sigW * MIN_SCALE / 2);
  const cy = (label.y1 + rule.y0) / 2;
  const s = fitScale(Math.min(1, gap / sigH), k => {
    const w = sigW * k;
    const x = clamp(cx, w / 2, 100 - w / 2);
    return sigH * k <= gap + 1e-9 && !others.some(l => hits({ x0: x - w / 2, x1: x + w / 2, y0: cy - sigH * k / 2, y1: cy + sigH * k / 2 }, l));
  });
  if (s === null) return null;
  return { s, x: clamp(cx, sigW * s / 2, 100 - sigW * s / 2), y: cy };
}

/* The site of a label that ends in ":": to its right on its line, the signature's left edge just after it, as large as it can be without touching other text. */
function siteBeside(label, others, sigW, sigH) {
  const x = label.x1 + 1.5;
  const cy = label.y;
  const room = Math.max(0, 98 - x);
  const s = fitScale(Math.min(1, room / sigW), k => {
    const box = { x0: x, x1: x + sigW * k, y0: cy - sigH * k / 2, y1: cy + sigH * k / 2 };
    return !others.some(l => hits(box, l));
  });
  return { s: s ?? MIN_SCALE, x, y: cy };
}

const inherited = (dict, name) => {
  for (let d = dict, i = 0; d && i < 8; i++) {
    const v = d.get(PDFName.of(name));
    if (v) return v;
    d = d.lookupMaybe(PDFName.of('Parent'), PDFDict);
  }
  return undefined;
};

/* Rectangles [x0, y0, x1, y1] of the signature fields that already have a /V. pdf.js leaves fieldValue null on them, so the dictionaries are read directly. */
const signedCache = new WeakMap();
async function signedRects(entry) {
  if (signedCache.has(entry)) return signedCache.get(entry);
  const rects = [];
  try {
    const doc = await PDFDocument.load(entry.bytes, { password: entry.password, ignoreEncryption: !entry.password, updateMetadata: false, throwOnInvalidObject: false });
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict) || obj.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;
      if (inherited(obj, 'FT') !== PDFName.of('Sig') || !inherited(obj, 'V')) continue;
      const arr = obj.lookupMaybe(PDFName.of('Rect'), PDFArray);
      if (arr) rects.push([0, 1, 2, 3].map(i => arr.lookup(i, PDFNumber).asNumber()));
    }
  } catch { /* an unreadable file reports no signed fields */ }
  signedCache.set(entry, rects);
  return rects;
}

const sameRect = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 0.5);

/* Text items as Rellenar por mí reads them ({ str, x, y, w, size } in points of the unrotated page from the corner of its visible box,
   y on the baseline, written along the page as it is seen with its own giro, as OCR gives them) in the shape of pdf.js text items. */
function asTextItems(items, page) {
  const [ox, oy] = page.view || [0, 0];
  const [dx, dy] = { 90: [0, 1], 180: [-1, 0], 270: [0, -1] }[(((page.rotate || 0) % 360) + 360) % 360] || [1, 0];
  return items.map(t => {
    const k = t.size || t.h || 10;
    return { str: t.str, width: t.w, transform: [k * dx, k * dy, -k * dy, k * dx, t.x + ox, t.y + oy] };
  });
}

/* pages: [{ entry: { pdf, bytes, password }, n, rot }]; a page without entry has no sites.
   reading(k): for page k with no text layer, the items read on it (OCR), or undefined; the same reading Rellenar por mí uses.
   sparse(k): items of a second reading of page k that looks for words alone in its blanks, used only on the pages read with OCR
   when no page has a signature label; its lines that do not touch a line of the first reading are added.
   Returns { spots, lines } with coordinates in % of the page as it is seen (own giro and page.rot applied). */
export async function findSpots(pages, { reading, sparse } = {}) {
  const read = [];
  for (let k = 0; k < pages.length; k++) {
    const { entry, n, rot = 0 } = pages[k];
    if (!entry) continue;
    const page = await entry.pdf.getPage(n + 1);
    const viewport = page.getViewport({ scale: 1, rotation: ((page.rotate || 0) + rot) % 360 });
    const W = viewport.width;
    const H = viewport.height;
    const px = v => r2(v / W * 100);
    const py = v => r2(v / H * 100);
    const lineOf = l => {
      const y0 = l.f - 0.75 * l.h;
      const y1 = l.f + 0.2 * l.h;
      return { page: k, x: px(l.x0), x1: px(l.x1), y: py((y0 + y1) / 2), y0: py(y0), y1: py(y1), text: l.text };
    };
    const linesOf = items => toLines(items, viewport).map(lineOf);
    const { items } = await page.getTextContent();
    const ocr = Boolean(reading) && !items.some(t => typeof t.str === 'string' && t.str.trim());
    const here = ocr ? linesOf(asTextItems((await reading(k)) || [], page)) : linesOf(items);
    read.push({ k, entry, page, viewport, px, py, halfH: SIG_H_OF_W / 2 * W / H, ocr, linesOf, here });
  }

  // no signature label anywhere: the photos and scans are read once more for words alone in their blanks
  const isLabel = l => LABEL.test(l.text) && l.text.length <= MAX_LABEL;
  if (sparse && !read.some(r => r.here.some(isLabel))) {
    for (const r of read.filter(p => p.ocr)) {
      const more = r.linesOf(asTextItems((await sparse(r.k)) || [], r.page));
      r.here.push(...more.filter(m => !r.here.some(l => hits({ x0: m.x, x1: m.x1, y0: m.y0, y1: m.y1 }, l))));
      r.here.sort((a, b) => a.y - b.y || a.x - b.x);
    }
  }

  const spots = [];
  const lines = [];
  for (const { k, entry, page, viewport, px, py, halfH, here } of read) {
    for (const line of here) {
      lines.push(line);
      if (!isLabel(line)) continue;
      const colon = /:\s*$/.test(line.text);
      const sigH = 2 * halfH;
      const others = here.filter(l => l !== line);
      const rule = colon ? null : ruleBelow(line, here);
      const site = colon ? siteBeside(line, others, SIG_W, sigH) : rule ? siteBetween(line, rule, others.filter(l => l !== rule), SIG_W, sigH) : null;
      const at = site || { s: 1, x: (line.x + line.x1) / 2, y: line.y0 - halfH - 0.5 };
      const w = r2(SIG_W * at.s);
      const half = colon ? 0 : w / 2;
      spots.push({ page: k, x: r2(clamp(at.x, Math.max(4, half), Math.min(96, 100 - half))), y: r2(clamp(at.y, 3, 97)), kind: 'label', ...(colon && { align: 'start' }), s: at.s, w, h: r2(sigH * at.s), label: line.text, box: { x0: line.x, x1: line.x1, y0: line.y0, y1: line.y1 } });
    }

    const signed = await signedRects(entry);
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Widget' || !a.rect) continue;
      const [ax, ay] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [bx, by] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
      const box = { x0: px(Math.min(ax, bx)), x1: px(Math.max(ax, bx)), y0: py(Math.min(ay, by)), y1: py(Math.max(ay, by)) };
      if (a.fieldType === 'Sig') {
        if (signed.some(r => sameRect(r, a.rect))) continue;
        // s, w and h: the signature at scale 1, as on a label, so sign/ can fit it inside the field
        spots.push({ page: k, x: r2((box.x0 + box.x1) / 2), y: r2((box.y0 + box.y1) / 2), kind: 'field', s: 1, w: SIG_W, h: r2(2 * halfH), label: String(a.fieldName || ''), box });
      } else if (a.fieldType === 'Tx' && typeof a.fieldValue === 'string' && a.fieldValue.trim()) {
        lines.push({ page: k, x: box.x0, x1: box.x1, y: r2((box.y0 + box.y1) / 2), y0: box.y0, y1: box.y1, text: a.fieldValue.trim() });
      }
    }
  }
  return { spots: spots.filter((s, i) => !onField(s, spots) && !sameSite(s, spots.slice(0, i))), lines };
}

/* «Firma del padre/madre/tutor 1» with «Fdo.» right under it in its column is one signature: a label on the line right under an earlier
   label of its column (less than half a signature between them, so none fits there) is that label's site, and the earlier one is kept. */
function sameSite(s, before) {
  if (s.kind !== 'label') return false;
  return before.some(t => t.kind === 'label' && t.page === s.page && s.box.x0 < t.box.x1 && t.box.x0 < s.box.x1
    && s.box.y0 >= t.box.y1 - 0.1 && s.box.y0 - t.box.y1 < t.h / 2);
}
/* A «Firma:» that labels an empty signature field of its page is that same site: the field is kept, the label is not.
   It labels the field when its site overlaps the field, or when it sits on the field's row, just left of it. */
function onField(s, spots) {
  if (s.kind !== 'label') return false;
  const x0 = s.align === 'start' ? s.x : s.x - s.w / 2;
  const site = { x0, x1: x0 + s.w, y0: s.y - s.h / 2, y1: s.y + s.h / 2 };
  const overlap = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  return spots.some(f => f.kind === 'field' && f.page === s.page && (overlap(site, f.box)
    || (s.box.y0 < f.box.y1 && f.box.y0 < s.box.y1 && s.box.x1 <= f.box.x0 + 1 && f.box.x0 - s.box.x1 < 25)));
}
