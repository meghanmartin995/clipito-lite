/* Signing a real PDF: the saved signature, Firmar por mí and the sites where the signature goes. Public API of the sign module.
   The prototype gives a host (see setupSigning); this module never imports prototype/. */
import { register } from '../actions.js';
import { captureError } from '../sentry.js';
import { findSignSpots } from '../pdf/index.js';
import { findSaved, saveSignature, saveInitials, saveStamp, forgetSaved } from './saved.js';
import { chooseSpot } from './spots.js';
import { textFormat, toDrawable } from './items.js';
import { handPng, textPng, readPngDataUrl, isEmptySpot } from './render.js';
import { setupToolbar, syncTextBar } from './toolbar.js';
import { setupClipboard } from './clipboard.js';

let host = null;
let cache = null;
let previewRun = 0;

const ok = () => ({ ok: true });

/* host: {
     state(): the document ({ pages: [{ src, n, rot, adds }] }), isReal(), details(): { name, dni },
     currentPage(): index of the page in view, putItem(page, item): an element on that page, selected,
     addKind(kind): the + menu entry (sig, ini, stamp, check), initialsEverywhere(), showPage(i),
     hasSignature(), canSign(): the main button says Firmar por mí, signatureHtml(): the signature as markup,
     openSignature(then), signProto(): sign a prototype page, placeSignature({ page, x, y }), startPlace(type, data),
     askUser(window): the windows that are not the signature, toast(msg, canUndo, action), clearSigning(),
     selected(): { page, index, item, el } of the selected element, push(): a step for undo, refreshItem(el, item): draws the element again,
     removeSelected(): removes it (undoable), signing(): what the download draws of the saved signature
     ({ png, text, ink, initials, today }) } */
export function setupSigning(given) {
  host = given;
  setupToolbar(() => host);
  setupClipboard(() => host);
  register('sign', async () => { await signForMe(); return ok(); });
  register('add_item', async input => addItem(input));
  register('ask_user', async ({ window }) => {
    if (window === 'signature') host.openSignature(host.state().stage === 'done' ? null : () => signForMe());
    else host.askUser(window);
    return ok();
  });
}

/* What this browser had saved: { signature: { text, png, ink }, initials, stamp }, or null. */
export const recallSigning = findSaved;

/* Each remember* keeps the value for this visit when the browser refuses to save it, and says so. */
function remember(save, value) {
  try {
    save(value);
  } catch {
    host?.toast('No se ha podido guardar en este navegador');
  }
}
export const rememberSignature = signature => remember(saveSignature, signature);
export const rememberInitials = initials => remember(saveInitials, initials);
export const rememberStamp = stamp => remember(saveStamp, stamp);

/* Olvidar: the signature, the initials and the stamp go from this browser and from memory. */
export function forgetSigning() {
  forgetSaved();
  cache = null;
  host?.clearSigning();
}

const textsAdded = state => state.pages.flatMap((p, k) => (p.adds || []).filter(a => a.t === 'text' && a.text).map(a => ({ page: k, x: a.x, x1: a.x, y: a.y, y0: a.y, y1: a.y, text: a.text })));

/* The choice for the open document: { spot } | { ask } | { none }. Kept while the pages, the added texts and the details stay the same. */
async function choose() {
  const state = host.state();
  const details = host.details();
  const added = textsAdded(state);
  const key = JSON.stringify([state.pages.map(p => [p.id, p.rot || 0]), added.map(l => [l.page, l.text]), details.name, details.dni]);
  if (cache?.key === key) return cache.value;
  let value;
  try {
    const found = await findSignSpots(state.pages);
    value = chooseSpot({ spots: found.spots, lines: [...found.lines, ...added] }, details);
  } catch (e) {
    captureError(e);
    value = { none: true };
  }
  cache = { key, value };
  return value;
}

const sheetOf = page => document.querySelectorAll('#pages .sheet')[page]?.querySelector('.content');

function clearPreview() {
  document.querySelectorAll('#pages .signprev').forEach(el => el.remove());
}

/* Puts the signature at a site. A site with scale below 1 is placed by its centre and then given its scale, so it keeps the room the site found for it. */
function place(spot) {
  const scale = spot.s && spot.s < 1 ? spot.s : 1;
  if (scale === 1) return host.placeSignature(spot);
  const centred = spot.align === 'start' ? spot.x + spot.w / 2 : spot.x;
  host.placeSignature({ page: spot.page, x: centred, y: spot.y });
  const sel = host.selected();
  const item = sel?.item ?? host.state().pages[spot.page]?.adds?.at(-1);
  if (item?.t !== 'sig') return;
  item.s = scale;
  if (sel?.el) host.refreshItem(sel.el, item);
}

function showPreview(spots) {
  clearPreview();
  let first = null;
  for (const s of spots) {
    const c = sheetOf(s.page);
    if (!c) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'signprev';
    b.style.left = `${s.x}%`;
    b.style.top = `${s.y}%`;
    if (s.s && s.s !== 1) b.style.setProperty('--s', s.s);
    if (s.align) b.dataset.align = s.align;
    b.setAttribute('aria-label', 'Firma aquí');
    b.title = 'Firma aquí';
    b.innerHTML = host.signatureHtml();
    b.onclick = e => { e.stopPropagation(); clearPreview(); document.querySelector('.toast')?.remove(); place(s); };
    c.appendChild(b);
    first ||= b;
  }
  return first;
}

/* Firmar por mí. A prototype page is signed by the prototype; a real PDF is signed at the site that is the person's. */
export async function signForMe() {
  if (!host.isReal()) return host.signProto();
  if (!host.hasSignature()) return host.openSignature(() => signForMe());
  const choice = await choose();
  if (choice.spot) return place(choice.spot);
  if (choice.ask) {
    showPreview(choice.ask)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return host.toast('Elige dónde firmar', false, { label: 'Cancelar', fn: clearPreview, stay: true });
  }
  return host.startPlace('sig', { mine: true });
}

/* The site of Firmar por mí when the document has one clear site: { page, x, y }; null otherwise (none, or the person chooses). */
export async function findSignSite() {
  const choice = await choose();
  return choice.spot ? { page: choice.spot.page, x: choice.spot.x, y: choice.spot.y } : null;
}

/* After each render: with a saved signature and one clear site, the site shows the signature as a preview; pressing it signs there. */
export async function showSignPreview() {
  const run = ++previewRun;
  if (!host?.isReal() || !host.hasSignature() || !host.canSign()) return;
  const choice = await choose();
  if (run !== previewRun || !choice.spot || !host.canSign()) return;
  showPreview([choice.spot]);
}

const KIND = { signature: 'sig', initials: 'ini', stamp: 'stamp', check: 'check' };

/* add_item: text and date stay on the page, selected; the rest ask for a click where they go.
   A page that does not exist, or all_pages on anything but initials, changes nothing. */
export function addItem({ type, page, text, all_pages: allPages } = {}) {
  const pages = host.state().pages;
  const bad = { ok: false, reason: 'invalid_input' };
  if (page !== undefined && !(Number.isInteger(page) && page >= 1 && page <= pages.length)) return bad;
  if (allPages && type !== 'initials') return bad;
  const at = page === undefined ? host.currentPage() : page - 1;
  if (type === 'initials' && allPages) host.initialsEverywhere();
  else if (type === 'text') host.putItem(at, { t: 'text', text: text || '', x: 50, y: 62 });
  else if (type === 'date') host.putItem(at, { t: 'date', x: 50, y: 62 });
  else if (KIND[type]) {
    if (page !== undefined) host.showPage(at);
    host.addKind(KIND[type]);
  } else return bad;
  return ok();
}

/* A click on a placed signature that is already selected: the signature window; the new one replaces the saved one and every placed signature shows it. */
export const changeSignature = () => host.openSignature(null);

/* What the PDF download draws of each page: items[k] are the elements of pages[k] as pdf/overlay.js takes them.
   The handwritten signature and the texts Helvetica cannot write become images made with the browser. */
export async function pdfItems(pages, { withCertificate = false } = {}) {
  const saved = { ...(host?.signing?.() ?? {}), withCertificate };
  const made = new Map();
  const once = (key, make) => (made.has(key) ? made.get(key) : made.set(key, make()).get(key));
  const resolve = async d => {
    if (d.kind === 'hand') {
      const r = await once(`h:${d.text}:${d.ink}`, () => handPng(d.text, d.ink));
      return { kind: 'image', x: d.x, y: d.y, w: d.size * r.w, h: d.size * r.h, png: r.png };
    }
    if (d.kind === 'textimage') {
      const r = await textPng({ lines: d.lines, bold: d.bold, color: d.color, align: d.align, minWidth: d.minWidth / d.size });
      return { kind: 'image', x: d.x, y: d.y, w: d.size * r.w, h: d.size * r.h, png: r.png };
    }
    if (d.kind === 'drawn') {
      const { bytes, w, h } = readPngDataUrl(d.src);
      if (!w || !h) throw new Error('the saved signature is not a PNG');
      return { kind: 'image', x: d.x, y: d.y, w: d.h * (w / h), h: d.h, png: bytes };
    }
    return d;
  };
  const out = [];
  for (const page of pages) {
    const list = [];
    for (const a of page.adds || []) {
      const d = toDrawable(a, saved);
      if (d) list.push(await resolve(d));
    }
    out.push(list);
  }
  return out;
}

/* The text bar follows the selection: the prototype calls this each time the selection changes. */
export { syncTextBar, isEmptySpot };

/* The attributes the page puts on an added text so sign.css can show its alignment, weight and ink. */
export function textAttrs(item) {
  const f = textFormat(item);
  return ` data-align="${f.align}" data-color="${f.color}"${f.bold ? ' data-bold="1"' : ''}`;
}
