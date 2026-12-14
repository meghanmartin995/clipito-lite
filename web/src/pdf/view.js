/* Draws real pages and thumbnails when they scroll into view. Presentation. */
import { pageSize, renderPage } from './index.js';

const cache = new Map();
const KEY = (p, w) => `${p.src}:${p.n}:${p.rot || 0}:${w}`;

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
  let source = cache.get(key);
  if (!source) {
    source = await renderPage(page, width);
    cache.set(key, source);
  }
  if (!el.isConnected) return;
  const canvas = document.createElement('canvas');
  paint(canvas, source);
  el.replaceChildren(canvas);
}

function mount(el, page, width, cls) {
  const { w, h } = pageSize(page);
  el.classList.add(cls);
  el.style.aspectRatio = `${w} / ${h}`;
  el.dataset.src = page.src;
  ensureObserver();
  const job = () => fill(el, page, width).catch(() => {});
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
