import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { animate, drawSignature, fillIn, glow, prefersReducedMotion, scrollBehavior, sweepPage } from './index.js';

const reduce = on => vi.stubGlobal('matchMedia', query => ({ matches: on && query.includes('prefers-reduced-motion'), media: query }));
const el = (tag = 'div') => document.body.appendChild(document.createElement(tag));
const end = (target, type = 'animationend') => target.dispatchEvent(new Event(type));

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  Element.prototype.animate = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete Element.prototype.animate;
});

describe('sweepPage', () => {
  test('sweepPage añade una capa sin eventos y la retira al terminar', () => {
    const sheet = el();
    sweepPage(sheet);
    const layer = sheet.querySelector(':scope > .mo-sweep');
    expect(layer).not.toBeNull();
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(readFileSync(resolve(__dirname, 'motion.css'), 'utf8')).toMatch(/\.mo-sweep\s*\{[^}]*pointer-events:\s*none/);
    end(layer);
    expect(sheet.querySelector('.mo-sweep')).toBeNull();
  });

  test('repetir sobre el mismo elemento no acumula capas', () => {
    const sheet = el();
    sweepPage(sheet);
    sweepPage(sheet);
    expect(sheet.querySelectorAll('.mo-sweep')).toHaveLength(1);
    const a = el();
    glow(a); glow(a);
    expect(a.className).toBe('mo-glow');
    fillIn(a); fillIn(a);
    expect(a.className).toBe('mo-glow mo-fill');
  });

  test('el temporizador de respaldo limpia sin animationend', () => {
    const sheet = el();
    sweepPage(sheet);
    vi.advanceTimersByTime(899);
    expect(sheet.querySelector('.mo-sweep')).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(sheet.querySelector('.mo-sweep')).toBeNull();
    const g = el(), f = el();
    glow(g); fillIn(f);
    vi.advanceTimersByTime(700);
    expect(g.classList.contains('mo-glow')).toBe(false);
    expect(f.classList.contains('mo-fill')).toBe(false);
    expect(f.style.animationDelay).toBe('');
  });

  test('la luz usa una curva suave', () => {
    const css = readFileSync(resolve(__dirname, 'motion.css'), 'utf8');
    const rule = css.match(/\.mo-sweep::before\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rule).toContain('cubic-bezier(.4,0,.2,1)');
    expect(rule).not.toContain('--ease-out');
    expect(Number(rule.match(/(\d+)ms/)?.[1])).toBeLessThan(1000);
    const frames = css.match(/@keyframes mo-sweep[^\n]*/)?.[0] ?? '';
    expect(frames).toMatch(/15%\s*\{\s*opacity:\s*1/);
    expect(frames).toMatch(/80%\s*\{\s*opacity:\s*1/);
  });

  test('un animationend de un hijo no retira la capa', () => {
    const sheet = el();
    sweepPage(sheet);
    const layer = sheet.querySelector('.mo-sweep');
    const child = layer.appendChild(document.createElement('i'));
    child.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(sheet.querySelector('.mo-sweep')).not.toBeNull();
  });
});

describe('fillIn', () => {
  test('fillIn escalona los retardos de 80 ms y limpia al terminar', () => {
    const list = [el(), el(), el()];
    fillIn(list);
    expect(list.map(e => e.style.animationDelay)).toEqual(['0ms', '80ms', '160ms']);
    expect(list.every(e => e.classList.contains('mo-fill'))).toBe(true);
    list.forEach(e => end(e));
    for (const e of list) {
      expect(e.classList.contains('mo-fill')).toBe(false);
      expect(e.style.animationDelay).toBe('');
    }
  });

  test('acepta un NodeList y un paso propio', () => {
    for (let i = 0; i < 2; i++) el().className = 'x';
    const nodes = document.querySelectorAll('.x');
    fillIn(nodes, { step: 50 });
    expect([...nodes].map(e => e.style.animationDelay)).toEqual(['0ms', '50ms']);
  });

  test('un animationend de un hijo no limpia el elemento', () => {
    const a = el();
    fillIn(a);
    a.appendChild(document.createElement('i')).dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(a.classList.contains('mo-fill')).toBe(true);
  });
});

describe('drawSignature', () => {
  test('drawSignature anima clip-path de izquierda a derecha en 400 ms', () => {
    const sig = el();
    drawSignature(sig);
    expect(Element.prototype.animate).toHaveBeenCalledTimes(1);
    const [frames, options] = Element.prototype.animate.mock.calls[0];
    expect(frames).toEqual([{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% 0 -20% 0)' }]);
    expect(options.duration).toBe(400);
    expect(options.easing).toBeTruthy();
    expect(sig.style.animation).toBe('none');
  });

  test('devuelve una animación inline no vacía a su valor', () => {
    const sig = el();
    sig.style.animation = 'x 1s';
    drawSignature(sig);
    expect(sig.style.animation).toBe('none');
    vi.advanceTimersByTime(400);
    expect(sig.style.animation).toContain('x');
  });
});

describe('glow', () => {
  test('glow pone y limpia el brillo', () => {
    const a = el();
    glow(a);
    expect(a.classList.contains('mo-glow')).toBe(true);
    end(a);
    expect(a.classList.contains('mo-glow')).toBe(false);
  });
});

describe('animate', () => {
  test('llama a Element.animate con los argumentos', () => {
    const a = el();
    animate(a, [{ opacity: 0 }], { duration: 10 });
    expect(Element.prototype.animate).toHaveBeenCalledWith([{ opacity: 0 }], { duration: 10 });
  });
});

describe('reducir movimiento', () => {
  test('con reducir movimiento ninguna función hace nada', () => {
    reduce(true);
    const sheet = el(), a = el(), b = el(), c = el(), d = el();
    sweepPage(sheet); fillIn(a); glow(b); drawSignature(c); animate(d, [], {});
    expect(sheet.querySelector('.mo-sweep')).toBeNull();
    expect(a.className + b.className).toBe('');
    expect(a.style.animationDelay).toBe('');
    expect(c.style.animation).toBe('');
    expect(Element.prototype.animate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('la preferencia se consulta en cada llamada', () => {
    const a = el();
    reduce(true);
    glow(a);
    expect(a.className).toBe('');
    reduce(false);
    glow(a);
    expect(a.className).toBe('mo-glow');
    expect(prefersReducedMotion()).toBe(false);
    reduce(true);
    expect(prefersReducedMotion()).toBe(true);
  });

  test('scrollBehavior: instantáneo con reducir movimiento, suave sin él, preguntado en cada llamada', () => {
    reduce(true);
    expect(scrollBehavior()).toBe('auto');
    reduce(false);
    expect(scrollBehavior()).toBe('smooth');
    vi.stubGlobal('matchMedia', undefined);
    expect(scrollBehavior()).toBe('smooth');
  });

  test('ningún módulo fija un desplazamiento suave: todos pasan por scrollBehavior', () => {
    const files = ['prototype/app.js', 'fill/index.js', 'fill/view.js', 'sign/index.js', 'send/signer-view.js'];
    for (const file of files) {
      const src = readFileSync(resolve(__dirname, '..', file), 'utf8');
      expect(src, file).not.toMatch(/behavior:\s*['"]smooth['"]/);
      expect(src, file).toMatch(/scrollBehavior\(\)/);
    }
  });

  test('sin matchMedia se trata como sin reducir movimiento', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(prefersReducedMotion()).toBe(false);
    const a = el();
    expect(() => glow(a)).not.toThrow();
    expect(a.className).toBe('mo-glow');
  });

  test('motion.css anula animaciones con reducir movimiento', () => {
    const css = readFileSync(resolve(__dirname, 'motion.css'), 'utf8');
    const block = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*)\}/)?.[1] ?? '';
    expect(block).toMatch(/animation:\s*none/);
    expect(block).toMatch(/transition:\s*none/);
  });

  test('motion.css no declara colores propios', () => {
    const css = readFileSync(resolve(__dirname, 'motion.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe('robustez', () => {
  test('las funciones devuelven undefined', () => {
    const a = el();
    expect(sweepPage(a)).toBeUndefined();
    expect(fillIn(a)).toBeUndefined();
    expect(drawSignature(a)).toBeUndefined();
    expect(glow(a)).toBeUndefined();
    expect(animate(a, [], {})).toBeUndefined();
  });

  test('lista vacía o null no hace nada', () => {
    for (const fn of [sweepPage, fillIn, drawSignature, glow]) {
      for (const v of [null, undefined, [], document.querySelectorAll('.nada')]) expect(() => fn(v)).not.toThrow();
    }
    expect(() => animate(null, [], {})).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('un elemento fuera del documento se ignora', () => {
    const lost = document.createElement('div');
    glow(lost); fillIn(lost); sweepPage(lost); drawSignature(lost);
    expect(lost.className).toBe('');
    expect(lost.querySelector('.mo-sweep')).toBeNull();
    expect(Element.prototype.animate).not.toHaveBeenCalled();
  });

  test('si el elemento se sustituye, el temporizador no lanza ni toca el nuevo', () => {
    const host = el();
    const old = host.appendChild(document.createElement('span'));
    glow(old);
    sweepPage(host);
    const fresh = document.createElement('span');
    old.replaceWith(fresh);
    host.innerHTML = '';
    expect(() => vi.advanceTimersByTime(2000)).not.toThrow();
    expect(fresh.className).toBe('');
  });

  test('sin Element.animate no lanza', () => {
    delete Element.prototype.animate;
    const a = el();
    expect(() => { drawSignature(a); animate(a, [], {}); }).not.toThrow();
    expect(a.style.animation).toBe('');
    expect(() => { glow(a); fillIn(a); sweepPage(a); }).not.toThrow();
  });
});
