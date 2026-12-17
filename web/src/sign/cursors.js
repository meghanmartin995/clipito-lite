// Copied from Clipito for the Mac (folio/src/cursors.js).
// Mouse pointers that look like the tool in your hand: a chisel-tip highlighter, a black marker
// for redaction, a correction pen for whiteout and a fine pen for drawing. Each is drawn as SVG,
// turned into a sharp 2× PNG, and set as a CSS variable the stylesheet uses. The hotspot is the tip.
// The highlighter and the pen are drawn with light and shade, and the highlighter takes the chosen
// ink colour. The tool buttons keep their plain icons.

const S = 32; // cursor size in CSS pixels

// A marker lying at 45°, tip at bottom-left. Lengths are along the marker, widths across it.
function marker({ tip, tipW, tipEdge, collar, body, bodyW, ink, bodyFill, collarFill, outline, cap }, halo = true) {
  const T = [5, 27]; // tip position
  const d = [Math.SQRT1_2, -Math.SQRT1_2], n = [Math.SQRT1_2, Math.SQRT1_2];
  const P = (t, s) => `${(T[0] + d[0] * t + n[0] * s).toFixed(2)},${(T[1] + d[1] * t + n[1] * s).toFixed(2)}`;
  const poly = (pts) => `M${pts.join('L')}Z`;
  const t1 = tip, t2 = tip + collar, t3 = t2 + body;
  // Chisel: a slanted flat edge at the very tip, widening to the collar.
  const tipPath = poly([P(-tipEdge, -tipW / 2), P(tipEdge, tipW / 2), P(t1, bodyW * 0.42), P(t1, -bodyW * 0.42)]);
  const collarPath = poly([P(t1, -bodyW * 0.46), P(t1, bodyW * 0.46), P(t2, bodyW * 0.46), P(t2, -bodyW * 0.46)]);
  const bodyPath = poly([P(t2, -bodyW / 2), P(t2, bodyW / 2), P(t3 - 1.2, bodyW / 2), P(t3, bodyW * 0.3), P(t3, -bodyW * 0.3), P(t3 - 1.2, -bodyW / 2)]);
  const capPath = cap ? poly([P(t3 - cap, -bodyW / 2 - 0.4), P(t3 - cap, bodyW / 2 + 0.4), P(t3 - cap + 1.4, bodyW / 2 + 0.4), P(t3 - cap + 1.4, -bodyW / 2 - 0.4)]) : '';
  const all = [tipPath, collarPath, bodyPath].join(' ');
  return `
    ${halo ? `<path d="${all}" fill="none" stroke="#fff" stroke-width="3" stroke-linejoin="round"/>` : ''}
    <path d="${bodyPath}" fill="${bodyFill}" stroke="${outline}" stroke-width="1.1" stroke-linejoin="round"/>
    <path d="${collarPath}" fill="${collarFill}" stroke="${outline}" stroke-width="1.1" stroke-linejoin="round"/>
    ${capPath ? `<path d="${capPath}" fill="${outline}" opacity="0.85"/>` : ''}
    <path d="${tipPath}" fill="${ink}" stroke="${outline}" stroke-width="1.1" stroke-linejoin="round"/>`;
}

const SPEC = {
  highlight: { tip: 4.2, tipW: 3.4, tipEdge: 0.7, collar: 2.2, body: 15, bodyW: 8.6, ink: '#ffd60a', bodyFill: '#ffe55c', collarFill: '#f2f2f4', outline: '#2a2a30', cap: 3.2 },
  redact: { tip: 4.2, tipW: 3.6, tipEdge: 0.7, collar: 2.2, body: 15, bodyW: 8.6, ink: '#000', bodyFill: '#1d1d22', collarFill: '#d8d8de', outline: '#000', cap: 3.2 },
  whiteout: { tip: 3.2, tipW: 1.6, tipEdge: 0.2, collar: 3, body: 15.5, bodyW: 7, ink: '#c9ccd3', bodyFill: '#ffffff', collarFill: '#e9eaee', outline: '#2a2a30', cap: 0 },
  ink: { tip: 4.8, tipW: 0.6, tipEdge: 0, collar: 1.6, body: 17, bodyW: 4.4, ink: '#c0c3cc', bodyFill: '#2b3050', collarFill: '#9aa0ad', outline: '#1b1e30', cap: 0 },
};
// A highlighter in the chosen colour: the tip is the ink, the body a lighter shade of it.
const mix = (hex, to, k) => { const a = parseInt(hex.slice(1), 16), b = parseInt(to.slice(1), 16); const c = (s) => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k); return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, '0')}`; };
// A pen in the chosen colour: the barrel is the ink (navy, the default, stays as drawn).
const NAVY = '#1d2138';
const spec = (name, color) => (name === 'highlight' && color ? { ...SPEC.highlight, ink: color, bodyFill: mix(color, '#ffffff', 0.4) }
  : name === 'ink' && color && color !== NAVY ? { ...SPEC.ink, bodyFill: color, outline: mix(color, '#000000', 0.45) } : SPEC[name]);
const DEFS = Object.fromEntries(Object.keys(SPEC).map((k) => [k, marker(SPEC[k])]));
const BUTTONS = { highlight: 'btnToolHighlight', ink: 'btnToolDraw', whiteout: 'btnToolWhiteout', redact: 'btnToolRedact' };

// The highlighter and the pen in your hand are drawn with light and shade (a 54-unit square, the tip at
// 3,50, lying at 40°): a round barrel with a highlight, a chisel tip in the ink's colour, a gold nib.
const REAL = {
  highlight: (c = '#ffe000') => {
    const k = (to, f) => mix(c, to, f);
    return `<defs>
      <linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${k('#000000', 0.22)}"/><stop offset=".22" stop-color="${k('#ffffff', 0.5)}"/><stop offset=".38" stop-color="${k('#ffffff', 0.78)}"/><stop offset=".6" stop-color="${k('#ffffff', 0.2)}"/><stop offset="1" stop-color="${k('#000000', 0.3)}"/></linearGradient>
      <linearGradient id="cp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${k('#000000', 0.3)}"/><stop offset=".3" stop-color="${k('#ffffff', 0.3)}"/><stop offset="1" stop-color="${k('#000000', 0.38)}"/></linearGradient>
      <linearGradient id="cl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a5463"/><stop offset=".35" stop-color="#8d8697"/><stop offset=".55" stop-color="#3b3642"/><stop offset="1" stop-color="#1f1c24"/></linearGradient>
      <linearGradient id="t" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${k('#000000', 0.08)}"/><stop offset="1" stop-color="${k('#ffffff', 0.25)}"/></linearGradient>
    </defs><g transform="translate(3 50) rotate(-40)">
      <path d="M0 -1.6L6.4 -4.9V4.9L0.9 2.3Z" fill="url(#t)" stroke="rgba(0,0,0,.35)" stroke-width=".5"/><path d="M0 -1.6L6.4 -4.9V-3.2L0.6 -0.6Z" fill="#fff" opacity=".35"/>
      <rect x="6.2" y="-5.6" width="5.6" height="11.2" rx="1.1" fill="url(#cl)"/>
      <rect x="11.6" y="-6.9" width="30" height="13.8" rx="2.8" fill="url(#b)" stroke="rgba(0,0,0,.28)" stroke-width=".5"/>
      <rect x="14" y="-5.1" width="25.5" height="1.5" rx=".75" fill="#fff" opacity=".7"/>
      <rect x="41" y="-6.4" width="8.2" height="12.8" rx="3.6" fill="url(#cp)" stroke="rgba(0,0,0,.28)" stroke-width=".5"/>
      <rect x="42.6" y="-4.6" width="4.6" height="1.2" rx=".6" fill="#fff" opacity=".45"/>
    </g>`;
  },
  ink: (c) => {
    const br = c && c !== NAVY ? [mix(c, '#000000', 0.6), mix(c, '#000000', 0.1), mix(c, '#ffffff', 0.45), mix(c, '#000000', 0.3), mix(c, '#000000', 0.7)] : ['#0b0f26', '#3f4f99', '#8395e0', '#2c3878', '#070a1c'];
    return `<defs>
      <linearGradient id="br" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${br[0]}"/><stop offset=".2" stop-color="${br[1]}"/><stop offset=".34" stop-color="${br[2]}"/><stop offset=".5" stop-color="${br[3]}"/><stop offset="1" stop-color="${br[4]}"/></linearGradient>
      <linearGradient id="se" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a1a20"/><stop offset=".3" stop-color="#6b6b78"/><stop offset=".5" stop-color="#25252c"/><stop offset="1" stop-color="#0c0c10"/></linearGradient>
      <linearGradient id="gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8c6a26"/><stop offset=".3" stop-color="#f6dc95"/><stop offset=".55" stop-color="#c99a40"/><stop offset="1" stop-color="#7a5a1c"/></linearGradient>
    </defs><g transform="translate(3 50) rotate(-40)">
      <path d="M0 0L8.6 -3.5C9.6 -3.9 10.8 -3.4 10.8 -2.4V2.4C10.8 3.4 9.6 3.9 8.6 3.5Z" fill="url(#gd)" stroke="rgba(0,0,0,.3)" stroke-width=".4"/>
      <path d="M1.4 0H7.3" stroke="#5a4012" stroke-width=".55" fill="none"/><circle cx="7.9" cy="0" r=".7" fill="#5a4012"/>
      <rect x="10.4" y="-3.8" width="7.6" height="7.6" rx="1.6" fill="url(#se)"/>
      <rect x="17.6" y="-4.6" width="1.8" height="9.2" rx=".5" fill="url(#gd)"/>
      <rect x="19.2" y="-5.1" width="28.5" height="10.2" rx="5.1" fill="url(#br)"/>
      <rect x="21.5" y="-3.7" width="22" height="1.1" rx=".55" fill="#fff" opacity=".5"/>
      <rect x="41.5" y="-5.15" width="1.5" height="10.3" fill="url(#gd)"/>
    </g>`;
  },
};

async function toPng(inner, view = `0 0 ${S} ${S}`) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S * 2}" height="${S * 2}" viewBox="${view}">${inner}</svg>`;
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = S * 2; c.height = S * 2;
  c.getContext('2d').drawImage(img, 0, 0, S * 2, S * 2);
  return c.toDataURL('image/png');
}

async function setCursor(name, color) {
  if (REAL[name]) {
    // Drawn on a 54-unit square into the 32-pixel pointer: the tip (3, 50) lands at (2, 30).
    const png = await toPng(REAL[name](color || undefined), '0 0 54 54');
    document.documentElement.style.setProperty(`--cur-${name}`, `image-set(url("${png}") 2x) 2 30, crosshair`);
    return;
  }
  // Hotspot = the tip (5, 27).
  const png = await toPng(marker(spec(name, color)));
  document.documentElement.style.setProperty(`--cur-${name}`, `image-set(url("${png}") 2x) 5 27, crosshair`);
}
// The tool buttons show the drawing itself, cropped to the marker.
async function setButton(name, color) {
  const btn = document.getElementById(BUTTONS[name]);
  if (!btn) return;
  const png = await toPng(marker(spec(name, color), false), '1.5 8 23 23');
  let img = btn.querySelector('img.tool-pic');
  if (!img) {
    img = document.createElement('img');
    img.className = 'tool-pic';
    img.alt = '';
    const icon = btn.querySelector('svg');
    if (icon) icon.replaceWith(img); else btn.prepend(img);
  }
  img.src = png;
}

/** The tool's drawing for a button (the browser editor uses this): a PNG data URL. */
export async function buttonImage(name, color) { return toPng(marker(spec(name, color), false), '1.5 8 23 23'); }

export async function installCursors(hlColor, inkColor) {
  for (const name of Object.keys(SPEC)) {
    try { await setCursor(name, name === 'highlight' ? hlColor : name === 'ink' ? inkColor : null); } catch (e) { console.warn('cursor', name, e); }
  }
}

/** The highlighter in the hand and on its button follow the colour that's chosen. */
export async function setHighlightColor(color) {
  try { await setCursor('highlight', color); } catch (e) { console.warn('cursor', e); }
}

/** The pen in the hand follows the colour that's chosen for Dibujar. */
export async function setInkColor(color) {
  try { await setCursor('ink', color); } catch (e) { console.warn('cursor', e); }
}

// For tests and the shortcuts panel: the cursor images themselves.
export async function cursorImages() {
  const out = {};
  for (const [name, inner] of Object.entries(DEFS)) out[name] = await toPng(inner);
  return out;
}
