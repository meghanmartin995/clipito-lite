/* Draws what the person added (text, signature, marks, stamp) on a page of a PDF with pdf-lib. Infrastructure.
   Items are in fractions of the page as it is seen: x and y of the item's centre over the width and the height; sizes over the width.
   The page's CropBox and its total giro are applied here, and everything is turned so it reads upright as it is seen. */
import { StandardFonts, rgb, degrees, LineCapStyle, BlendMode } from '@cantoo/pdf-lib';

const LINE_HEIGHT = 1.15; // Helvetica "normal" line height, as the browser lays it out
const BASELINE = 0.92; // baseline below the top of a line, in font sizes
const STAMP_TILT = 4; // degrees, counterclockwise, as the prototype's stamp
const STAMP_PX = 700; // CSS pixels across a page in the prototype: border widths are in these

const CERT_PAD = { x: 0.8, y: 0.6 }; // padding of the certificate stamp in font sizes, as .cert in styles.css
const CERT_BORDER = 0.5; // points: a thin rectangle

const fonts = new WeakMap();
async function fontsOf(doc) {
  if (!fonts.has(doc)) fonts.set(doc, { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) });
  return fonts.get(doc);
}
/* Courier, AutoFirma's default font for the visible signature (pdfLayer2FontFamily = 0), embedded only when a certificate stamp is drawn. */
const couriers = new WeakMap();
async function courierOf(doc) {
  if (!couriers.has(doc)) couriers.set(doc, await doc.embedFont(StandardFonts.Courier));
  return couriers.get(doc);
}

const colorOf = hex => {
  const n = parseInt(String(hex).replace('#', ''), 16) || 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/* The text with what the font cannot write turned into "?", so drawing never fails. */
function writable(font, text) {
  const set = new Set(font.getCharacterSet());
  return [...String(text)].map(c => (set.has(c.codePointAt(0)) ? c : c === '\t' ? ' ' : '?')).join('');
}

/* Turns a point seen on the page (points from the top-left corner of the seen page) into a point of the page's own coordinates. */
function seenToPage({ x0, y0, w, h }, R) {
  switch (R) {
    case 90: return (sx, sy) => [x0 + sy, y0 + sx];
    case 180: return (sx, sy) => [x0 + w - sx, y0 + sy];
    case 270: return (sx, sy) => [x0 + w - sy, y0 + h - sx];
    default: return (sx, sy) => [x0 + sx, y0 + h - sy];
  }
}

const isJpeg = b => b[0] === 0xff && b[1] === 0xd8;

/* items: the elements of one page, already placed in its final giro. Draws them over the page's content. */
export async function drawItems(doc, page, items) {
  if (!items?.length) return;
  const { x: x0, y: y0, width: w, height: h } = page.getCropBox();
  const R = (((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360;
  const SW = R % 180 ? h : w;
  const SH = R % 180 ? w : h;
  const at = seenToPage({ x0, y0, w, h }, R);
  const f = await fontsOf(doc);

  /* One text line whose baseline starts at (sx, sy) of the seen page; turn is extra counterclockwise degrees. */
  const line = (text, sx, sy, size, font, color, turn = 0, opacity) => {
    const [x, y] = at(sx, sy);
    page.drawText(writable(font, text), { x, y, size, font, color: colorOf(color), rotate: degrees(R + turn), opacity });
  };
  const stroke = (a, b, thickness, color, opacity) => {
    const [ax, ay] = at(...a);
    const [bx, by] = at(...b);
    page.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, thickness, color: colorOf(color), lineCap: LineCapStyle.Round, opacity });
  };

  for (const it of items) {
    const cx = it.x * SW;
    const cy = it.y * SH;
    if (it.kind === 'text') {
      const size = it.size * SW;
      const font = it.bold ? f.bold : f.regular;
      const texts = it.lines.map(l => writable(font, l));
      const widths = texts.map(l => font.widthOfTextAtSize(l, size));
      const boxW = Math.max((it.minWidth || 0) * SW, ...widths);
      const left = cx - boxW / 2;
      const top = cy - (texts.length * LINE_HEIGHT * size) / 2;
      texts.forEach((l, i) => {
        if (!l) return;
        const free = boxW - widths[i];
        const lx = left + (it.align === 'right' ? free : it.align === 'center' ? free / 2 : 0);
        line(l, lx, top + i * LINE_HEIGHT * size + BASELINE * size, size, font, it.color);
      });
    } else if (it.kind === 'image') {
      const W = it.w * SW;
      const H = it.h * SW;
      const image = isJpeg(it.png) ? await doc.embedJpg(it.png) : await doc.embedPng(it.png);
      const [x, y] = at(cx - W / 2, cy + H / 2); // the corner the image grows from: bottom-left as it is seen
      page.drawImage(image, { x, y, width: W, height: H, rotate: degrees(R) });
    } else if (it.kind === 'check' || it.kind === 'cross') {
      const size = it.size * SW;
      const p = (u, v) => [cx - size / 2 + (u / 24) * size, cy - size / 2 + (v / 24) * size];
      const t = (2.6 / 24) * size;
      if (it.kind === 'check') {
        stroke(p(5, 12), p(10, 17), t, it.color);
        stroke(p(10, 17), p(20, 7), t, it.color);
      } else {
        stroke(p(6, 6), p(18, 18), t, it.color);
        stroke(p(18, 6), p(6, 18), t, it.color);
      }
    } else if (it.kind === 'stamp') {
      drawStamp({ it, cx, cy, SW, f, line, stroke });
    } else if (it.kind === 'box') {
      drawBox({ page, it, cx, cy, SW, SH, at });
    } else if (it.kind === 'ink') {
      drawInk({ page, it, cx, cy, SW, SH, at });
    } else if (it.kind === 'certstamp') {
      drawCertificateStamp({ it, cx, cy, SW, SH, font: await courierOf(doc), line, stroke });
    }
  }
}

/* An SVG path through points of the page's own coordinates; drawSvgPath turns its y down, so y goes in negative. */
const pathOf = (points, close) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${(-y).toFixed(3)}`).join('') + (close ? 'Z' : '');

/* A box of Resaltar (translucent, multiplied over the page like a highlighter), Tapar (white) or Tachar (black):
   it.w over the width and it.h over the height of the seen page. */
function drawBox({ page, it, cx, cy, SW, SH, at }) {
  const w = it.w * SW, h = it.h * SH;
  const corners = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]].map(q => at(...q));
  page.drawSvgPath(pathOf(corners, true), { x: 0, y: 0, color: colorOf(it.color), opacity: it.opacity ?? 1, blendMode: it.multiply ? BlendMode.Multiply : undefined });
}

/* The pen line of Dibujar as one vector path: through the midpoints of its points, as it is drawn on screen (marks.inkPath). */
function drawInk({ page, it, cx, cy, SW, SH, at }) {
  const w = it.w * SW, h = it.h * SH, left = cx - w / 2, top = cy - h / 2;
  const P = it.pts.map(([u, v]) => at(left + u * w, top + v * h));
  const f = n => n.toFixed(3);
  let d = `M${f(P[0][0])} ${f(-P[0][1])}`;
  for (let i = 1; i < P.length; i++) {
    const [px, py] = P[i - 1], [x, y] = P[i];
    const [ex, ey] = i === P.length - 1 || P.length === 2 ? [x, y] : [(px + x) / 2, (py + y) / 2];
    d += P.length === 2 ? `L${f(x)} ${f(-y)}` : `Q${f(px)} ${f(-py)} ${f(ex)} ${f(-ey)}`;
  }
  page.drawSvgPath(d, { x: 0, y: 0, borderColor: colorOf(it.color), borderWidth: it.width * SW, borderLineCap: LineCapStyle.Round });
}

/* The company stamp: a double border and its lines in capitals, tilted like the prototype's. */
function drawStamp({ it, cx, cy, SW, f, line, stroke }) {
  const base = it.size * SW;
  const px = SW / STAMP_PX;
  const rows = it.lines.map((text, i) => {
    const size = base * (i === 0 ? 1.15 : 0.8);
    const font = i === 0 ? f.bold : f.regular;
    return { text: writable(font, text), size, font, w: font.widthOfTextAtSize(writable(font, text), size) };
  });
  const gap = 0.15 * base;
  const inner = rows.reduce((n, r) => n + r.size * LINE_HEIGHT, 0) + gap * (rows.length - 1);
  const boxW = Math.max(...rows.map(r => r.w)) + 2 * 1.2 * base;
  const boxH = inner + 2 * 0.7 * base;
  const phi = (STAMP_TILT * Math.PI) / 180;
  const local = (lx, ly) => [cx + lx * Math.cos(phi) + ly * Math.sin(phi), cy - lx * Math.sin(phi) + ly * Math.cos(phi)];
  const box = (hw, hh, thickness) => {
    const c = [local(-hw, -hh), local(hw, -hh), local(hw, hh), local(-hw, hh)];
    c.forEach((a, i) => stroke(a, c[(i + 1) % 4], thickness, it.color, 0.88));
  };
  box(boxW / 2, boxH / 2, 2 * px);
  box(boxW / 2 + 3 * px + px, boxH / 2 + 3 * px + px, px);
  let ly = -inner / 2;
  rows.forEach(r => {
    const [sx, sy] = local(-r.w / 2, ly + BASELINE * r.size);
    line(r.text, sx, sy, r.size, r.font, it.color, STAMP_TILT, 0.88);
    ly += r.size * LINE_HEIGHT + gap;
  });
}

/* Breaks text into lines no wider than width at size: by words, and a word longer than a line by characters. */
export function wrapText(font, text, size, width) {
  const fits = t => font.widthOfTextAtSize(t, size) <= width;
  const lines = [];
  let current = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const joined = current ? `${current} ${word}` : word;
    if (fits(joined)) { current = joined; continue; }
    if (current) lines.push(current);
    current = '';
    let piece = '';
    for (const c of word) {
      if (piece && !fits(piece + c)) { lines.push(piece); piece = ''; }
      piece += c;
    }
    current = piece;
  }
  if (current) lines.push(current);
  return lines;
}

/* The certificate stamp as AutoFirma draws its default visible signature: plain black Courier text, upright, no ink colour,
   wrapped inside a thin rectangle as wide as the stamp on screen. The box is moved inside the page if it would stick out. */
function drawCertificateStamp({ it, cx, cy, SW, SH, font, line, stroke }) {
  const size = it.size * SW;
  const boxW = Math.min(it.width * SW, SW);
  const padX = CERT_PAD.x * size;
  const padY = CERT_PAD.y * size;
  const rows = it.lines.flatMap(text => wrapText(font, writable(font, text), size, boxW - 2 * padX));
  const boxH = Math.min(rows.length * LINE_HEIGHT * size + 2 * padY, SH);
  const left = Math.max(0, Math.min(SW - boxW, cx - boxW / 2));
  const top = Math.max(0, Math.min(SH - boxH, cy - boxH / 2));
  const corners = [[left, top], [left + boxW, top], [left + boxW, top + boxH], [left, top + boxH]];
  corners.forEach((a, i) => stroke(a, corners[(i + 1) % 4], CERT_BORDER, it.color));
  rows.forEach((text, i) => line(text, left + padX, top + padY + i * LINE_HEIGHT * size + BASELINE * size, size, font, it.color));
}
