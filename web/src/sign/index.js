/* Signing a real PDF: the saved signature, Firmar por mí and the sites where the signature goes. Public API of the sign module.
   The prototype gives a host (see setupSigning); this module never imports prototype/. */
import { register } from '../actions.js';
import { captureError } from '../sentry.js';
import { findSignSpots, pageGeometry } from '../pdf/index.js';
import { findSaved, saveSignature, saveInitials, saveStamp, forgetSaved } from './saved.js';
import { allSpots, chooseSpot, fitToLine, fitAtPoint, fitStamp, fitStampAtPoint, freeStamp, partiesOf, partyAreas, partyAt, roleOfChoice, spotArea, spotUnder } from './spots.js';
import { askSide, askFillSide, SIGN_EN } from './strings.js';
import { textFormat, toDrawable, signatureWidth, certStampSize, stampSpec, STAMP_INKS, STAMP_PAGE_PT } from './items.js';
import { stampArt } from './stamp-art.js';
import { isMark, markDrawable } from './marks.js';
import { handPng, handWidth, textPng, readPngDataUrl, isEmptySpot } from './render.js';
import { setupToolbar, syncTextBar } from './toolbar.js';
import { setupClipboard } from './clipboard.js';
import { addedItems, itemsForAsk, readRemoveInput, pickItems, nothingToRemove } from './remove.js';
import { scrollBehavior, prefersReducedMotion } from '../motion/index.js';

let host = null;
let cache = null;
let previewRun = 0;
let signing = 0;
let sides = new Map(); // the party the person chose in each document, when the host keeps none: document id -> role
let asking = null; // ends the question that is open, if any
let asked = null; // the previews of the open question, drawn again after each render: { spots, onPick, live }

const cancelled = () => ({ ok: false, reason: 'cancelled' });

const ok = () => ({ ok: true });

/* host: {
     docId(): the id of the open document, side(): the party the person chose in it ('' if none), setSide(role): keeps it for the document,
     state(): the document ({ pages: [{ id, src, n, rot, adds }], fills: { [page id]: [what Rellenar por mí wrote] } }), isReal(), details(): { name, dni },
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
  // a click outside a question at the foot of the page (Elige dónde firmar) closes it; so does a request sent from the ask box. Capture: before the click does anything else.
  // On the pages the click only closes it: it does not also start a text there. A question in the chat stays until it is answered, Esc or a request
  document.addEventListener('click', e => {
    if (!asking || asking.chat || e.target.closest?.('.toast, .signprev, #layer, .ask')) return;
    if (e.target.closest?.('#pages')) { e.stopPropagation(); e.preventDefault(); }
    endQuestion();
  }, true);
  document.addEventListener('submit', () => endQuestion(), true);
}

/* Closes the question that is open, if any, as Esc does: its previews go and it answers nothing. */
export function endQuestion() {
  if (!asking) return;
  const t = document.querySelector('.toast');
  if (t?._gone) t.remove();
  asking(null);
}

const savedSide = () => (host.side ? host.side() : sides.get(docId())) || '';
function keepSide(role) {
  if (host.setSide) host.setSide(role);
  else sides.set(docId(), role);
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
    return written.map(f => ({ page: k, ...seenBox(p, f), text: f.value.trim(), added: true }));
  });
}

/* A box in points of the unturned page (y from its bottom: { x, y, w, h }) in % of the page as it is seen: { x, x1, y, y0, y1 }. */
function seenBox(p, f) {
  const { w: W, h: H, rot } = pageGeometry(p);
  const [sw, sh] = rot % 180 ? [H, W] : [W, H];
  const w = f.w || 0;
  const h = f.h || 0;
  const cx = f.x + w / 2;
  const cy = H - (f.y + h / 2);
  const [px, py] = rot === 90 ? [H - cy, cx] : rot === 180 ? [W - cx, H - cy] : rot === 270 ? [cy, W - cx] : [cx, cy];
  const [hw, hh] = rot % 180 ? [h / 2, w / 2] : [w / 2, h / 2];
  return { x: ((px - hw) / sw) * 100, x1: ((px + hw) / sw) * 100, y: (py / sh) * 100, y0: ((py - hh) / sh) * 100, y1: ((py + hh) / sh) * 100 };
}

const pagesKey = state => JSON.stringify(state.pages.map(p => [p.id, p.rot || 0]));

/* What the open document says about its sites: { value, spots, lines, roles, areas, mine, pages }. value is the choice: { spot } | { ask, roles? } | { none } (see chooseSpot);
   spots every site, roles the parties the sites name, areas where the text of each party is, mine the party the details settle ('' if none),
   pages the pages it was read from (pagesKey). Kept while the pages, the added texts and the details stay the same. */
async function read() {
  const state = host.state();
  const details = host.details();
  const added = [...textsAdded(state), ...filledLines(state)];
  const key = JSON.stringify([state.pages.map(p => [p.id, p.rot || 0]), added.map(l => [l.page, l.text]), details.name, details.dni]);
  if (cache?.key === key) return cache;
  let value;
  let spots = [];
  let lines = [];
  let roles = [];
  let areas = [];
  try {
    const found = await findSignSpots(state.pages);
    spots = allSpots(found);
    lines = [...found.lines, ...added];
    value = chooseSpot({ spots, lines }, details);
    roles = partiesOf(spots);
    areas = partyAreas({ spots, lines });
  } catch (e) {
    captureError(e);
    value = { none: true };
  }
  cache = { key, value, spots, lines, roles, areas, mine: roleOfChoice(value, roles), pages: pagesKey(state) };
  return cache;
}

const choose = async () => (await read()).value;

const docId = () => String(host.docId?.() ?? '');

/* One site: that one; several: the person chooses among them. */
const among = list => (list.length === 1 ? { spot: list[0] } : { ask: list });

/* The choice with the party the person already chose in this document (when filling or signing): the sites of that party. */
async function decide() {
  const { value, roles } = await read();
  const party = roles.find(r => r.role === savedSide());
  return party ? among(party.spots) : value;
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

/* The «Firma aquí» button of a preview: a solid accent pill with a pen at its left edge (.signpill in styles.css), so the pale signature reads as a
   place to press and not as one already signed. It is part of the preview's button (pressing it signs there) and goes with it; it is never an element
   of the page, so the download and the thumbnails never draw it. aria-hidden: the button already says «Firma aquí». */
const PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>';
const signTab = () => `<span class="signtab signpill" aria-hidden="true">${PEN}<span>${document.documentElement.lang === 'en' ? SIGN_EN['Firma aquí'] : 'Firma aquí'}</span></span>`;

/* The button stays on the page and clear of the preview on its left (the other party's, in a side question): with no room there, it moves right
   and overlaps the start of its own preview. Worked out in layout units of the page (offsetWidth, the % of left and top), so neither its entry
   animation nor a zoom of the page (both transforms) changes it, and again whenever the page changes size. The margin is in the preview's own
   units, scaled by --s. */
function previewBox(b, W, H) {
  const s = parseFloat(b.style.getPropertyValue('--s')) || 1;
  const w = b.offsetWidth * s, h = b.offsetHeight * s;
  const x = (parseFloat(b.style.left) / 100) * W, y = (parseFloat(b.style.top) / 100) * H;
  const left = b.dataset.align === 'start' ? x : x - w / 2;
  return { s, left, right: left + w, top: y - h / 2, bottom: y + h / 2, middle: y };
}
function keepTabsOnSheet(buttons, sheet) {
  const W = sheet.clientWidth, H = sheet.clientHeight;
  if (!W) return;
  const boxes = buttons.map(b => previewBox(b, W, H));
  buttons.forEach((b, i) => {
    const tab = b.querySelector('.signtab');
    tab.style.marginRight = '';
    const own = boxes[i];
    const margin = parseFloat(getComputedStyle(tab).marginRight) || 0;
    const tabLeft = own.left - margin * own.s - tab.offsetWidth;
    const top = own.middle - tab.offsetHeight / 2, bottom = own.middle + tab.offsetHeight / 2;
    const left = boxes.filter((r, j) => j !== i && r.right <= own.left + 1 && r.bottom > top && r.top < bottom)
      .reduce((most, r) => Math.max(most, r.right + 4), 4);
    const shift = left - tabLeft;
    if (shift > 0) tab.style.marginRight = `${margin - shift / own.s}px`;
  });
}

/* Keeps the buttons of the previews on each page while the previews are there. */
let tabsWatch = null;
function watchTabs() {
  tabsWatch?.disconnect();
  const sheets = [...document.querySelectorAll('#pages .sheet .content')].filter(c => c.querySelector(':scope > .signprev'));
  const fit = () => {
    if (typeof document === 'undefined' || !document.querySelector('#pages .signprev')) { tabsWatch?.disconnect(); tabsWatch = null; return; }
    sheets.forEach(c => keepTabsOnSheet([...c.querySelectorAll(':scope > .signprev')], c));
  };
  fit();
  document.fonts?.ready?.then(fit);
  if (typeof ResizeObserver !== 'function') return;
  tabsWatch = new ResizeObserver(fit);
  sheets.forEach(c => tabsWatch.observe(c));
}

/* The signature as a preview at each site; pressing one calls onPick(spot, fitted), by default signing there.
   live(): false once the previews are no longer wanted (the question ended, another render), so they are not drawn late.
   sideOf(spot): the party of a site, when the question names them, so each preview is named by its side («Firma aquí: arrendatario»). */
async function showPreview(spots, live, onPick = (spot, s) => place(spot, s), sideOf = () => null) {
  const fitted = await Promise.all(spots.map(geometry));
  if (!live()) return null;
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
    const side = sideOf(spot);
    b.setAttribute('aria-label', side ? `Firma aquí: ${side}` : 'Firma aquí');
    b.title = 'Firma aquí';
    b.innerHTML = host.signatureHtml() + signTab();
    b.onclick = e => { e.stopPropagation(); clearPreview(); document.querySelector('.toast')?.remove(); onPick(spot, s); };
    c.appendChild(b);
    first ||= b;
  });
  watchTabs();
  return first;
}

/* Shows where the signature goes before it goes there: when el is out of view, the page scrolls it to the middle (at once with reduced motion).
   Resolves once the scroll has had its time; null when el is already in view or not laid out (nothing to wait for). */
const SCROLL_MS = 450;
export function revealEl(el) {
  const r = el?.getBoundingClientRect?.();
  if (!r || !r.height) return null;
  const view = el.closest('#pages')?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
  const foot = document.querySelector('.ask')?.getBoundingClientRect().height ?? 0; // the ask box lies over the foot of the page
  if (r.top >= view.top && r.bottom <= view.bottom - foot) return null;
  el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  return prefersReducedMotion() ? Promise.resolve() : new Promise(res => setTimeout(res, SCROLL_MS));
}

/* A brief accent ring on a site of a page ({ page, x, y } in %, its centre), brought into view first. Resolves when the signature can go there. */
export async function revealSite(at) {
  const c = at && sheetOf(at.page);
  if (!c) return;
  const mark = document.createElement('span');
  mark.className = 'signspot';
  mark.setAttribute('aria-hidden', 'true');
  mark.style.left = `${at.x}%`;
  mark.style.top = `${at.y}%`;
  c.appendChild(mark);
  setTimeout(() => mark.remove(), 1600);
  await revealEl(mark);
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
      const fitted = await geometry(choice.spot);
      await revealSite(fitted);
      await place(choice.spot, fitted);
      keepPlacedInView();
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
  keepPlacedInView();
  return ok();
}

/* After signing, the signature stays in view when the page moved under it (a render, the keyboard closing). */
function keepPlacedInView() {
  const el = host.selected?.()?.el;
  if (el) revealEl(el);
}

/* The signature site under a click on a real page, from the sites already read (sync, so a click elsewhere still starts a text at once): the spot, or null.
   at: { page, x, y } in % of the page; pad: { x, y } in % of the page added around each site. A site of the other party, once the side is settled
   (chosen in this document or by the details), is no site for this click; nor is a site that already has a signature on it. */
export function signSpotAt(at, pad) {
  if (!host?.isReal() || !cache?.spots?.length || cache.pages !== pagesKey(host.state())) return null;
  const spot = spotUnder(cache.spots, cache.lines, at, pad);
  if (!spot) return null;
  const side = savedSide() || cache.mine;
  const party = cache.roles.find(r => r.spots.includes(spot));
  if (side && party && party.role !== side && cache.roles.some(r => r.role === side)) return null;
  const b = spotArea(spot, cache.lines);
  const signed = (host.state().pages[spot.page]?.adds || []).some(a => (a.t === 'sig' || a.t === 'cert') && a.x >= b.x0 - pad.x && a.x <= b.x1 + pad.x && a.y >= b.y0 - pad.y && a.y <= b.y1 + pad.y);
  return signed ? null : spot;
}

/* The other party's signature site under a click, once the side is settled: { spot, role }, or null. A click there must not start an
   empty text: the app says the site is theirs and offers to send it to them. */
export function theirSpotAt(at, pad) {
  if (!host?.isReal() || !cache?.spots?.length || cache.pages !== pagesKey(host.state())) return null;
  const spot = spotUnder(cache.spots, cache.lines, at, pad);
  if (!spot) return null;
  const side = savedSide() || cache.mine;
  const party = cache.roles.find(r => r.spots.includes(spot));
  return side && party && party.role !== side && cache.roles.some(r => r.role === side) ? { spot, role: party.role } : null;
}

/* A click on a signature site: the saved signature goes there, fitted as Firmar por mí fits it, in one undo step; with none saved,
   the signature window first and the signature there once it is saved. The site's party becomes the person's side when none was chosen. */
export async function signAtSpot(spot) {
  if (!host.hasSignature()) return host.openSignature(() => signAtSpot(spot));
  endQuestion();
  clearPreview();
  const party = cache?.roles.find(r => r.spots.includes(spot));
  if (party && !savedSide()) keepSide(party.role);
  signing += 1;
  try {
    await place(spot);
  } finally {
    signing -= 1;
  }
  return ok();
}

/* One question to the person, at the foot of the page: with choice.roles, «¿Firmas como arrendador o como arrendatario?» (or the text of ask) with one button
   per party; otherwise «Elige dónde firmar» with Cancelar. With preview, each site of choice.ask shows the signature, and pressing it answers too.
   Resolves { party }, { spot, fitted } or null when the person closes it (Esc, Cancelar, a click outside it, a request from the ask box, another document,
   or another message takes its place). The previews go whenever it ends. */
function question(choice, preview, ask = askSide) {
  asking?.(null);
  previewRun += 1; // a preview of one clear site still on its way is not drawn over the question
  clearPreview();
  return new Promise(resolve => {
    let stopChat = null;
    const end = answer => {
      if (asking !== end) return;
      asking = null;
      asked = null;
      clearPreview();
      stopChat?.();
      resolve(answer);
    };
    asking = end;
    const close = () => end(null);
    if (preview) {
      // the sites are on the page: a thread over it (a phone, after the questions of the fill) folds so they show
      if (!choice.roles) host.foldThread?.();
      const sideOf = spot => choice.roles?.find(r => r.spots.includes(spot))?.name ?? null;
      asked = { spots: choice.ask, onPick: (spot, fitted) => end({ spot, fitted }), live: () => asking === end, sideOf };
      showPreview(asked.spots, asked.live, asked.onPick, asked.sideOf).then(first => first?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' }));
    }
    if (!choice.roles) return host.toast('Elige dónde firmar', false, { label: 'Cancelar', fn: close, stay: true, gone: close });
    const buttons = choice.roles.map(party => ({ label: party.name, fn: () => end({ party }) }));
    const text = ask(choice.roles.map(r => r.name));
    // In the conversation of the box when the app has it: one chip per party, or the party typed in the box.
    stopChat = host.chatQuestion?.(text, buttons, close) ?? null;
    if (stopChat) { end.chat = true; return undefined; }
    return host.toast(text, false, { buttons, stay: true, gone: close });
  });
}

/* Asks until there is one site: the party, then the site when that party has several. The party chosen stays for the document.
   Resolves { spot, fitted } or null when the person closes the question. */
async function askWhere(choice) {
  let answer = await question(choice, true);
  while (answer?.party) {
    keepSide(answer.party.role);
    const next = among(answer.party.spots);
    if (next.spot) return { spot: next.spot };
    answer = await question(next, true);
  }
  const party = answer && choice.roles?.find(r => r.spots.includes(answer.spot));
  if (party) keepSide(party.role);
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

/* True while Firmar por mí is finding the site, asking the side (also the question of Rellenar por mí) or placing the signature: the window closes before the signature is on the page,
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
  keepSide(answer.party.role);
  const next = among(answer.party.spots);
  return next.spot ? siteOf(next.spot) : null;
}

/* After each render (which takes every preview off the page): the sites are read when they are not yet; the previews of an open question come back; otherwise, with a saved signature and one clear site,
   the site shows the signature as a preview and pressing it signs there, until the document has had a signature. Once one was placed, removing it
   or undoing it leaves no preview behind: the person took it away. */
export async function showSignPreview() {
  const run = ++previewRun;
  if (asking) {
    if (asked) await showPreview(asked.spots, asked.live, asked.onPick, asked.sideOf);
    return;
  }
  const state = host?.state();
  if (state?.pages?.some(p => p.adds?.some(a => a.t === 'sig'))) state.signedOnce = true;
  if (host?.isReal()) await read(); // the sites, read ahead so a click on one signs there (signSpotAt)
  if (run !== previewRun) return;
  if (!host?.isReal() || !host.hasSignature() || !host.canSign() || state?.signedOnce) return;
  const choice = await decide();
  const live = () => run === previewRun && !asking && host.canSign() && !host.state()?.signedOnce;
  if (!choice.spot || !live()) return;
  await showPreview([choice.spot], live);
}

/* Before Rellenar por mí: the party whose blanks are the person's. candidates: [{ page, spot }], page one of the document's pages and spot a blank
   ({ x, y, w, h } in points of the unturned page, y from its bottom). When the sites name two or more parties and a blank is in the text of one of them,
   the party is the one already chosen in this document, the one the details in the document's own text settle, or the person's answer to
   «¿Rellenas como arrendador o como arrendatario?»; the answer stays for the document, also for signing. Resolves keep(page, spot): false for a blank
   of another party; or null when the person closes the question. */
export async function sideForFill(candidates) {
  const all = () => true;
  if (!host?.isReal()) return all;
  const { roles, areas, mine } = await read();
  if (roles.length < 2 || !areas.length) return all;
  const pages = host.state().pages;
  const owner = (page, spot) => partyAt(areas, { page: pages.findIndex(p => p.id === page.id), y: seenBox(page, spot).y });
  if (!candidates.some(c => owner(c.page, c.spot))) return all;
  let role = savedSide();
  if (!roles.some(r => r.role === role)) role = mine;
  if (!role) {
    const answer = await question({ roles }, false, askFillSide);
    if (!answer?.party) return null;
    role = answer.party.role;
    keepSide(role);
  }
  return (page, spot) => [role, ''].includes(owner(page, spot));
}

/* The side the person names in the box («soy el arrendatario», or the answer to the fill's own question): kept for this document, so
   neither Rellenar por mí nor Firmar por mí asks it again. Returns the role kept, or ''. Words match without their gender or plural. */
export async function claimSide(word) {
  if (!host?.isReal() || !word) return '';
  const stem = w => String(w).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/(es|as|os|a|o)$/, '');
  try {
    const { roles } = await read();
    const found = roles.find(r => stem(r.role) === stem(word));
    if (!found) return '';
    keepSide(found.role);
    return found.role;
  } catch (e) {
    captureError(e);
    return '';
  }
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
    if (d.kind === 'stampart') {
      const art = stampArt(d.spec);
      const { bytes, w, h } = readPngDataUrl(art.src);
      const width = (art.wPt / STAMP_PAGE_PT) * d.s;
      return { kind: 'image', x: d.x, y: d.y, w: width, h: width * (h / w), png: bytes };
    }
    return d;
  };
  const out = [];
  for (const page of pages) {
    const list = [];
    for (const a of page.adds || []) {
      const d = isMark(a.t) ? markDrawable(a) : toDrawable(a, saved);
      if (d) list.push(await resolve(d));
    }
    out.push(list);
  }
  return out;
}

/* The company stamp: what it shows from a placed or saved stamp, its picture (the page shows the same one the download draws) and its width at
   scale 1 in % of the page width. */
export { stampSpec, STAMP_INKS, stampArt };
export const stampWidth = art => (100 * art.wPt) / STAMP_PAGE_PT;

/* The text bar follows the selection: the prototype calls this each time the selection changes. */
export { syncTextBar, isEmptySpot };

/* The attributes the page puts on an added text so sign.css can show its alignment, weight and ink. */
export function textAttrs(item) {
  const f = textFormat(item);
  return ` data-align="${f.align}" data-color="${f.color}"${f.bold ? ' data-bold="1"' : ''}`;
}

/* Several added elements chosen together: the dragged box, the move and the removal of the group (see group.js). */
export { keyOf, parseKey, boxFrom, touches, toggleKey, moveGroup, removeMany } from './group.js';

/* Dibujar, Resaltar, Tapar and Tachar: what the page shows of a mark and the drawing of a new one (marks.js, draw.js). */
export { isMark, markHTML, markStyle, MARK_KINDS } from './marks.js';
export { drawMark } from './draw.js';
export { installCursors, setHighlightColor, setInkColor, buttonImage } from './cursors.js';
export { HL_COLORS, hlRgba, INK_COLORS } from './marks.js';
