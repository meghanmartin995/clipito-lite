import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startClips } from './landing.js';

// landing.js despierta la API al cargarse: sin red en los tests.
vi.hoisted(() => vi.stubGlobal('fetch', async () => ({ status: 200 })));

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/* A stand-in for window: it keeps its listeners, runs animation frames by hand and records every animation. */
function fakeWin({ reduced = false } = {}) {
  const listeners = new Map();
  const win = {
    listeners,
    reduced,
    frames: [],
    cancelled: [],
    matchMedia: () => ({ matches: win.reduced }),
    getComputedStyle: () => ({ transform: 'none' }),
    requestAnimationFrame: (fn) => { win.frames.push(fn); return win.frames.length; },
    cancelAnimationFrame: (id) => { win.cancelled.push(id); },
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    emit: (type, props = {}) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, ...props }); },
    tick: () => { const fn = win.frames.pop(); if (fn) fn(); },
  };
  return win;
}

const animations = [];
let hostEl;

const rect = (l, t, w, h) => ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h, x: l, y: t });

/* The page with a host (a picture by default) drawn at 100,100 and 400 x 200; a pointer inside it lands on `stack`. */
function layout(hostSelector = '.mini.pic-fill', stackOf = (host) => [host.querySelector('.pp') ?? host, host]) {
  document.documentElement.className = '';
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  for (const clip of document.querySelectorAll('svg.clip')) clip.getBoundingClientRect = () => rect(10, 10, 31, 62);
  hostEl = document.querySelector(hostSelector);
  hostEl.getBoundingClientRect = () => rect(100, 100, 400, 200);
  document.elementsFromPoint = (x, y) => (x >= 100 && x <= 500 && y >= 100 && y <= 300 ? stackOf(hostEl) : [document.body]);
}

function arm(win, ...layoutArgs) {
  layout(...layoutArgs);
  const clip = document.querySelector('svg.clip');
  startClips(document, win);
  return clip;
}
const glideOf = () => animations.at(-1);
const rotationOf = (an) => Number(an.frames[1].transform.match(/rotate\((-?[\d.]+)deg\)/)[1]);
const down = (clip, x = 20, y = 20) => clip.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true }));

beforeEach(() => {
  animations.length = 0;
  Element.prototype.animate = function animate(frames, options) {
    const an = { el: this, frames, options, onfinish: null, cancel() {} };
    animations.push(an);
    return an;
  };
});
afterEach(() => { delete Element.prototype.animate; delete document.elementsFromPoint; });

describe('clips arrastrables', () => {
  it('arma cada clip y devuelve cuántos (tres)', () => {
    layout();
    expect(startClips(document, fakeWin())).toBe(document.querySelectorAll('svg.clip').length);
    expect(document.querySelectorAll('svg.clip').length).toBeGreaterThan(0);
  });

  it('un clip arrastrado se engancha a una imagen o vuelve a su sitio', () => {
    const win = fakeWin();
    const clip = arm(win);
    down(clip);
    expect(win.count()).toBe(3);
    win.emit('pointermove', { clientX: 21, clientY: 21 }); // dentro del umbral: no se levanta
    expect(clip.classList.contains('flying')).toBe(false);
    win.emit('pointermove', { clientX: 300, clientY: 150 }); // más de 4 px
    expect(clip.classList.contains('flying')).toBe(true);
    expect(clip.parentNode).toBe(document.body);
    expect(document.documentElement.classList.contains('clip-dragging')).toBe(true);
    win.tick();
    expect(hostEl.classList.contains('clip-target')).toBe(true); // el borde donde quedará
    expect(clip.style.transform).toMatch(/translate\(.*\) rotate\(.*\) scale\(/);

    win.emit('pointerup', { clientX: 300, clientY: 150 });
    expect(win.count()).toBe(0);
    expect(document.documentElement.classList.contains('clip-dragging')).toBe(false);
    expect(hostEl.classList.contains('clip-target')).toBe(false);
    const glide = animations.at(-1);
    expect(glide.options.duration).toBe(240);
    expect(glide.options.easing).toBe('cubic-bezier(.3,1.4,.5,1)');
    glide.onfinish();
    expect(clip.parentNode).toBe(hostEl);
    expect(clip.getAttribute('class')).toBe('clip');
    expect(clip.style.transform).toMatch(/^rotate\(/);
    expect(animations.some((a) => a.el === hostEl)).toBe(true); // el golpe en el borde

    // Otro arrastre, soltado fuera: vuelve a su sitio con su clase y su estilo de antes.
    down(clip, 20, 20);
    win.emit('pointermove', { clientX: 700, clientY: 700 });
    win.tick();
    win.emit('pointerup', { clientX: 700, clientY: 700 });
    expect(hostEl.classList.contains('clip-target')).toBe(false);
    const home = animations.at(-1);
    expect(home.options.duration).toBe(460);
    home.onfinish();
    expect(clip.getAttribute('class')).toBe('clip');
    expect(win.count()).toBe(0);
  });

  it('suelto fuera, el clip recupera su clase y su estilo originales', () => {
    const win = fakeWin();
    layout();
    const clip = document.querySelector('svg.clip');
    const parent = clip.parentNode;
    const cls = clip.getAttribute('class');
    const style = clip.getAttribute('style') || '';
    startClips(document, win);
    down(clip);
    win.emit('pointermove', { clientX: 900, clientY: 900 });
    win.tick();
    win.emit('pointerup', { clientX: 900, clientY: 900 });
    animations.at(-1).onfinish();
    expect(clip.parentNode).toBe(parent);
    expect(clip.getAttribute('class')).toBe(cls);
    expect(clip.getAttribute('style') || '').toBe(style);
  });

  it('un clic hace temblar el clip y soltar o cancelar quita los escuchadores', () => {
    const win = fakeWin();
    const clip = arm(win);
    const parent = clip.parentNode;
    down(clip);
    win.emit('pointerup', { clientX: 20, clientY: 20 });
    expect(win.count()).toBe(0);
    const shake = animations.at(-1);
    expect(shake.el).toBe(clip);
    expect(shake.options.duration).toBe(620);
    expect(clip.parentNode).toBe(parent);
    expect(clip.classList.contains('flying')).toBe(false);

    // Tras soltar, mover el puntero ya no lo mueve.
    const before = clip.getAttribute('style');
    win.emit('pointermove', { clientX: 400, clientY: 400 });
    expect(clip.getAttribute('style')).toBe(before);
    expect(clip.classList.contains('flying')).toBe(false);

    // Cancelación a medio arrastre: vuelve a su sitio y no queda ningún escuchador.
    down(clip);
    win.emit('pointermove', { clientX: 300, clientY: 150 });
    win.tick();
    win.emit('pointercancel', {});
    expect(win.count()).toBe(0);
    expect(hostEl.classList.contains('clip-target')).toBe(false);
    expect(win.cancelled.length).toBeGreaterThan(0);
    expect(animations.at(-1).options.duration).toBe(460); // vuelve, no se engancha
    animations.at(-1).onfinish();
    expect(clip.parentNode).toBe(parent);
    win.emit('pointermove', { clientX: 10, clientY: 10 });
    expect(clip.classList.contains('flying')).toBe(false);
  });

  it('un clic con el botón derecho no hace nada', () => {
    const win = fakeWin();
    const clip = arm(win);
    clip.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 20, button: 2, bubbles: true }));
    expect(win.count()).toBe(0);
  });

  it('con movimiento reducido el clip se mueve sin animaciones', () => {
    const win = fakeWin({ reduced: true });
    const clip = arm(win);
    down(clip);
    win.emit('pointermove', { clientX: 300, clientY: 150 });
    win.tick();
    expect(clip.style.transform).toMatch(/scale\(1\)/); // sin escala al levantar
    expect(clip.style.transform).toMatch(/rotate\(0deg\)/); // sin balanceo
    win.emit('pointerup', { clientX: 300, clientY: 150 });
    const glide = animations.at(-1);
    expect(glide.options.duration).toBe(1);
    glide.onfinish();
    expect(clip.parentNode).toBe(hostEl);
    expect(animations.every((a) => a.options.duration <= 1)).toBe(true);
    expect(animations.some((a) => a.el === hostEl)).toBe(false); // sin golpe

    // Soltado fuera: vuelve al instante.
    down(clip);
    win.emit('pointermove', { clientX: 900, clientY: 900 });
    win.tick();
    win.emit('pointerup', { clientX: 900, clientY: 900 });
    expect(animations.at(-1).options.duration).toBe(1);

    // Un clic no hace temblar.
    const n = animations.length;
    down(clip);
    win.emit('pointerup', { clientX: 20, clientY: 20 });
    expect(animations.length).toBe(n);
  });

  it('se engancha a una imagen, a una tarjeta o a una hoja', () => {
    const targets = [
      ['.mini.pic-scan', 'una imagen'],
      ['.plan-free', 'una tarjeta'],
      ['#faq', 'una hoja'],
      ['.leaf-close', 'la hoja de cierre'],
    ];
    for (const [selector, what] of targets) {
      const win = fakeWin();
      const clip = arm(win, selector, (host) => [host.firstElementChild ?? host, host, document.body]);
      animations.length = 0;
      down(clip);
      win.emit('pointermove', { clientX: 300, clientY: 150 });
      win.tick();
      expect(hostEl.classList.contains('clip-target'), what).toBe(true);
      win.emit('pointerup', { clientX: 300, clientY: 150 });
      expect(glideOf().options.duration, what).toBe(240);
      glideOf().onfinish();
      expect(clip.parentNode, what).toBe(hostEl);
      expect(clip.getAttribute('class'), what).toBe('clip');
      expect(hostEl.classList.contains('clip-target'), what).toBe(false);
      expect(win.count()).toBe(0);
    }
  });

  it('se engancha al borde más cercano del destino, con el giro de ese borde', () => {
    const edges = [
      [300, 110, 'arriba', 0],
      [300, 290, 'abajo', 180],
      [110, 200, 'izquierda', -90],
      [490, 200, 'derecha', 90],
    ];
    for (const [x, y, name, rot] of edges) {
      const win = fakeWin();
      const clip = arm(win);
      animations.length = 0;
      down(clip);
      win.emit('pointermove', { clientX: x, clientY: y });
      win.tick();
      win.emit('pointerup', { clientX: x, clientY: y });
      // El giro del borde, con una sacudida de hasta 6 grados.
      expect(Math.abs(rotationOf(glideOf()) - rot), name).toBeLessThanOrEqual(6);
      glideOf().onfinish();
      expect(clip.parentNode, name).toBe(hostEl);
      expect(Math.abs(Number(clip.style.transform.match(/rotate\((-?[\d.]+)deg\)/)[1]) - rot), name).toBeLessThanOrEqual(6);
      // A un tercio del clip sobre el borde, no en el centro de la imagen.
      const left = parseFloat(clip.style.left);
      const top = parseFloat(clip.style.top);
      if (name === 'arriba') expect(top).toBeLessThan(0);
      if (name === 'izquierda') expect(left).toBeLessThan(0);
      if (name === 'abajo') expect(top).toBeGreaterThan(150);
      if (name === 'derecha') expect(left).toBeGreaterThan(350);
    }
  });

  it('nunca se engancha a la demo, ni siquiera dentro de la hoja del hero', () => {
    const win = fakeWin();
    const clip = arm(win, '#overview', () => [document.getElementById('paper'), document.getElementById('stage'), document.getElementById('demo'), document.getElementById('overview'), document.body]);
    expect(document.getElementById('overview').matches('section.leaf')).toBe(true);
    const parent = clip.parentNode;
    animations.length = 0;
    down(clip);
    win.emit('pointermove', { clientX: 300, clientY: 150 });
    win.tick();
    expect(hostEl.classList.contains('clip-target')).toBe(false);
    expect(document.querySelector('.clip-target')).toBeNull();
    win.emit('pointerup', { clientX: 300, clientY: 150 });
    expect(glideOf().options.duration).toBe(460); // vuelve a su sitio
    glideOf().onfinish();
    expect(clip.parentNode).toBe(parent);
    expect(clip.closest('#demo')).toBeNull();

    // La misma hoja, fuera de la demo, sí es destino.
    const win2 = fakeWin();
    const clip2 = arm(win2, '#overview', () => [document.querySelector('h1'), document.getElementById('overview'), document.body]);
    animations.length = 0;
    down(clip2);
    win2.emit('pointermove', { clientX: 300, clientY: 150 });
    win2.tick();
    expect(hostEl.classList.contains('clip-target')).toBe(true);
    win2.emit('pointerup', { clientX: 300, clientY: 150 });
    glideOf().onfinish();
    expect(clip2.parentNode).toBe(hostEl);
  });

  it('no hay clips dentro de la demo y los destinos de la tabla existen', () => {
    layout();
    expect(document.querySelectorAll('#demo svg.clip').length).toBe(0);
    for (const sel of ['.tile .mini', '.plan', 'section.leaf']) expect(document.querySelectorAll(sel).length, sel).toBeGreaterThan(0);
    // La caja de privacidad se quitó: ya no es destino.
    expect(document.querySelectorAll('.priv').length).toBe(0);
    expect(document.querySelectorAll('.tile .mini').length).toBe(6);
    expect(document.querySelectorAll('.plan').length).toBe(2);
    expect(document.querySelectorAll('svg.clip').length).toBe(3);
  });

  it('si algo falla, startClips avisa por consola y no rompe la página', () => {
    layout();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => startClips(document, { matchMedia: () => ({ matches: false }) })).not.toThrow();
    const broken = { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({}) };
    Object.defineProperty(broken, 'x', { get() { throw new Error('x'); } });
    expect(() => startClips({ querySelectorAll: () => [{ addEventListener() { throw new Error('boom'); } }] }, broken)).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('los clips son decorativos, no se enfocan y se cogen con el dedo', () => {
    layout();
    const clips = [...document.querySelectorAll('svg.clip')];
    expect(clips.length).toBeGreaterThanOrEqual(2);
    for (const clip of clips) {
      expect(clip.getAttribute('aria-hidden')).toBe('true');
      expect(clip.getAttribute('focusable')).toBe('false');
      expect(clip.hasAttribute('tabindex')).toBe(false);
      expect(clip.closest('a, button')).toBeNull();
      expect(clip.querySelector('[tabindex], a, button')).toBeNull();
    }
    const rule = (sel) => css.match(new RegExp(`(?:^|\\})\\s*${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    const base = rule('.clip');
    expect(base).toMatch(/touch-action:\s*none/);
    expect(base).toMatch(/cursor:\s*grab/);
    expect(base).not.toMatch(/pointer-events:\s*none/);
    expect(rule('.clip.flying')).toMatch(/cursor:\s*grabbing/);
    expect(rule('.clip-target')).toMatch(/box-shadow:\s*0 0 0 1\.5px/); // marca el destino con un anillo
  });
});
