/* The signature of who signs on a computer (/firmar/ on a desktop): the tabs Dibujar (mouse or trackpad, smoothed strokes) and
   Escribir (her name in the handwritten font of the app). Both give a PNG cut to the ink. Presentation (canvas). */
import { inkBounds } from './service.js';

const INK = '#1f2a6b';
const HAND = '"Allura", "Snell Roundhand", "Segoe Script", cursive';
const LINE_WIDTH = 2.4;
const TYPED_PX = 120; // size of the typed name in the PNG
const MAX_NAME = 80;

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* The bytes of what a canvas shows, cut to its ink with a margin; null without ink. Without pixel access (tests) the whole canvas. */
function croppedPng(canvas, margin) {
  const ctx = canvas.getContext?.('2d');
  let source = canvas;
  const data = ctx?.getImageData?.(0, 0, canvas.width, canvas.height)?.data;
  if (data) {
    const box = inkBounds(data, canvas.width, canvas.height, Math.round(margin));
    if (!box) return null;
    source = document.createElement('canvas');
    source.width = box.w;
    source.height = box.h;
    source.getContext('2d').drawImage(canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
  }
  const text = atob(source.toDataURL('image/png').split(',')[1]);
  return Uint8Array.from(text, c => c.charCodeAt(0));
}

/* Strokes drawn with a pointer through the midpoints of its moves (quadratic curves), so a mouse or a trackpad draws smooth lines.
   The strokes are kept in CSS pixels and drawn again when the pad changes size. */
function createDeskPad(root, { onInk, onClear, label }) {
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext?.('2d');
  const strokes = [];
  let current = null;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'padclear';
  clear.textContent = label;
  clear.hidden = true;
  root.appendChild(clear);

  const style = () => {
    ctx.lineWidth = LINE_WIDTH;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.fillStyle = INK;
  };
  const drawStroke = points => {
    if (!ctx || !points.length) return;
    if (points.length === 1) { // a dot
      ctx.beginPath();
      ctx.arc(points[0][0], points[0][1], LINE_WIDTH / 2, 0, Math.PI * 2);
      ctx.fill?.();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i];
      const [nx, ny] = points[i + 1];
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    ctx.lineTo(...points[points.length - 1]);
    ctx.stroke();
  };
  const redraw = () => {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach(drawStroke);
  };
  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !ctx) return;
    const d = globalThis.devicePixelRatio || 1;
    canvas.width = r.width * d;
    canvas.height = r.height * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    style();
    redraw();
  };
  const at = e => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  canvas.addEventListener('pointerdown', e => {
    if (!ctx || (e.button !== undefined && e.button > 0)) return;
    if (canvas.width < 10) size();
    e.preventDefault?.();
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* the pointer is gone: the stroke goes on without capture */ }
    current = [at(e)];
    strokes.push(current);
    drawStroke(current);
    if (strokes.length === 1) { clear.hidden = false; onInk(); }
  });
  canvas.addEventListener('pointermove', e => {
    if (!current || !ctx) return;
    const point = at(e);
    const last = current[current.length - 1];
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < 1.5) return;
    current.push(point);
    // the stroke is drawn again from its start so the curve through the midpoints stays smooth while it grows
    redraw();
  });
  const up = () => { current = null; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => size()).observe(canvas);

  const api = {
    size,
    clear() {
      strokes.length = 0;
      current = null;
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      clear.hidden = true;
      const hint = root.querySelector('.hint');
      if (hint) hint.hidden = false;
    },
    get inked() { return strokes.length > 0; },
    png() {
      if (!strokes.length) return null;
      return croppedPng(canvas, 8 * (globalThis.devicePixelRatio || 1));
    },
  };
  clear.onclick = e => { e.stopPropagation(); api.clear(); onClear(); canvas.focus?.(); };
  return api;
}

/* Her name in the handwritten font as a PNG cut to its ink. */
async function typedPng(name) {
  const font = `${TYPED_PX}px ${HAND}`;
  try { await document.fonts?.load(font, name); } catch { /* the fallback font draws it */ }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  ctx.font = font;
  const width = ctx.measureText?.(name)?.width || name.length * TYPED_PX * 0.5;
  canvas.width = Math.ceil(width + TYPED_PX);
  canvas.height = Math.ceil(TYPED_PX * 2);
  ctx.font = font; // a canvas forgets its font when it changes size
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(name, TYPED_PX / 2, TYPED_PX * 1.25);
  return croppedPng(canvas, TYPED_PX * 0.08);
}

/* The text of the name so it fits its preview: smaller until it is not cut. */
function fitPreview(el) {
  el.style.fontSize = '';
  let size = parseFloat(globalThis.getComputedStyle?.(el).fontSize) || 46;
  while (size > 18 && el.scrollWidth > el.clientWidth) {
    size -= 2;
    el.style.fontSize = `${size}px`;
  }
}

/* box: where the tabs go. t: the texts in her language. onChange(): she drew, cleared or typed.
   Returns { size(), hasSignature(), png() -> Promise<bytes | null>, missing() -> the element to point at when there is no signature }. */
export function createDeskSignature(box, { t, onChange }) {
  const text = value => esc(t(value));
  box.innerHTML = `<div class="seg3 sg-tabs" role="tablist" aria-label="${text('Tu firma')}">
      <button type="button" role="tab" class="on" id="sgTabDraw" aria-selected="true" aria-controls="sgDraw" data-m="draw">${text('Dibujar')}</button>
      <button type="button" role="tab" id="sgTabType" aria-selected="false" aria-controls="sgType" tabindex="-1" data-m="type">${text('Escribir')}</button>
    </div>
    <div role="tabpanel" id="sgDraw" aria-labelledby="sgTabDraw">
      <div class="pad sg-deskpad" id="sgPad"><canvas role="img" aria-label="${text('Dibuja tu firma')}"></canvas><div class="hint">${text('Dibuja aquí')}</div></div>
    </div>
    <div role="tabpanel" id="sgType" aria-labelledby="sgTabType" hidden>
      <div class="field"><label for="sgName">${text('Tu nombre')}</label><input id="sgName" maxlength="${MAX_NAME}" autocomplete="name" spellcheck="false" placeholder="${text('Tu nombre y apellidos')}"></div>
      <div class="sigprev sg-typed" id="sgTyped" aria-hidden="true"></div>
    </div>`;
  const tabs = [...box.querySelectorAll('[role="tab"]')];
  const name = box.querySelector('#sgName');
  const preview = box.querySelector('#sgTyped');
  let mode = 'draw';

  const pad = createDeskPad(box.querySelector('#sgPad'), {
    label: t('Borrar'),
    onInk() { box.querySelector('#sgPad .hint').hidden = true; onChange(); },
    onClear: onChange,
  });

  const show = (next, focus) => {
    mode = next;
    tabs.forEach(tab => {
      const on = tab.dataset.m === next;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
    box.querySelector('#sgDraw').hidden = next !== 'draw';
    box.querySelector('#sgType').hidden = next !== 'type';
    if (next === 'draw') requestAnimationFrame(() => pad.size());
    else requestAnimationFrame(() => fitPreview(preview));
    onChange();
  };
  tabs.forEach((tab, i) => {
    tab.onclick = () => show(tab.dataset.m);
    tab.onkeydown = e => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      show(tabs[(to + tabs.length) % tabs.length].dataset.m, true);
    };
  });

  const paintName = () => {
    preview.textContent = name.value.trim() ? name.value : ' ';
    fitPreview(preview);
  };
  name.oninput = () => { paintName(); onChange(); };
  paintName();
  document.fonts?.ready?.then(() => { if (preview.isConnected) fitPreview(preview); });
  requestAnimationFrame(() => pad.size());

  return {
    size: () => pad.size(),
    get mode() { return mode; },
    hasSignature: () => (mode === 'draw' ? pad.inked : Boolean(name.value.trim())),
    png: async () => (mode === 'draw' ? pad.png() : name.value.trim() ? typedPng(name.value.trim()) : null),
    missing: () => (mode === 'draw' ? box.querySelector('#sgPad') : name),
    /* Drawing is the default: Dibujar is chosen and has the focus when the page opens. */
    focusDraw() { tabs[0].focus({ preventScroll: true }); },
    focusMissing() { if (mode === 'type') name.focus(); else tabs[0].focus(); },
  };
}
