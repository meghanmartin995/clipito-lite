/* The company stamp as a picture, like the rubber ones Spanish print shops make: rectangular (name, CIF, address, city and phone inside a
   double border), round or oval (name around the top, city around the bottom, CIF in the middle), inked like rubber on paper.
   Ported from the Clipito Mac app (src/stamp.js). Presentation (canvas). The page and the download use the same picture, so the stamp is the
   same on screen and in the PDF: a fixed seed, one picture per stamp. */
import { STAMP_INKS } from './items.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth value noise in 0..1 at cell size `cell` (pixels).
function noiseField(w, h, cell, rnd) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const g = new Float32Array(gw * gh).map(() => rnd());
  const out = new Float32Array(w * h);
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < h; y++) {
    const gy = y / cell, y0 = Math.floor(gy), fy = sm(gy - y0);
    for (let x = 0; x < w; x++) {
      const gx = x / cell, x0 = Math.floor(gx), fx = sm(gx - x0);
      const a = g[y0 * gw + x0], b = g[y0 * gw + x0 + 1], c = g[(y0 + 1) * gw + x0], d = g[(y0 + 1) * gw + x0 + 1];
      out[y * w + x] = (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
    }
  }
  return out;
}

const FONT = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const FONT_WIDE = '"Helvetica Neue", Arial, sans-serif';

function fitFont(ctx, text, maxW, size, weight, family = FONT) {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > 6 && ctx.measureText(text).width > maxW) { s -= 0.5; ctx.font = `${weight} ${s}px ${family}`; }
  return s;
}

// Text along an arc, centred at angle `mid` (radians, canvas convention), reading clockwise on top
// and counter-clockwise (upright) at the bottom.
function arcText(ctx, text, cx, cy, r, mid, bottom, size, weight, spacing = 1.08) {
  ctx.font = `${weight} ${size}px ${FONT_WIDE}`;
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width * spacing);
  const total = widths.reduce((a, b) => a + b, 0);
  const span = total / r;
  let ang = bottom ? mid + span / 2 : mid - span / 2;
  chars.forEach((ch, i) => {
    const step = widths[i] / r;
    const a = bottom ? ang - step / 2 : ang + step / 2;
    ctx.save();
    ctx.translate(cx + r * Math.cos(a), cy + r * Math.sin(a));
    ctx.rotate(bottom ? a - Math.PI / 2 : a + Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = bottom ? 'top' : 'alphabetic';
    ctx.fillText(ch, 0, 0);
    ctx.restore();
    ang = bottom ? ang - step : ang + step;
  });
  return span;
}

function star(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.42 : r;
    ctx.lineTo(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  ctx.closePath();
  ctx.fill();
}

// The clean artwork (black on transparent) at `k` pixels per point.
function artwork(spec, k) {
  const name = (spec.name || 'EMPRESA, S.L.').toUpperCase().trim();
  const cif = (spec.cif || '').trim();
  const cifLine = cif ? (/^(c\.?i\.?f|n\.?i\.?f)/i.test(cif) ? cif.toUpperCase() : `C.I.F. ${cif.toUpperCase()}`) : '';
  const address = (spec.address || '').trim();
  const city = (spec.city || '').trim();
  const phone = (spec.phone || '').trim();
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.fillStyle = ctx.strokeStyle = '#000';

  if (spec.shape === 'round' || spec.shape === 'oval') {
    const oval = spec.shape === 'oval';
    const W = (oval ? 136 : 112) * k, H = (oval ? 92 : 112) * k;
    c.width = Math.ceil(W + 8 * k); c.height = Math.ceil(H + 8 * k);
    ctx.fillStyle = ctx.strokeStyle = '#000';
    const cx = c.width / 2, cy = c.height / 2, rx = W / 2, ry = H / 2;
    const ell = (sx, sy, lw) => { ctx.lineWidth = lw; ctx.beginPath(); ctx.ellipse(cx, cy, sx, sy, 0, 0, Math.PI * 2); ctx.stroke(); };
    ell(rx - 1.1 * k, ry - 1.1 * k, 2.2 * k);
    ell(rx - 4.4 * k, ry - 4.4 * k, 0.8 * k);
    const inner = 0.66; // the ring of text sits between the borders and this inner circle
    ell(rx * inner, ry * inner, 0.9 * k);
    // Ring text: name on top, city at the bottom (round only; ovals get it scaled vertically).
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.translate(-cx, -cy);
    const ringR = rx * 0.82;
    let size = 11.5 * k;
    ctx.font = `700 ${size}px ${FONT_WIDE}`;
    const maxSpan = Math.PI * 0.9; // the name stays on the top half, like a shop stamp
    while (size > 6 * k && ctx.measureText(name).width * 1.08 / ringR > maxSpan) { size -= 0.25 * k; ctx.font = `700 ${size}px ${FONT_WIDE}`; }
    arcText(ctx, name, cx, cy, ringR - size * 0.35, -Math.PI / 2, false, size, 700);
    const bottomText = (city || address || '').toUpperCase();
    if (bottomText) {
      const bs = Math.min(size * 0.9, 10 * k);
      const span = arcText(ctx, bottomText, cx, cy, ringR - bs * 0.6, Math.PI / 2, true, bs, 700);
      // Stars between top and bottom text, like a print-shop stamp.
      for (const side of [-1, 1]) {
        const a = Math.PI / 2 + side * (span / 2 + 0.22);
        star(ctx, cx + (ringR - bs * 0.15) * Math.cos(a), cy + (ringR - bs * 0.15) * Math.sin(a), 3 * k);
      }
    }
    ctx.restore();
    // Centre: CIF (and phone on ovals).
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const innerW = rx * inner * 2 * 0.86;
    if (cifLine) {
      const parts = cifLine.split(' ');
      const label = parts.length > 1 ? parts.slice(0, -1).join(' ') : '';
      const num = parts[parts.length - 1];
      let s1 = fitFont(ctx, num, innerW, 12 * k, 700);
      if (label) {
        ctx.font = `400 ${s1 * 0.72}px ${FONT}`;
        ctx.fillText(label, cx, cy - s1 * 0.55);
        ctx.font = `700 ${s1}px ${FONT}`;
        ctx.fillText(num, cx, cy + s1 * 0.45);
      } else { ctx.font = `700 ${s1}px ${FONT}`; ctx.fillText(num, cx, cy); }
    } else star(ctx, cx, cy, 6 * k);
    return c;
  }

  // Rectangular: the shop classic, about 58 × 22 mm (Trodat 4913-style), more lines → a bit taller.
  const lines = [
    { t: name, w: 800, s: 12.5, wide: false },
    cifLine && { t: cifLine, w: 700, s: 8.6 },
    address && { t: address, w: 400, s: 8.2 },
    city && { t: city.toUpperCase(), w: 700, s: 8.4 },
    phone && { t: /^(tel|tfno|tlf|móvil|movil|\+|\d)/i.test(phone) && !/^tel/i.test(phone) ? `Tel. ${phone}` : phone, w: 400, s: 8 },
  ].filter(Boolean);
  const Wpt = 168, pad = 7.5;
  const lineH = (l) => l.s * 1.22;
  const Hpt = Math.max(52, lines.reduce((a, l) => a + lineH(l), 0) + pad * 2 + 2);
  c.width = Math.ceil((Wpt + 6) * k); c.height = Math.ceil((Hpt + 6) * k);
  ctx.fillStyle = ctx.strokeStyle = '#000';
  const x0 = 3 * k, y0 = 3 * k, W = Wpt * k, H = Hpt * k;
  const rr = (x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  ctx.lineWidth = 2.3 * k; rr(x0 + 1.1 * k, y0 + 1.1 * k, W - 2.2 * k, H - 2.2 * k, 3.2 * k); ctx.stroke();
  ctx.lineWidth = 0.75 * k; rr(x0 + 4.2 * k, y0 + 4.2 * k, W - 8.4 * k, H - 8.4 * k, 1.6 * k); ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const total = lines.reduce((a, l) => a + lineH(l), 0) * k;
  let y = y0 + (H - total) / 2;
  const maxW = (Wpt - pad * 2 - 4) * k;
  for (const l of lines) {
    const s = fitFont(ctx, l.t, maxW, l.s * k, l.w);
    y += lineH(l) * k;
    ctx.font = `${l.w} ${s}px ${FONT}`;
    ctx.fillText(l.t, x0 + W / 2, y - (lineH(l) - l.s) * k * 0.5 - s * 0.12);
  }
  return c;
}

function stampImage(spec, { seed, clean = false, k = 5 }) {
  const rnd = rng(seed);
  const art = artwork(spec, k);
  const w = art.width, h = art.height;
  const ink = STAMP_INKS[spec.ink] || STAMP_INKS.blue;
  const [ir, ig, ib] = [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16));
  const src = art.getContext('2d').getImageData(0, 0, w, h).data;

  // Rough edges: soften the art, then cut it again against a noisy threshold.
  const soft = document.createElement('canvas');
  soft.width = w; soft.height = h;
  const sctx = soft.getContext('2d');
  sctx.filter = `blur(${(0.55 * k).toFixed(2)}px)`;
  sctx.drawImage(art, 0, 0);
  const blurred = sctx.getImageData(0, 0, w, h).data;

  const pressure = noiseField(w, h, Math.max(w, h) * 0.55, rnd); // uneven pressure across the stamp
  const mottle = noiseField(w, h, 9 * k, rnd); // ink pooling and thin patches
  const grain = noiseField(w, h, 1.6 * k, rnd); // rubber and paper texture
  const edge = noiseField(w, h, 2.2 * k, rnd);
  // One side a little lighter, as if pressed unevenly.
  const ang = rnd() * Math.PI * 2, gx = Math.cos(ang), gy = Math.sin(ang);
  const out = new ImageData(w, h);
  const d = out.data;
  for (let i = 0, p = 0; p < w * h; p++, i += 4) {
    if (clean) { const a = src[i + 3]; d[i] = ir; d[i + 1] = ig; d[i + 2] = ib; d[i + 3] = a * 0.92; continue; }
    const cov = blurred[i + 3] / 255;
    if (cov < 0.02) continue;
    const thr = 0.38 + (edge[p] - 0.5) * 0.34;
    let a = cov > thr ? 1 : cov / thr * 0.18; // crisp inside, faint bleed just outside
    if (a <= 0.01) continue;
    const x = p % w, y = (p / w) | 0;
    const tilt = 0.88 + 0.16 * (((x / w - 0.5) * gx + (y / h - 0.5) * gy) + 0.5);
    let dens = (0.78 + 0.3 * pressure[p]) * tilt * (0.84 + 0.18 * mottle[p]) * (0.86 + 0.16 * grain[p]);
    if (grain[p] < 0.12 && rnd() < 0.55) dens *= 0.25; // tiny gaps where the rubber didn't touch
    if (rnd() < 0.006) dens *= 0.2;
    a *= Math.min(1, dens);
    d[i] = ir; d[i + 1] = ig; d[i + 2] = ib;
    d[i + 3] = Math.round(255 * Math.min(0.95, a));
  }
  const inked = document.createElement('canvas');
  inked.width = w; inked.height = h;
  inked.getContext('2d').putImageData(out, 0, 0);

  // A small tilt, never the same twice.
  const rot = clean ? 0 : ((rnd() * 4.4) - 2.2) * Math.PI / 180;
  const cw = Math.ceil(Math.abs(w * Math.cos(rot)) + Math.abs(h * Math.sin(rot))) + 2;
  const ch = Math.ceil(Math.abs(w * Math.sin(rot)) + Math.abs(h * Math.cos(rot))) + 2;
  const fin = document.createElement('canvas');
  fin.width = cw; fin.height = ch;
  const f = fin.getContext('2d');
  f.translate(cw / 2, ch / 2);
  f.rotate(rot);
  f.filter = `blur(${(0.22 * k).toFixed(2)}px)`;
  f.globalAlpha = 0.55;
  f.drawImage(inked, -w / 2, -h / 2); // ink soaking into the paper
  f.filter = 'none';
  f.globalAlpha = 1;
  f.drawImage(inked, -w / 2, -h / 2);
  return { src: fin.toDataURL('image/png'), aspect: cw / ch, wPt: cw / k };
}

const SEED = 1234;
const made = new Map();

/* The stamp of spec ({ shape, ink, name, cif, address, city, phone }, see stampSpec in items.js): { src, aspect, wPt }, src a PNG data URL and
   wPt its width in points as a real stamp. The same spec gives the same picture, made once. */
export function stampArt(spec) {
  const key = JSON.stringify(spec);
  if (!made.has(key)) {
    if (made.size > 40) made.clear();
    made.set(key, stampImage(spec, { seed: SEED }));
  }
  return made.get(key);
}
