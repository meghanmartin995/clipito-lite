import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('./index.js', () => ({
  pageSize: vi.fn(page => (page.rot % 180 ? { w: 400, h: 300 } : { w: 300, h: 400 })),
  renderPage: vi.fn(async () => ({ width: 10, height: 10 })),
}));

let view;
let index;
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
  index.renderPage.mockClear();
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
});
