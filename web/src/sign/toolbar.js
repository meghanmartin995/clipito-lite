/* The small bar of icons next to the selected text: align, size, bold and ink. It changes the element the host says is selected. */
import { ALIGNS, COLORS, formatText, textFormat } from './items.js';

const ICON = {
  left: '<path d="M2 3h10M2 6h6M2 9h10M2 12h6"/>',
  center: '<path d="M2 3h10M4 6h6M2 9h10M4 12h6"/>',
  right: '<path d="M2 3h10M6 6h6M2 9h10M6 12h6"/>',
  smaller: '<path d="M2 12 5.5 3 9 12M3.4 9h4.2"/><path d="M11 6h3"/>',
  bigger: '<path d="M2 12 5.5 3 9 12M3.4 9h4.2"/><path d="M11 6h3M12.5 4.5v3"/>',
  bold: '<path d="M4 3h4a2.2 2.2 0 0 1 0 4.4H4zM4 7.4h4.6a2.3 2.3 0 0 1 0 4.6H4z"/>',
};
const svg = d => `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const LABEL = {
  left: 'Alinear a la izquierda', center: 'Alinear al centro', right: 'Alinear a la derecha',
  smaller: 'Texto más pequeño', bigger: 'Texto más grande', bold: 'Negrita', black: 'Tinta negra', blue: 'Tinta azul',
};

const buttons = () => [
  ...ALIGNS.map(a => ({ id: a, change: { align: a }, on: f => f.align === a, html: svg(ICON[a]) })),
  { id: 'smaller', change: { smaller: true }, html: svg(ICON.smaller) },
  { id: 'bigger', change: { bigger: true }, html: svg(ICON.bigger) },
  { id: 'bold', change: f => ({ bold: !f.bold }), on: f => f.bold, html: svg(ICON.bold) },
  ...COLORS.map(c => ({ id: c, change: { color: c }, on: f => f.color === c, html: `<i class="dot ${c}"></i>` })),
];

let getHost = () => null;
let installed = false;

const bar = () => document.querySelector('#pages .textbar');

/* Show the bar for the selected text, mark its current format, or remove it when nothing like that is selected. */
export function syncTextBar() {
  const sel = getHost()?.selected?.();
  const old = bar();
  if (!sel || sel.item.t !== 'text' || !sel.el?.isConnected) return old?.remove();
  const f = textFormat(sel.item);
  let b = old;
  if (!b || b.parentElement !== sel.el.parentElement) {
    old?.remove();
    b = document.createElement('div');
    b.className = 'textbar';
    b.setAttribute('role', 'toolbar');
    for (const def of buttons()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.id = def.id;
      btn.innerHTML = def.html;
      btn.title = LABEL[def.id];
      btn.setAttribute('aria-label', LABEL[def.id]);
      b.appendChild(btn);
    }
    b.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); });
    b.addEventListener('click', e => { const id = e.target.closest('button')?.dataset.id; if (id) apply(id); });
    sel.el.parentElement.appendChild(b);
  }
  b.style.left = `${sel.el.offsetLeft}px`;
  b.style.top = `${sel.el.offsetTop - (sel.el.offsetHeight * f.s) / 2}px`;
  for (const def of buttons()) {
    const btn = b.querySelector(`[data-id="${def.id}"]`);
    if (def.on) btn.setAttribute('aria-pressed', String(def.on(f)));
  }
}

function apply(id) {
  const host = getHost();
  const sel = host?.selected?.();
  if (!sel || sel.item.t !== 'text') return;
  const def = buttons().find(d => d.id === id);
  host.push();
  const change = typeof def.change === 'function' ? def.change(textFormat(sel.item)) : def.change;
  Object.assign(sel.item, formatText(sel.item, change));
  host.refreshItem(sel.el, sel.item);
  syncTextBar();
}

export function setupToolbar(hostOf) {
  getHost = hostOf;
  if (installed) return;
  installed = true;
  addEventListener('resize', syncTextBar);
  document.addEventListener('input', e => { if (e.target.closest?.('#pages .pltext')) syncTextBar(); });
}
