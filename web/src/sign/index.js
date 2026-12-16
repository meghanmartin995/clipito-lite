/* Signing a real PDF: the saved signature, Firmar por mí and the sites where the signature goes. Public API of the sign module.
   The prototype gives a host (see setupSigning); this module never imports prototype/. */
import { register } from '../actions.js';
import { captureError } from '../sentry.js';
import { findSignSpots, pageGeometry } from '../pdf/index.js';
import { findSaved, saveSignature, saveInitials, saveStamp, forgetSaved } from './saved.js';
import { allSpots, chooseSpot, fitToLine, fitAtPoint, fitStamp, fitStampAtPoint, freeStamp } from './spots.js';
import { askSide } from './strings.js';
import { textFormat, toDrawable, signatureWidth, certStampSize } from './items.js';
import { handPng, handWidth, textPng, readPngDataUrl, isEmptySpot } from './render.js';
import { setupToolbar, syncTextBar } from './toolbar.js';
import { setupClipboard } from './clipboard.js';
import { addedItems, itemsForAsk, readRemoveInput, pickItems, nothingToRemove } from './remove.js';
import { scrollBehavior } from '../motion/index.js';

let host = null;
let cache = null;
let previewRun = 0;
let signing = 0;
let sides = new Map(); // the party the person chose in each document: document id -> role
let asking = null; // ends the question that is open, if any

const cancelled = () => ({ ok: false, reason: 'cancelled' });

const ok = () => ({ ok: true });

/* host: {
     docId(): the id of the open document, state(): the document ({ pages: [{ id, src, n, rot, adds }], fills: { [page id]: [what Rellenar por mí wrote] } }), isReal(), details(): { name, dni },
     currentPage(): index of the page in view, putItem(page, item): an element on that page, selected,
     addKind(kind): the + menu entry (sig, ini, stamp, check), initialsEverywhere(), showPage(i),
     hasSignature(), canSign(): Firmar por mí is on screen, signatureHtml(): the signature as markup, fillDate(page): today's date in the date blanks (true when there are),
     openSignature(then), signProto(): sign a prototype page, placeSignature({ page, x, y }), startPlace(type, data),
     askUser(window): the windows that are not the signature, toast(msg, canUndo, action), clearSigning(),
     selected(): { page, index, item, el } of the selected element, push(): a step for undo, refreshItem(el, item): draws the element again,
     removeSelected(): removes it (undoable), removeItems(keys): removes the elements with those keys "page:index" as one change, the same way as Borrar
     (resolves when they are gone; the key 'mine' is the sample's own signature), ownItems(): the sample's own signature as [{ type, page, id: 'mine', key: 'mine' }] or [],
     signing(): what the download draws of the saved signature
     ({ png, text, ink, initials, today }) } */
export function setupSigning(given) {
  host = given;
  setupToolbar(() => host);
  setupClipboard(() => host);
  register('sign', async () => { const out = await signForMe(); return out?.ok === false ? out : ok(); });
  register('add_item', async input => addItem(input));
  register('remove_items', async input => removeItems(input));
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
  sides = new Map();
  host?.clearSigning();
}

const textsAdded = state => state.pages.flatMap((p, k) => (p.adds || []).filter(a => a.t === 'text' && a.text).map(a => ({ page: k, x: a.x, x1: a.x, y: a.y, y0: a.y, y1: a.y, text: a.text, added: true })));

/* What Rellenar por mí wrote over the blanks (state.fills by page id: boxes in points of the unturned page, y from its bottom),
   as added lines in % of the page as it is seen, turned as the page is. */
function filledLines(state) {
  return state.pages.flatMap((p, k) => {
    const written = ((p.src && state.fills?.[p.id]) || []).filter(f => typeof f.value === 'string' && f.value.trim() && Number.isFinite(f.x) && Number.isFinite(f.y));
    if (!written.length) return [];
    const { w: W, h: H, rot } = pageGeometry(p);
    const [sw, sh] = rot % 180 ? [H, W] : [W, H];
    return written.map(f => {
      const w = f.w || 0;
      const h = f.h || 0;
      const cx = f.x + w / 2;
      const cy = H - (f.y + h / 2);
      const [px, py] = rot === 90 ? [H - cy, cx] : rot === 180 ? [W - cx, H - cy] : rot === 270 ? [cy, W - cx] : [cx, cy];
      const [hw, hh] = rot % 180 ? [h / 2, w / 2] : [w / 2, h / 2];
      return { page: k, x: ((px - hw) / sw) * 100, x1: ((px + hw) / sw) * 100, y: (py / sh) * 100, y0: ((py - hh) / sh) * 100, y1: ((py + hh) / sh) * 100, text: f.value.trim(), added: true };
    });
  });
}

/* The choice for the open document: { spot } | { ask, roles? } | { none } (see chooseSpot). Kept while the pages, the added texts and the details stay the same. */
async function choose() {
  const state = host.state();
  const details = host.details();
  const added = [...textsAdded(state), ...filledLines(state)];
  const key = JSON.stringify([state.pages.map(p => [p.id, p.rot || 0]), added.map(l => [l.page, l.text]), details.name, details.dni]);
  if (cache?.key === key) return cache.value;
  let value;
  let lines = [];
  try {
    const found = await findSignSpots(state.pages);
    lines = [...found.lines, ...added];
    value = chooseSpot({ spots: allSpots(found), lines }, details);
  } catch (e) {
    captureError(e);
    value = { none: true };
  }
  cache = { key, value, lines };
  return value;
}

const docId = () => String(host.docId?.() ?? '');

/* One site: that one; several: the person chooses among them. */
const among = list => (list.length === 1 ? { spot: list[0] } : { ask: list });

/* The choice with the party the person already chose in this document: the sites of that party. */
async function decide() {
  const choice = await choose();
  const party = choice.roles?.find(r => r.role === sides.get(docId()));
  return party ? among(party.spots) : choice;
}

const sheetOf = page => document.querySelectorAll('#pages .sheet')[page]?.querySelector('.content');

function clearPreview() {
  document.querySelectorAll('#pages .signprev').forEach(el => el.remove());
}

/* The saved signature at scale 1 in % of the page: { w, h }. When it cannot be measured (no canvas, unreadable PNG) the site's nominal size is used and the failure goes to Sentry. */
async function naturalSize(spot) {
  const nominal = { w: spot.w && spot.s ? spot.w / spot.s : 20, h: spot.h && spot.s ? spot.h / spot.s : 12 };
  try {
    const saved = host.signing?.() ?? {};
    const measure = saved.png ? { png: readPngDataUrl(saved.png) } : { handEm: saved.text ? await handWidth(saved.text) : 0 };
    const w = signatureWidth(saved, measure);
    if (!w) throw new Error('the saved signature cannot be measured');
    return { w, h: nominal.h };
  } catch (e) {
    captureError(e);
    return nominal;
  }
}

/* Where the signature goes at a site, fitted to its line: { page, x, y, s }. */
async function geometry(spot) {
  return fitToLine(spot, cache?.lines ?? [], await naturalSize(spot));
}

/* Puts the signature at a site, fitted to its line or field. A scale other than 1 is applied after placing it by its centre. */
async function place(spot, fitted) {
  const g = fitted ?? await geometry(spot);
  host.placeSignature({ page: g.page, x: g.x, y: g.y });
  if (g.s === 1) return;
  const sel = host.selected();
  const item = sel?.item ?? host.state().pages[g.page]?.adds?.at(-1);
  if (item?.t !== 'sig') return;
  item.s = g.s;
  if (sel?.el) host.refreshItem(sel.el, item);
}

/* The signature as a preview at each site; pressing one calls onPick(spot, fitted), by default signing there. */
async function showPreview(spots, run, onPick = (spot, s) => place(spot, s)) {
  const fitted = await Promise.all(spots.map(geometry));
  if (run !== undefined && run !== previewRun) return null;
  clearPreview();
  let first = null;
  spots.forEach((spot, i) => {
    const s = fitted[i];
    const c = sheetOf(s.page);
    if (!c) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'signprev';
    b.style.left = `${s.x}%`;
    b.style.top = `${s.y}%`;
    if (s.s !== 1) b.style.setProperty('--s', s.s);
    b.setAttribute('aria-label', 'Firma aquí');
    b.title = 'Firma aquí';
    b.innerHTML = host.signatureHtml();
    b.onclick = e => { e.stopPropagation(); clearPreview(); document.querySelector('.toast')?.remove(); onPick(spot, s); };
    c.appendChild(b);
    first ||= b;
  });
  return first;
}

/* Firmar por mí. A prototype page is signed by the prototype; a real PDF is signed at the site that is the person's.
   When the person chooses (the side, or the site), it resolves once they have: ok(), or cancelled() when they close the question. */
export async function signForMe() {
  if (!host.isReal()) return host.signProto();
  if (!host.hasSignature()) return host.openSignature(() => signForMe());
  let choice;
  signing += 1; // from here until the signature is on the page, the ask box waits before its next step
  try {
    choice = await decide();
    if (choice.spot) {
      await place(choice.spot);
      return ok();
    }
    if (!choice.ask) {
      host.startPlace('sig', { mine: true });
      return ok();
    }
  } finally {
    signing -= 1;
  }
  const answer = await askWhere(choice);
  if (!answer) return cancelled();
  await place(answer.spot, answer.fitted);
  return ok();
}

/* One question to the person, at the foot of the page: with choice.roles, «¿Firmas como arrendador o como arrendatario?» with one button per party;
   otherwise «Elige dónde firmar» with Cancelar. With preview, each site of choice.ask shows the signature, and pressing it answers too.
   Resolves { party }, { spot, fitted } or null when the person closes it (Esc, Cancelar, or another message takes its place). */
function question(choice, preview) {
  asking?.(null);
  return new Promise(resolve => {
    const end = answer => {
      if (asking !== end) return;
      asking = null;
      clearPreview();
      resolve(answer);
    };
    asking = end;
    const close = () => end(null);
    if (preview) showPreview(choice.ask, undefined, (spot, fitted) => end({ spot, fitted })).then(first => first?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' }));
    if (!choice.roles) return host.toast('Elige dónde firmar', false, { label: 'Cancelar', fn: close, stay: true, gone: close });
    const buttons = choice.roles.map(party => ({ label: party.name, fn: () => end({ party }) }));
    return host.toast(askSide(choice.roles.map(r => r.name)), false, { buttons, stay: true, gone: close });
  });
}

/* Asks until there is one site: the party, then the site when that party has several. The party chosen stays for the document.
   Resolves { spot, fitted } or null when the person closes the question. */
async function askWhere(choice) {
  let answer = await question(choice, true);
  while (answer?.party) {
    sides.set(docId(), answer.party.role);
    const next = among(answer.party.spots);
    if (next.spot) return { spot: next.spot };
    answer = await question(next, true);
  }
  const party = answer && choice.roles?.find(r => r.spots.includes(answer.spot));
  if (party) sides.set(docId(), party.role);
  return answer;
}

/* A signature placed with a click on a real page: { page, x, y, s }, its left edge on the click, smaller or moved so it touches no line read on the page
   (the text layer or, on a photo or a scan, what OCR read; the texts added and what Rellenar por mí wrote). at: { page, x, y } in % of the page. */
export async function fitPlaced(at) {
  await choose();
  const page = host.state().pages[at.page];
  const { w: W, h: H, rot } = pageGeometry(page);
  const [sw, sh] = rot % 180 ? [H, W] : [W, H];
  const natural = await naturalSize({ s: 1, w: 20, h: 9 * sw / sh });
  return fitAtPoint(at, cache?.lines ?? [], natural);
}

/* Where the certificate stamp with these lines goes: { page, x, y, s }, x and y its centre in % of the page and s its scale; null when the document
   has no room for it (the person then clicks where it goes). Decided before signing, so the signature covers it.
   at: { page, x, y, spot } a signature site (as findSignSite gives it), { page, x, y, click: true } a click, or null/anything else: no site.
   The stamp keeps clear of every line read on the page (as fitPlaced reads them) and shrinks no further than legible Courier (CERT_MIN_PT). */
export async function fitCertificateStamp(at, lines) {
  await choose();
  const pages = host.state().pages;
  const read = cache?.lines ?? [];
  const sizeOf = k => {
    const { w: W, h: H, rot } = pageGeometry(pages[k]);
    const [sw, sh] = rot % 180 ? [H, W] : [W, H];
    return certStampSize(lines, sw, sh);
  };
  if (at?.click) return fitStampAtPoint(at, read, sizeOf(at.page));
  if (at?.spot) {
    const fitted = fitStamp(at.spot, read, sizeOf(at.spot.page));
    if (fitted) return fitted;
  }
  return freeStamp(pages.length, read, sizeOf);
}

/* True while Firmar por mí is finding the site, asking the side or placing the signature: the window closes before the signature is on the page,
   and after the signature window the question can still be open. */
export const isSigning = () => signing > 0 || asking !== null;

/* The site of Firmar por mí when the document has one clear site: { page, x, y, spot }; null otherwise (none, or the person chooses). */
export async function findSignSite() {
  const choice = await decide();
  return choice.spot ? siteOf(choice.spot) : null;
}

/* A site as the certificate takes it: where it is and the site itself, to fit the stamp to it. */
const siteOf = spot => ({ page: spot.page, x: spot.x, y: spot.y, spot });

/* The site of the person's signature for the certificate: { page, x, y, spot }. When the parties are named and the details do not decide,
   the same question as Firmar por mí first, without previews; false when the person closes it. null when there is no clear site: the stamp goes where there is room (fitCertificateStamp). */
export async function askSignSite() {
  const choice = await decide();
  if (!choice.roles) return choice.spot ? siteOf(choice.spot) : null;
  const answer = await question(choice, false);
  if (!answer) return false;
  sides.set(docId(), answer.party.role);
  const next = among(answer.party.spots);
  return next.spot ? siteOf(next.spot) : null;
}

/* After each render: with a saved signature and one clear site, the site shows the signature as a preview; pressing it signs there. */
export async function showSignPreview() {
  const run = ++previewRun;
  if (!host?.isReal() || !host.hasSignature() || !host.canSign()) return;
  const choice = await decide();
  if (run !== previewRun || !choice.spot || !host.canSign()) return;
  await showPreview([choice.spot], run);
}

const KIND = { signature: 'sig', initials: 'ini', stamp: 'stamp', check: 'check' };

/* Today's date in the date blanks of the document, as part of what Rellenar por mí fills (host.fillDate, from fill/): true when it went there;
   false when there is no blank, the document is no real PDF or it fails. page is 1-based, or undefined. */
async function putDate(page) {
  if (!host.isReal?.() || !host.fillDate) return false;
  try {
    return Boolean(await host.fillDate(page));
  } catch (e) {
    captureError(e);
    return false;
  }
}

/* add_item: text and date stay on the page, selected (the date goes in its blanks when the document has them, else it is an element to place); the rest ask for a click where they go.
   A page that does not exist, or all_pages on anything but initials, changes nothing. */
export async function addItem({ type, page, text, all_pages: allPages } = {}) {
  const pages = host.state().pages;
  const bad = { ok: false, reason: 'invalid_input' };
  if (page !== undefined && !(Number.isInteger(page) && page >= 1 && page <= pages.length)) return bad;
  if (allPages && type !== 'initials') return bad;
  const at = page === undefined ? host.currentPage() : page - 1;
  if (type === 'initials' && allPages) host.initialsEverywhere();
  else if (type === 'text') host.putItem(at, { t: 'text', text: text || '', x: 50, y: 62 });
  else if (type === 'date') { if (!await putDate(page)) host.putItem(at, { t: 'date', x: 50, y: 62 }); }
  else if (KIND[type]) {
    if (page !== undefined) host.showPage(at);
    host.addKind(KIND[type]);
  } else return bad;
  return ok();
}

/* What the person added to the pages, as the ask box sends it: [{ type, page, id, text? }]. */
export const askItems = () => (host ? itemsForAsk(listItems()) : []);

const listItems = () => addedItems(host.state().pages, { today: host.signing?.().today ?? '', extra: host.ownItems?.() ?? [] });

/* remove_items: takes away what the person added, by type, page and which (all, last or ids), in one change that one Deshacer brings back.
   Removing the certificate signature goes the same way as Borrar: the app says the digital signature is no longer valid.
   Nothing that matches: { ok: false, reason: 'not_available' } with the answer to show, and nothing changes. */
export async function removeItems(input) {
  const wanted = readRemoveInput(input);
  if (!wanted) return { ok: false, reason: 'invalid_input' };
  const found = pickItems(listItems(), wanted);
  if (!found.length) return { ok: false, reason: 'not_available', message: nothingToRemove(wanted) };
  await host.removeItems(found.map(item => item.key));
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

/* Several added elements chosen together: the dragged box, the move and the removal of the group (see group.js). */
export { keyOf, parseKey, boxFrom, touches, toggleKey, moveGroup, removeMany } from './group.js';
