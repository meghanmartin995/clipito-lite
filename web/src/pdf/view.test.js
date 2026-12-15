import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDF_EN } from './strings.js';

vi.mock('./index.js', () => ({
  pageSize: vi.fn(page => (page.rot % 180 ? { w: 400, h: 300 } : { w: 300, h: 400 })),
  renderPage: vi.fn(async () => ({ width: 10, height: 10 })),
  pageGeometry: vi.fn(() => ({ w: 300, h: 400, rot: 0 })),
  onPdfClosed: vi.fn(),
  findPageText: vi.fn(async () => [{ str: 'Nombre:', x: 30, y: 300, w: 60, h: 12, size: 12 }, { str: ' ', x: 100, y: 300, w: 3, h: 12, size: 12 }]),
}));

vi.mock('../sentry.js', () => ({ captureError: vi.fn() }));

let view;
let index;
let sentry;
let observed;
let callback;

beforeEach(async () => {
  vi.resetModules();
  observed = [];
  globalThis.IntersectionObserver = class {
    constructor(cb) { callback = cb; }
    observe(el) { observed.push(el); }
    unobserve(el) { observed.splice(observed.indexOf(el), 1); }
  };
  HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
  index = await import('./index.js');
  index.renderPage.mockReset();
  index.renderPage.mockImplementation(async () => ({ width: 10, height: 10 }));
  index.findPageText.mockClear();
  sentry = await import('../sentry.js');
  sentry.captureError.mockClear();
  view = await import('./view.js');
});

const page = (n, rot = 0) => ({ id: `s:${n}`, src: 's', n, rot });
const mountAll = count => Array.from({ length: count }, (_, n) => {
  const el = document.createElement('div');
  document.body.appendChild(el);
  view.mountPage(el, page(n), 600);
  return el;
});
const enter = els => callback(els.map(target => ({ target, isIntersecting: true })));
const settle = () => new Promise(r => setTimeout(r, 0));

describe('view', () => {
  test('draws pages when they enter the screen', async () => {
    const els = mountAll(20);
    expect(index.renderPage).not.toHaveBeenCalled();
    enter(els.slice(0, 3));
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(3);
    expect(els[0].querySelector('canvas')).not.toBeNull();
    expect(els[10].querySelector('canvas')).toBeNull();
    enter([els[10]]);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(4);
    expect(els[10].querySelector('canvas')).not.toBeNull();
  });

  test('a page that leaves or is not intersecting is not drawn', async () => {
    const [el] = mountAll(1);
    callback([{ target: el, isIntersecting: false }]);
    await settle();
    expect(index.renderPage).not.toHaveBeenCalled();
  });

  test('takes the proportions of the real page, turned ones swap', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    view.mountPage(a, page(0), 600);
    view.mountMini(b, page(0, 90));
    expect(a.style.aspectRatio.replace(/\s/g, '')).toBe('300/400');
    expect(b.style.aspectRatio.replace(/\s/g, '')).toBe('400/300');
    expect(a.classList.contains('pdfpage')).toBe(true);
    expect(b.classList.contains('pdfmini')).toBe(true);
  });

  test('reuses a drawn page of the same size', async () => {
    const [first] = mountAll(1);
    enter([first]);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(1);
    const again = document.createElement('div');
    document.body.appendChild(again);
    view.mountPage(again, page(0), 600);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(1);
    expect(again.querySelector('canvas')).not.toBeNull();
  });

  test('a thumbnail and a page are drawn at their own width', async () => {
    const big = document.createElement('div');
    const small = document.createElement('div');
    document.body.append(big, small);
    view.mountPage(big, page(0), 600);
    view.mountMini(small, page(0));
    enter([big, small]);
    await settle();
    expect(index.renderPage.mock.calls.map(c => c[1]).sort((x, y) => x - y)).toEqual([120, 600]);
  });

  test('a drawn page mounted again before it is in the document is drawn once it is', async () => {
    const [first] = mountAll(1);
    enter([first]);
    await settle();
    // render() builds the thumbnail, mounts it and only then appends it
    const again = document.createElement('div');
    view.mountPage(again, page(0), 600);
    document.body.appendChild(again);
    await settle();
    expect(again.querySelector('canvas')).not.toBeNull();
  });

  test('adds a selectable text layer with one span per text item', async () => {
    const [el] = mountAll(1);
    enter([el]);
    await settle();
    const spans = el.querySelectorAll('.pdftext span');
    expect(spans).toHaveLength(1);
    expect(spans[0].dataset.item).toBe('0');
    expect(spans[0].textContent).toBe('Nombre:');
    expect(spans[0].style.left).toMatch(/%$/);
  });

  test('placeText turns the box with the page', () => {
    const item = { x: 30, y: 300, w: 60, h: 10, size: 10 };
    const up = view.placeText(item, { w: 300, h: 400, rot: 0 });
    expect(up.left).toBeCloseTo(10);
    expect(up.rotate).toBe(0);
    const right = view.placeText(item, { w: 300, h: 400, rot: 90 });
    // sheet is 400 wide x 300 tall; the item centre (60, 95 from the top) maps to (400-95, 60)
    expect(right.left + right.width / 2).toBeCloseTo(((400 - 95 + 0) / 400) * 100 - 0, 0);
    expect(right.top + right.height / 2).toBeCloseTo((60 / 300) * 100, 0);
    expect(right.rotate).toBe(90);
  });
});

const NOTICE = 'No se ha podido mostrar esta página';
const mountOne = (n = 0, src = 's') => {
  const el = document.createElement('div');
  document.body.appendChild(el);
  view.mountPage(el, { id: `${src}:${n}`, src, n, rot: 0 }, 600);
  return el;
};

describe('view failures', () => {
  test('shows a notice and reports when a page cannot be drawn', async () => {
    const error = new Error('cannot draw');
    index.renderPage.mockRejectedValue(error);
    const [el] = mountAll(1);
    enter([el]);
    await settle();
    expect(el.querySelector('.pdffail')?.textContent).toBe(NOTICE);
    expect(el.querySelector('canvas')).toBeNull();
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError).toHaveBeenCalledWith(error);
  });

  test('keeps the drawn page and reports when the text layer fails', async () => {
    const error = new Error('no text');
    index.findPageText.mockRejectedValueOnce(error);
    const [el] = mountAll(1);
    enter([el]);
    await settle();
    expect(el.querySelector('canvas')).not.toBeNull();
    expect(el.querySelector('.pdffail')).toBeNull();
    expect(el.querySelector('.pdftext')).toBeNull();
    expect(sentry.captureError).toHaveBeenCalledWith(error);
  });

  test('the notice text has an English pair', () => {
    expect(PDF_EN[NOTICE]).toBeTruthy();
    expect(PDF_EN[NOTICE]).not.toBe(NOTICE);
  });

  test('several failed pages each show the notice and report once per document', async () => {
    index.renderPage.mockRejectedValue(new Error('bad'));
    const els = mountAll(3);
    enter(els);
    await settle();
    for (const el of els) expect(el.querySelector('.pdffail')).not.toBeNull();
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    const other = mountOne(0, 'other');
    enter([other]);
    await settle();
    expect(sentry.captureError).toHaveBeenCalledTimes(2);
  });

  test('a failed drawing is not cached: mounting the page again draws it again', async () => {
    index.renderPage.mockRejectedValueOnce(new Error('once'));
    const [first] = mountAll(1);
    enter([first]);
    await settle();
    expect(first.querySelector('.pdffail')).not.toBeNull();
    const again = mountOne(0);
    enter([again]);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(2);
    expect(again.querySelector('canvas')).not.toBeNull();
    expect(again.querySelector('.pdffail')).toBeNull();
  });

  test('a slot that left the document gets no notice, and the error is still reported', async () => {
    const error = new Error('late');
    index.renderPage.mockRejectedValue(error);
    const [el] = mountAll(1);
    enter([el]);
    el.remove();
    await settle();
    expect(el.querySelector('.pdffail')).toBeNull();
    expect(sentry.captureError).toHaveBeenCalledWith(error);
  });

  test('a cancelled pdf.js drawing is not reported', async () => {
    const cancelled = Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' });
    index.renderPage.mockRejectedValue(cancelled);
    const [el] = mountAll(1);
    enter([el]);
    el.remove();
    await settle();
    expect(sentry.captureError).not.toHaveBeenCalled();
  });

  test('a thumbnail that fails shows the notice and the other thumbnails still draw', async () => {
    index.renderPage.mockImplementation(async p => { if (p.n === 0) throw new Error('mini'); return { width: 10, height: 10 }; });
    const a = document.createElement('div');
    const b = document.createElement('div');
    document.body.append(a, b);
    view.mountMini(a, page(0));
    view.mountMini(b, page(1));
    enter([a, b]);
    await settle();
    expect(a.classList.contains('pdfmini')).toBe(true);
    expect(a.querySelector('.pdffail')?.textContent).toBe(NOTICE);
    expect(a.querySelector('canvas')).toBeNull();
    expect(b.querySelector('canvas')).not.toBeNull();
    expect(b.querySelector('.pdffail')).toBeNull();
  });
});

describe('view memory', () => {
  const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const drawInto = drawn => index.renderPage.mockImplementation(async () => {
    const canvas = canvasOf(2000, 2000);
    drawn.push(canvas);
    return canvas;
  });

  test('the cache frees the least recently used canvases past its budget', async () => {
    const drawn = [];
    drawInto(drawn);
    const els = mountAll(5); // 5 pages of 4 Mpx pass the 16.7 Mpx budget
    for (const el of els.slice(0, 4)) { enter([el]); await settle(); }
    const again = document.createElement('div');
    document.body.appendChild(again);
    view.mountPage(again, page(0), 600); // page 1 is used again, so page 2 is now the oldest
    await settle();
    enter([els[4]]);
    await settle();
    expect(drawn).toHaveLength(5);
    expect(drawn[1].width).toBe(0);
    expect(drawn[1].height).toBe(0);
    for (const k of [0, 2, 3, 4]) expect(drawn[k].width).toBe(2000);
    expect(view.MAX_CACHE_PIXELS).toBe(16_777_216);
  });

  test('a page whose canvas was freed is drawn again when it is mounted again', async () => {
    const drawn = [];
    drawInto(drawn);
    const els = mountAll(5);
    for (const el of els) { enter([el]); await settle(); }
    expect(drawn[0].width).toBe(0);
    const again = mountOne(0);
    enter([again]);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(6);
    expect(again.querySelector('canvas').width).toBe(2000);
  });

  test('painting a slot again frees the canvas it showed', async () => {
    const [el] = mountAll(1);
    enter([el]);
    await settle();
    const shown = el.querySelector('canvas');
    expect(shown.width).toBe(10);
    view.mountPage(el, page(0), 600);
    await settle();
    expect(shown.width).toBe(0);
    expect(el.querySelector('canvas')).not.toBe(shown);
  });

  test('closing a source frees its canvases', async () => {
    const drawn = [];
    drawInto(drawn);
    const [el] = mountAll(1);
    enter([el]);
    await settle();
    const closed = index.onPdfClosed.mock.calls.at(-1)[0];
    closed('other');
    expect(drawn[0].width).toBe(2000);
    closed('s');
    expect(drawn[0].width).toBe(0);
    const again = mountOne(0);
    enter([again]);
    await settle();
    expect(index.renderPage).toHaveBeenCalledTimes(2);
  });
});
