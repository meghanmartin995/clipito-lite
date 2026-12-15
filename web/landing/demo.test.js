import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLang } from './landing.js';
import { startDemo } from './demo.js';
import { STRINGS } from './strings.js';

// landing.js despierta la API al cargarse: sin red en los tests.
vi.hoisted(() => vi.stubGlobal('fetch', async () => ({ status: 200 })));

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const $ = (id) => document.getElementById(id);
const steps = () => [...document.querySelectorAll('.step')];
const selected = () => steps().findIndex((s) => s.getAttribute('aria-selected') === 'true');
const shown = () => [...document.querySelectorAll('.ins-v.on')].map((v) => v.id);
const FIELDS = { 'f-name': 'Ana Pérez Gil', 'f-dni': '87654321X', 'f-addr': 'Calle del Olmo 14, Valladolid', 'f-mail': 'ana.perez@example.com' };
const END = [
  { ins: 'ins-data', check: () => Object.entries(FIELDS).forEach(([id, v]) => expect($(id).textContent).toBe(v)) },
  { ins: 'ins-ask', check: () => { expect($('aska').classList.contains('show')).toBe(true); expect($('askt').textContent).toBe(STRINGS.es.dCmd); expect($('hl').style.backgroundSize).toBe('100% 100%'); } },
  { ins: 'ins-sign', check: () => { expect($('sigbadge').classList.contains('show')).toBe(true); expect($('sigbox').classList.contains('ask')).toBe(false); expect($('sigpath').style.strokeDashoffset).toBe('0'); } },
  { ins: 'ins-status', check: () => {
    expect($('toast').classList.contains('show')).toBe(true);
    expect($('sheet').classList.contains('on')).toBe(false);
    expect($('tl1').classList.contains('on') && $('tl2').classList.contains('on')).toBe(true);
    expect($('rec').classList.contains('show')).toBe(true);
    expect($('st-t').dataset.k).toBe('signed');
    expect($('tb-send-l').textContent).toBe(STRINGS.es.dSendDone);
    expect($('sigbox2').classList.contains('signed')).toBe(true);
  } },
];

/* A stand-in for window: fake timers, a manual IntersectionObserver and a media query that can be switched. */
function fakeWin({ reduced = false, io = true } = {}) {
  const win = {
    reduced,
    observers: [],
    matchMedia: () => ({ matches: win.reduced }),
    setTimeout: (...a) => setTimeout(...a),
    clearTimeout: (...a) => clearTimeout(...a),
    setInterval: (...a) => setInterval(...a),
    clearInterval: (...a) => clearInterval(...a),
    requestAnimationFrame: (fn) => setTimeout(() => fn(performance.now()), 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
    performance,
    AbortController,
    addEventListener() {},
    innerHeight: 900,
  };
  if (io) {
    win.IntersectionObserver = class {
      constructor(fn) { this.fn = fn; win.observers.push(this); }
      observe(el) { this.el = el; }
    };
  }
  win.see = (on) => win.observers[0].fn([{ isIntersecting: on }]);
  return win;
}

function load() {
  document.documentElement.removeAttribute('lang');
  document.documentElement.className = '';
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  // jsdom has no layout: the highlighted clause measures as two lines, and the paths have a length.
  const rect = (x, y, w, h) => ({ x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h });
  $('hl').getClientRects = () => [rect(60, 300, 400, 16), rect(60, 320, 200, 16)];
  for (const id of ['sigpath', 'sigline']) {
    $(id).getTotalLength = () => 200;
    $(id).getPointAtLength = (n) => ({ x: n / 2, y: 20 });
  }
  $('demo').getBoundingClientRect = () => rect(0, 0, 540, 330);
  $('demo').clientWidth;
}

const run = (ms) => vi.advanceTimersByTimeAsync(ms);

/* Each demo listens to the document; take those listeners off after every test so one demo does not wake another. */
const listeners = [];
const add = document.addEventListener.bind(document);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  document.addEventListener = (type, fn, opts) => { listeners.push([type, fn]); add(type, fn, opts); };
  load();
});
afterEach(() => {
  for (const [type, fn] of listeners.splice(0)) document.removeEventListener(type, fn);
  document.addEventListener = add;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('demo del hero', () => {
  it('la demo recorre los cuatro pasos y una pestaña salta a su paso', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    expect(demo).toBeTruthy();
    expect(win.observers.length).toBe(1);
    expect(win.observers[0].el).toBe($('demo'));
    // Antes de verse, está parada en el primer paso.
    expect(selected()).toBe(0);
    expect(vi.getTimerCount()).toBeGreaterThan(0); // solo el vigilante de respaldo
    win.see(true);
    const order = [selected()];
    for (let t = 0; t < 40000; t += 250) {
      await run(250);
      if (selected() !== order.at(-1)) order.push(selected());
      if (order.length === 4) break;
    }
    expect(order).toEqual([0, 1, 2, 3]);
    // El paso que suena es el que está marcado.
    expect(steps().map((s) => s.classList.contains('on'))).toEqual([false, false, false, true]);
    // Cada paso deja su panel: al llegar al último, los datos ya están en el papel y la firma puesta.
    for (const [id, value] of Object.entries(FIELDS)) expect($(id).textContent).toBe(value);
    expect($('sigbadge').classList.contains('show')).toBe(true);
    // El aviso «Descargado» sale cerca de los 9,6 s del paso (el nombre se teclea con retardos al azar): se espera a que salga, sin atar la prueba a un instante.
    for (let t = 0; t < 12000 && !$('toast').classList.contains('show'); t += 50) await run(50);
    expect(shown()).toEqual(['ins-status']);
    expect($('toast').classList.contains('show')).toBe(true);

    // Una pestaña pulsada pasa a ser la seleccionada y la demo salta a su paso.
    steps()[1].click();
    expect(selected()).toBe(1);
    expect(steps().map((s) => s.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false', 'false']);
    expect(steps()[0].querySelector('.bar i').style.width).toBe('100%'); // los pasos de antes, llenos
    expect(steps()[2].querySelector('.bar i').style.width).toBe('0%');
    expect($('toast').classList.contains('show')).toBe(false);
    for (const [id, value] of Object.entries(FIELDS)) expect($(id).textContent, id).toBe(value); // el paso 1 ya está hecho
    expect($('sigbadge').classList.contains('show')).toBe(false);
    await run(1500);
    expect(shown()).toEqual(['ins-ask']);
    steps()[3].click();
    expect(selected()).toBe(3);
    expect($('sigbadge').classList.contains('show')).toBe(true); // el firmado de antes ya está
    expect(shown()).toEqual(['ins-sign']);
    await run(6000);
    expect(shown()).toEqual(['ins-status']);
    demo.stop();
  });

  it('el cuarto paso abre la ventana Enviar, espera a Laura, recibe su firma con el registro y acaba con Descargado', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    steps()[3].click();
    expect(selected()).toBe(3);
    expect($('tb-send-l').textContent).toBe(STRINGS.es.dBtnSend);
    const seen = { sheet: false, typed: '', wait: false, signedChip: false, rec: false, toast: false };
    const order = [];
    for (let t = 0; t < 14000; t += 100) {
      await run(100);
      if ($('sheet').classList.contains('on')) { seen.sheet = true; seen.typed = $('sheet-name').textContent; }
      if ($('tb-send-l').textContent === STRINGS.es.dSendWait && !seen.wait) { seen.wait = true; order.push('wait'); }
      if ($('st-t').dataset.k === 'signed' && !seen.signedChip) { seen.signedChip = true; order.push('signed'); }
      if ($('rec').classList.contains('show') && !seen.rec) { seen.rec = true; order.push('rec'); }
      if ($('toast').classList.contains('show') && !seen.toast) { seen.toast = true; order.push('toast'); }
    }
    expect(seen.sheet).toBe(true);
    expect(seen.typed).toBe('Laura');
    expect(order).toEqual(['wait', 'signed', 'rec', 'toast']);
    expect(document.querySelectorAll('#ins-status .tl li.on').length).toBe(2);
    expect($('toast').textContent).toContain(STRINGS.es.dDone);
    expect($('toast-open').textContent.trim()).toBe(STRINGS.es.dOpen);
    demo.stop();
  });

  it('el cursor recorre la demo con las herramientas de cada escena', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    expect($('cursor').classList.contains('on')).toBe(true);
    const tools = new Set();
    for (let t = 0; t < 26000; t += 100) {
      await run(100);
      tools.add($('cursor').dataset.tool ?? '');
    }
    expect([...tools].filter(Boolean).sort()).toEqual(['hl', 'ibeam', 'pen']);
    expect($('cursor').style.transform).toMatch(/translate\(/);
    demo.stop();
  });

  it('el idioma no se pierde: la demo toma los textos del idioma de la página', async () => {
    applyLang(document, 'en');
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    steps()[1].click();
    await run(4500);
    expect($('askt').textContent.length).toBeGreaterThan(0);
    expect(STRINGS.en.dCmd).toBe($('askt').textContent.slice(0, STRINGS.en.dCmd.length));
    expect(STRINGS.en.dCmd).not.toBe(STRINGS.es.dCmd);
    demo.stop();
  });

  it('con movimiento reducido no hay cursor ni autoplay: cada pestaña muestra el final de su paso', async () => {
    const win = fakeWin({ reduced: true });
    const demo = startDemo(document, win);
    expect(win.observers.length).toBe(0); // nada que vigilar ni arrancar
    expect(vi.getTimerCount()).toBe(0);
    expect($('cursor').classList.contains('on')).toBe(false);
    // Empieza en el último paso y no se mueve con el tiempo.
    expect(selected()).toBe(3);
    const before = document.body.innerHTML;
    await run(30000);
    expect(document.body.innerHTML).toBe(before);
    expect(vi.getTimerCount()).toBe(0);
    steps().forEach((s, i) => {
      s.click();
      expect(selected(), `paso ${i}`).toBe(i);
      expect(shown(), `paso ${i}`).toEqual([END[i].ins]);
      END[i].check();
      expect($('cursor').classList.contains('on'), `paso ${i}`).toBe(false);
      expect(steps()[i].querySelector('.bar i').style.width).toBe('100%');
      expect(vi.getTimerCount()).toBe(0);
    });
    // El paso 0 deja los datos escritos en el papel; el último, todo hecho.
    steps()[3].click();
    for (const [id, value] of Object.entries(FIELDS)) expect($(id).textContent).toBe(value);
    expect($('sigbadge').classList.contains('show')).toBe(true);
    demo.stop();
  });

  it('sin IntersectionObserver tampoco hay autoplay ni se oculta nada', async () => {
    const win = fakeWin({ io: false });
    expect(startDemo(document, win)).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);
    expect($('cursor').classList.contains('on')).toBe(false);
    expect(selected()).toBe(3);
    expect(shown()).toEqual(['ins-status']);
    steps()[0].click();
    expect($('f-name').textContent).toBe(FIELDS['f-name']);
    expect(document.getElementById('stage').classList.contains('instant')).toBe(false);
  });

  it('si la demo sale de pantalla se para y al volver sigue donde estaba', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    await run(9000); // dentro del paso 2 (pide)
    const at = selected();
    expect(at).toBe(1);
    // Fuera de pantalla: el observador lo dice y el vigilante de respaldo también.
    const away = () => ({ top: -2000, bottom: -1000, left: 0, right: 500, width: 500, height: 400 });
    $('demo').getBoundingClientRect = away;
    win.see(false);
    const snapshot = document.body.innerHTML;
    await run(20000);
    expect(document.body.innerHTML).toBe(snapshot); // parada: nada cambia
    win.see(true);
    expect(selected()).toBe(at); // sigue en su paso
    await run(500);
    expect(shown()).toEqual(['ins-ask']);
    // Un informe de salida seguido de otro de entrada en la misma tanda: cuenta el último.
    win.observers[0].fn([{ isIntersecting: false }, { isIntersecting: true }]);
    await run(2000);
    expect(selected()).toBeGreaterThanOrEqual(at);
    demo.stop();
  });

  it('si se para estando en pantalla, vuelve a arrancar', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    await run(500);
    // La pestaña se oculta y se vuelve a mostrar con la demo a la vista.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    const snapshot = document.body.innerHTML;
    await run(5000);
    expect(document.body.innerHTML).toBe(snapshot);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await run(1500);
    expect($('cursor').style.transform).toMatch(/translate\(/);
    expect(shown().length).toBe(1);
    // El vigilante de respaldo reanuda una demo detenida que sigue a la vista.
    $('demo').getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 500, width: 500, height: 400 });
    demo.stop(); // para el reproductor y el vigilante
    await run(10);
    expect(vi.getTimerCount()).toBe(0);
    delete document.hidden;
  });

  it('el vigilante de respaldo reanuda una demo parada que sigue a la vista', async () => {
    const win = fakeWin();
    const demo = startDemo(document, win);
    $('demo').getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 500, width: 500, height: 400 });
    const before = $('cursor').style.transform;
    await run(3100); // sin informe del observador, pero a la vista
    await run(1500);
    expect($('cursor').style.transform).not.toBe(before);
    demo.stop();
  });

  it('si algo falla, startDemo avisa por consola y no rompe la página', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    $('hl').getClientRects = () => { throw new Error('sin medidas'); };
    const win = fakeWin();
    const demo = startDemo(document, win);
    win.see(true);
    steps()[1].click();
    await run(4000);
    expect(warn).toHaveBeenCalledWith('demo', expect.any(Error));
    // Las pestañas siguen respondiendo.
    steps()[3].click();
    expect(selected()).toBe(3);
    // Sin sus elementos, ni arranca ni lanza.
    document.body.innerHTML = '<p>sin demo</p>';
    expect(startDemo(document, fakeWin())).toBe(false);
    demo.stop();
  });

  it('las escenas no escriben HTML: solo texto y clases', () => {
    const src = readFileSync(resolve(__dirname, 'demo.js'), 'utf8');
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(/);
  });
});
