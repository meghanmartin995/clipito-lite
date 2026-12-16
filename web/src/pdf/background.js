/* What covers a text that is edited: the background around it, read from the drawn page. Pure; works on RGBA pixels. */

/* How far a channel may be from the median and still count as the same colour, and the share of the ring that must be. */
const TOLERANCE = 24;
const SAME_SHARE = 0.75;

const median = values => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 255;
};

/* The pixels of the ring around box: a band `ring` px thick, `gap` px outside it, clamped to the image. */
function ringPixels(img, box, gap, ring) {
  const { data, width, height } = img;
  const out = [];
  const x0 = Math.max(0, box.x0 - gap - ring), x1 = Math.min(width, box.x1 + gap + ring);
  const y0 = Math.max(0, box.y0 - gap - ring), y1 = Math.min(height, box.y1 + gap + ring);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (x >= box.x0 - gap && x < box.x1 + gap && y >= box.y0 - gap && y < box.y1 + gap) continue;
      const i = (y * width + x) * 4;
      out.push([data[i], data[i + 1], data[i + 2]]);
    }
  }
  return out;
}

/* The colour of one pixel outside the box near (x, y): the median of a short run across the ring, so a stray dot does not streak. */
function edgeColour(img, x, y, dx, dy, gap, ring) {
  const { data, width, height } = img;
  const runs = [[], [], []];
  for (let k = gap; k < gap + ring; k++) {
    const px = Math.min(width - 1, Math.max(0, x + dx * k));
    const py = Math.min(height - 1, Math.max(0, y + dy * k));
    const i = (py * width + px) * 4;
    for (let c = 0; c < 3; c++) runs[c].push(data[i + c]);
  }
  return runs.map(median);
}

/* The box filled from its four sides: each pixel blends the colours just outside it, the nearer side weighing more. */
function inpaint(img, box, gap, ring) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  const top = [], bottom = [], left = [], right = [];
  for (let x = 0; x < w; x++) {
    top.push(edgeColour(img, box.x0 + x, box.y0, 0, -1, gap, ring));
    bottom.push(edgeColour(img, box.x0 + x, box.y1 - 1, 0, 1, gap, ring));
  }
  for (let y = 0; y < h; y++) {
    left.push(edgeColour(img, box.x0, box.y0 + y, -1, 0, gap, ring));
    right.push(edgeColour(img, box.x1 - 1, box.y0 + y, 1, 0, gap, ring));
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sides = [[top[x], y + 1], [bottom[x], h - y], [left[y], x + 1], [right[y], w - x]];
      let total = 0;
      const sum = [0, 0, 0];
      for (const [colour, d] of sides) {
        const weight = 1 / (d * d);
        total += weight;
        for (let c = 0; c < 3; c++) sum[c] += colour[c] * weight;
      }
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(sum[c] / total);
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

/* The cover of box (in px, x1/y1 exclusive) on img ({ data, width, height }, RGBA): { color: [r, g, b] }, the median of the ring
   when most of it is that colour (a plain page, a shaded cell; nearby letters and lines do not count), or { color, patch } with
   an RGBA patch the size of the box when the ring varies (a photo, a gradient). */
export function coverFromPixels(img, rawBox, { gap = 2, ring = 4 } = {}) {
  const box = {
    x0: Math.max(0, Math.floor(rawBox.x0)), y0: Math.max(0, Math.floor(rawBox.y0)),
    x1: Math.min(img.width, Math.ceil(rawBox.x1)), y1: Math.min(img.height, Math.ceil(rawBox.y1)),
  };
  const pixels = ringPixels(img, box, gap, ring);
  if (!pixels.length) return { color: [255, 255, 255] };
  const color = [0, 1, 2].map(c => median(pixels.map(p => p[c])));
  const same = pixels.filter(p => p.every((v, c) => Math.abs(v - color[c]) <= TOLERANCE)).length;
  if (same / pixels.length >= SAME_SHARE || box.x1 <= box.x0 || box.y1 <= box.y0) return { color };
  return { color, patch: inpaint(img, box, gap, ring) };
}

/* An #rrggbb of a colour. */
export const hexOf = color => `#${color.map(v => v.toString(16).padStart(2, '0')).join('')}`;
