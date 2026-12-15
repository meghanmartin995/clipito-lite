/* Draws real pages and thumbnails when they scroll into view. Presentation. */
import { captureError } from '../sentry.js';
import { pageSize, pageGeometry, renderPage, findPageText, onPdfClosed } from './index.js';

/* Drawn pages by key, least recently used first. Past MAX_CACHE_PIXELS the oldest go. */
export const MAX_CACHE_PIXELS = 16_777_216;
const cache = new Map();
let cachedPixels = 0;
const KEY = (p, w) => `${p.src}:${p.n}:${p.rot || 0}:${w}`;
const pixelsOf = canvas => (canvas.width || 0) * (canvas.height || 0);

/* An empty canvas gives its memory back; Safari counts canvases until they are emptied or collected. */
function release(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

function drop(key) {
  const canvas = cache.get(key);
  if (!canvas) return;
  cache.delete(key);
  cachedPixels -= pixelsOf(canvas);
  release(canvas);
}

function cached(key) {
  const canvas = cache.get(key);
  if (canvas) { cache.delete(key); cache.set(key, canvas); }
  return canvas;
}

function keep(key, canvas) {
  drop(key);
  cache.set(key, canvas);
  cachedPixels += pixelsOf(canvas);
  for (const old of cache.keys()) {
    if (cachedPixels <= MAX_CACHE_PIXELS || old === key) break;
    drop(old);
  }
}

onPdfClosed(src => {
  for (const key of [...cache.keys()]) if (key.startsWith(`${src}:`)) drop(key);
});

const reported = new Set();

/* One report per document (page.src), so a broken file does not flood Sentry. A cancelled pdf.js drawing is not a failure. */
function report(error, page) {
  if (error?.name === 'RenderingCancelledException') return;
  if (reported.has(page.src)) return;
  reported.add(page.src);
  captureError(error);
}

/* Notice in the slot of a page that could not be drawn; nothing is painted if the slot left the document. */
function showFailure(el, page, error) {
  report(error, page);
  if (!el.isConnected) return;
  const note = document.createElement('div');
  note.className = 'pdffail';
  note.textContent = 'No se ha podido mostrar esta página';
  el.replaceChildren(note);
}

let observer = null;
const pending = new WeakMap();

function ensureObserver() {
  if (observer || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      observer.unobserve(e.target);
      const job = pending.get(e.target);
      pending.delete(e.target);
      if (job) job();
    }
  }, { rootMargin: '300px' });
}

function paint(canvas, source) {
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.getContext('2d').drawImage(source, 0, 0);
}

async function fill(el, page, width) {
  const key = KEY(page, width);
  let source = cached(key);
  if (!source) {
    source = await renderPage(page, width);
    keep(key, source);
  }
  const canvas = document.createElement('canvas');
  paint(canvas, source);
  el.querySelectorAll(':scope > canvas').forEach(release);
  el.replaceChildren(canvas);
  if (el.classList.contains('pdfpage')) await addTextLayer(el, page);
}

/* Center and box of a text item over the turned sheet, in percent of the sheet. The box keeps the item's own size and is turned with the CSS rotate. */
export function placeText(item, geo) {
  const { w: W, h: H, rot } = geo;
  const descent = item.h * 0.2;
  const bw = item.w;
  const bh = item.h * 1.2;
  const cx = item.x + bw / 2;
  const cyTop = H - (item.y - descent + bh / 2); // distance from the top edge
  const [sw, sh] = rot % 180 ? [H, W] : [W, H];
  const [px, py] = rot === 90 ? [H - cyTop, cx] : rot === 180 ? [W - cx, H - cyTop] : rot === 270 ? [cyTop, W - cx] : [cx, cyTop];
  return {
    left: ((px - bw / 2) / sw) * 100, top: ((py - bh / 2) / sh) * 100,
    width: (bw / sw) * 100, height: (bh / sh) * 100, rotate: rot, size: (item.size / sw) * 100,
  };
}

/* A selectable layer of transparent spans, one per text item (data-item is the index in findPageText). */
async function addTextLayer(el, page) {
  let items;
  try { items = await findPageText(page); } catch (error) { report(error, page); return; }
  const geo = pageGeometry(page);
  const layer = document.createElement('div');
  layer.className = 'pdftext';
  items.forEach((item, i) => {
    if (!item.str.trim()) return;
    const at = placeText(item, geo);
    const span = document.createElement('span');
    span.dataset.item = String(i);
    span.textContent = item.str;
    Object.assign(span.style, {
      left: `${at.left}%`, top: `${at.top}%`, width: `${at.width}%`, height: `${at.height}%`,
      fontSize: `${at.size}cqw`, transform: at.rotate ? `rotate(${at.rotate}deg)` : '',
    });
    layer.appendChild(span);
  });
  el.appendChild(layer);
}

function mount(el, page, width, cls) {
  const { w, h } = pageSize(page);
  el.classList.add(cls);
  el.style.aspectRatio = `${w} / ${h}`;
  el.dataset.src = page.src;
  ensureObserver();
  const job = () => fill(el, page, width).catch(error => showFailure(el, page, error));
  if (cache.has(KEY(page, width)) || !observer) return job();
  pending.set(el, job);
  observer.observe(el);
}

export function mountPage(el, page, width = 600) {
  return mount(el, page, width, 'pdfpage');
}

export function mountMini(el, page) {
  return mount(el, page, 120, 'pdfmini');
}
