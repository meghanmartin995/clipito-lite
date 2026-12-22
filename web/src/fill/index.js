/* Root of the fill module: creates the store, the client and the view, registers the actions and answers the prototype. */
import { register } from '../actions.js';
import { getClientId } from '../client-id.js';
import { captureError } from '../sentry.js';
import { findCovers, findPageText, findFormFields, findPageBlanks, findPageCells, pageGeometry, renderPage, textWidth, DAMAGED, NOT_PDF } from '../pdf/index.js';
import { scrollBehavior } from '../motion/index.js';
import { createDetailsStore } from './details-store.js';
import { createMeClient } from './me-client.js';
import { DETAILS_CHANGE, DETAILS_KEEP, DETAILS_LEAVE, DETAILS_OK, DETAILS_ONE, DETAILS_PASTE, DETAILS_PASTE_HINT, DETAILS_USE, DETAILS_WILL_USE, EMAIL_WRONG, ID_WRONG, SAVE_ASK, SAVE_NO, SAVE_YES, CHANGED_ALSO, DATE_PUT, GUIDE_DONE, GUIDE_FILLED, GUIDE_SKIP, GUIDE_STOPPED, leftBlank, DATE_ASK, DATE_WHICH, DATE_YES, DATE_OTHER, DATE_BAD, DATE_PROMPT, FORGOTTEN, GO_TO_CUT, NOT_DELETED, NOT_FOUND, NOT_REPLACED, NOT_SAVED, NOTHING_TO_FILL, SAVED, filledTooLong, tooLongText } from './strings.js';
import {
  BLANK_KINDS, DATE_KEY, DETAIL_KEYS, TEXT_KEY, applyEdits, blankSpots, cleanDetail, coverBox, dateValue, readDate, longDate, detailKey, findMatches, fitFill, findSpots, firstCut, fillSpots, shifted, matchBox, missingKeys, neededKeys,
  lineLayouts, realignFills, replaceMatches, toMarks, underEdit, updateFills,
} from './service.js';
import { DETAIL_LABELS, createFillView } from './view.js';
import { createContactsStore } from './contacts-store.js';
import { createFieldsClient } from './fields-client.js';
import { createGuide } from './guide.js';
import { DETAIL_MISSING, DETAIL_PROMPTS, DETAIL_QUESTIONS, askMany, labeledDetails, putLine, readAll, readDetails, roleIn } from './details-chat.js';
import { commandKind, plain, replyKind } from '../replies.js';
import { chatLanguage } from '../chat-lang.js';
import { extractLocal } from './extract.js';
import {
  fold, DETAIL_FIELDS, LOW_CONFIDENCE, MAP_VERSION, contactIn, fieldOfLabel, fitForMap, hidesData, fillFromContact, mapPages, mapSpots, maskText, mergeMap, needsSide, openParties,
  rulesMap, textHash, withSide,
} from './fieldmap.js';

export { FILL_EN, FILL_PATTERNS } from './strings.js';
export { applyEdits } from './service.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const invalid = () => ({ ok: false, reason: 'invalid_input' });
const done = () => ({ ok: true });
/* What an action answers when the person closes the window it opened without going on: the ask box stops there. */
const cancelled = () => ({ ok: false, reason: 'cancelled' });
const isBlank = value => typeof value !== 'string' || !value.trim();
// «pon la fecha», «añade la fecha de hoy», «add date», «put today's date»: an order that names the date (text already plain())
const DATE_ORDER = /\b(?:fecha|date)\b/;
const emptyDetails = () => Object.fromEntries(DETAIL_KEYS.map(key => [key, '']));
const pageKey = page => `${page.src}:${page.n}`;
const realPages = doc => {
  const seen = new Set();
  return (doc.pages ?? []).filter(p => p.src && !seen.has(p.id) && seen.add(p.id));
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/* host: { doc(), change(mutate, message, action?): action is the notice's button ({ label, fn }) instead of Deshacer, push(), save(), toast(text), modal(html), close(), idle(), toMissing(),
   onDetails(details), certificate(), savedSigning(), savedOther(): files, sends or an own key kept, forgotten(), savedChanged(),
   sample: { fill(), replaceText(a, b), findText(t), detailsChanged(old, next) },
   askUserOther(input), side(candidates): before filling, which blanks are the person's (see sideForFill in sign/): keep(page, spot), or null when the person
   closes the question } */
export function startFill(host) {
  const baseUrl = import.meta.env.VITE_API_URL || DEFAULT_API_URL;
  const store = createDetailsStore();
  // the saved details are decrypted once at start: the app learns them then (a few ms after the page opens)
  store.ready.then(() => { host.onDetails(store.find()); host.savedChanged?.(); });
  const me = createMeClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args), clientId: getClientId });
  const view = createFillView({ modal: host.modal, close: host.close, push: host.push });

  /* `${src}:${n}` -> { items, spots, blanks }: what a page has, read once and page by page. blanks: every blank pdf/ finds drawn
     on the page (blankSpots), also the ones whose label names no detail (key null). */
  const scanned = new Map();
  const jobs = new Map();
  const fieldsOf = new Map();

  const readFields = src => {
    if (!fieldsOf.has(src)) fieldsOf.set(src, findFormFields(src).catch(error => { fieldsOf.delete(src); throw error; }));
    return fieldsOf.get(src);
  };
  const harmless = error => error?.code === DAMAGED || error?.code === NOT_PDF;

  async function scanPage(page) {
    let items = [];
    let fields = [];
    let blanks = [];
    let cells = [];
    try { items = await findPageText(page); } catch (error) { if (!harmless(error)) captureError(error); }
    try { fields = (await readFields(page.src)).filter(f => f.n === page.n); } catch (error) { if (!harmless(error)) captureError(error); }
    try { [blanks, cells] = await Promise.all([findPageBlanks(page), findPageCells(page)]); } catch (error) { captureError(error); }
    const { w, h } = pageGeometry(page);
    scanned.set(pageKey(page), {
      items, blanks: blankSpots({ blanks }),
      spots: findSpots({ fields, text: items, size: { w, h }, measure: textWidth, blanks, cells }),
    });
  }

  function scanOne(page) {
    const k = pageKey(page);
    if (scanned.has(k)) return Promise.resolve();
    if (!jobs.has(k)) jobs.set(k, scanPage(page).finally(() => jobs.delete(k)));
    return jobs.get(k);
  }

  /* Places the saved fills of a page on the spots found now (see realignFills): true when one moved. Saved without an undo step. */
  function realign(page) {
    const doc = host.doc();
    const list = doc.fills?.[page.id];
    if (!list?.length || !scanned.has(pageKey(page))) return false;
    const { fills, moved } = realignFills(list, spotsOf(page));
    if (!moved) return false;
    doc.fills[page.id] = fills;
    host.save?.();
    return true;
  }

  /* Reads the pages one by one, so the document stays usable meanwhile, and places their saved fills again.
     Resolves true when a saved fill moved, so the page is drawn again. */
  async function scan(pages) {
    let moved = false;
    for (const page of pages) {
      if (!page.src) continue;
      if (scanned.has(pageKey(page))) { moved = realign(page) || moved; continue; }
      await scanOne(page);
      moved = realign(page) || moved;
      await tick();
    }
    return moved;
  }

  // a blank inside a text the person changed is gone with that text: nothing to fill there
  const spotsOf = page => {
    const spots = scanned.get(pageKey(page))?.spots ?? [];
    const edits = host.doc().pdfEdits?.[page.id];
    return edits?.length ? spots.filter(spot => !underEdit(spot, edits)) : spots;
  };
  const allSpots = doc => realPages(doc).flatMap(spotsOf);
  const isReal = () => host.doc().pages.some(p => p.src);
  const details = () => store.find();

  /* Keys the document asks for, as [key, label]. */
  const needed = doc => neededKeys(allSpots(doc)).map(key => [key, DETAIL_LABELS[key]]);

  /* Keys a spot of the document still lacks: the details, then 'date' when a date blank is empty (today's date is fill work too).
     Pages not read yet count as missing, so the button still says Rellenar por mí. */
  function missing(doc) {
    const lacking = new Set();
    for (const page of realPages(doc)) {
      if (!scanned.has(pageKey(page))) lacking.add('scan');
      for (const spot of spotsOf(page)) {
        const fill = doc.fills?.[page.id]?.find(f => f.id === spot.id);
        if (!fill?.theirs && isBlank(fill?.value) && !doc.skipped?.includes(spot.key)) lacking.add(spot.key);
      }
    }
    return [...DETAIL_KEYS.filter(key => lacking.has(key)), ...[DATE_KEY, 'scan'].filter(key => lacking.has(key))];
  }

  /* Saves the details of this browser and tells the prototype; false if the browser could not keep them. */
  function persist(next) {
    const result = store.save(next);
    host.onDetails(store.find());
    host.savedChanged?.();
    return result.ok;
  }

  /* The keys of the person's details (name, DNI, email, phone, IBAN) that the document's own text already holds. */
  function printedDetails(doc, next) {
    const text = fold(realPages(doc).map(page => (scanned.get(pageKey(page))?.items ?? []).map(it => it.str).join(' ')).join(' '));
    const squeeze = v => v.replace(/[\s.-]/g, '');
    const flat = squeeze(text);
    // only when the document names her: a number alone may be a sample or someone else's that happens to match
    const name = fold(next?.name);
    if (name.length < 5 || !text.includes(name)) return new Set();
    return new Set(['name', 'dni', 'email', 'phone', 'iban'].filter(key => {
      const value = fold(next?.[key]);
      if (value.length < 5) return false;
      return key === 'name' || flat.includes(squeeze(value));
    }));
  }

  /* Puts the details in every spot of the person's (keep, see side in the host); a value the person typed in a spot stays.
     The blanks of another party stay empty, marked theirs: they are not missing, and whoever signs for that party fills them. */
  function apply(next, mineKeep = () => true, extra = {}, { quiet = false, date = null } = {}) {
    const doc = host.doc();
    // a detail of hers the document already prints («LA CLIENTA: Dña. Lucía Gómez, con DNI 48392716A») is not asked for in a blank:
    // that blank is someone else's (the studio's signer), and stays empty for them
    const printed = printedDetails(doc, next);
    const keep = (page, spot) => mineKeep(page, spot) && !printed.has(spot.key);
    extra = Object.fromEntries(Object.entries(extra).map(([id, list]) => [id, list.filter(spot => !printed.has(spot.key))]));
    const fills = { ...(doc.fills ?? {}) };
    for (const page of realPages(doc)) {
      const spots = spotsOf(page);
      const more = extra[page.id] ?? [];
      if (!spots.length && !more.length) continue;
      const before = doc.fills?.[page.id] ?? [];
      // a blank the map gives to the person without its key (extra) is hers, not theirs: one fill for it, not an empty one under hers
      const hers = new Set(more.map(spot => spot.id));
      const theirs = spots.filter(spot => !keep(page, spot) && !hers.has(spot.id)).map(spot => before.find(f => f.id === spot.id && f.theirs) ?? { ...spot, value: '', theirs: true });
      const ids = new Set([...spots, ...more].map(spot => spot.id));
      // The guided fill's values in other blanks stay; the person's details go in the blanks of the map that are theirs (extra).
      const others = before.filter(f => !ids.has(f.id));
      const added = more.map(spot => ({ ...spot, value: before.find(f => f.id === spot.id)?.value || spot.value }));
      fills[page.id] = [...fillSpots(spots.filter(spot => keep(page, spot)), next, before, date), ...theirs, ...others, ...added];
    }
    // only the values that change come in with the typing animation: Sí to the date adds the date, it does not type the rest again
    const was = new Map(Object.values(doc.fills ?? {}).flat().map(f => [f.id, f.value]));
    const changed = new Set(Object.values(fills).flat().filter(f => !isBlank(f.value) && was.get(f.id) !== f.value).map(f => f.key));
    const lacking = Object.values(fills).flat().some(f => !f.theirs && isBlank(f.value) && !doc.skipped?.includes(f.key));
    const cut = lacking ? null : firstCut(fills, textWidth);
    host.change(S => {
      S.fills = fills;
      S.filledOnce = true;
      S.filledAt = Date.now();
      if (S.stage === 'fill') S.stage = 'sign';
    }, lacking ? 'Rellenado' : cut ? filledTooLong(cut.key) : 'Rellenado con tus datos', cut ? goToCut : undefined);
    view.typeIn(changed);
    if (lacking && !quiet) setTimeout(host.toMissing, 500);
  }

  /* ---------- the field map and the guided fill (#224) ---------- */

  const fields = createFieldsClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args), clientId: getClientId, ownKey: () => host.ownKey?.() ?? '' });
  const contacts = createContactsStore();
  let contactList = [];
  const refreshContacts = () => contacts.contacts().then(list => { contactList = list; host.savedChanged?.(); });
  refreshContacts();

  /* `${page keys}` -> Promise of { map, lookup, hash, pageIds, spots }: the map of a document, read once per visit and kept per
     template in this browser. */
  const maps = new Map();
  const MAX_MAP_IMAGES = 3;
  const MAP_IMAGE_WIDTH = 700;
  const MAX_MAP_IMAGE_CHARS = 400000;
  const fieldMap = doc => {
    const pages = realPages(doc);
    if (!pages.length) return Promise.resolve(null);
    const key = pages.map(pageKey).join('|');
    if (!maps.has(key)) maps.set(key, buildMap(doc, pages).catch(error => { captureError(error); maps.delete(key); return null; }));
    return maps.get(key);
  };

  async function buildMap(doc, pages) {
    await scan(pages);
    const read = pages.map(page => ({ n: doc.pages.indexOf(page) + 1, ...scanned.get(pageKey(page)) }));
    const { spots, lookup } = mapSpots(read);
    if (!spots.length) return null;
    const keyed = new Map(spots.filter(s => lookup[s.id].spot.key && lookup[s.id].spot.key !== TEXT_KEY).map(s => [s.id, lookup[s.id].spot.key]));
    const rules = rulesMap(spots, keyed);
    const hash = textHash(`${read.map(r => (r.items ?? []).map(it => it.str).join(' ')).join('\n')}|${spots.map(s => s.id).join(',')}`);
    // the questions of the map are in the chat's language: an English chat keeps its own map
    const english = chatLanguage.current() === 'en';
    const mapKey = english ? `${hash}:en` : hash;
    let ai = await contacts.map(mapKey, MAP_VERSION);
    // The API reads documents with drawn blanks, blanks of free text (asked by the words around them) or more than one party; a
    // plain form with known labels is left to the rules.
    if (!ai && (spots.some(s => BLANK_KINDS.includes(s.kind) || lookup[s.id].spot.key === TEXT_KEY) || rules.parties.length)) {
      const saved = details();
      const mask = text => maskText(text, saved);
      host.reading?.(true);
      // a long document goes cut to what the map reads: the lines nearest its spots, and its first 150 spots
      const fitted = fitForMap(mapPages(read, mask), spots.map(s => ({ ...s, label: mask(s.label).slice(0, 200), heading: mask(s.heading).slice(0, 120) })));
      const result = await fields.map({
        pageCount: doc.pages.length,
        pages: fitted.pages,
        spots: fitted.spots,
        images: await pageImages(pages, read, spots, saved),
        ...(english ? { lang: 'en' } : {}),
      }).finally(() => host.reading?.(false));
      if (result.ok) {
        ai = result.map;
        contacts.saveMap(mapKey, MAP_VERSION, ai);
      }
    }
    return { map: mergeMap(ai, rules), lookup, hash, pageIds: pages.map(p => p.id), spots: Object.fromEntries(spots.map(s => [s.id, s])) };
  }

  /* Up to 3 pages with blanks as low-resolution JPEGs for the map, with white boxes over the person's details and over the numbers
     that identify someone (DNI, NIE, IBAN, email, phone). A page that cannot be drawn, or is turned, goes without an image. */
  async function pageImages(pages, read, spots, saved) {
    const images = [];
    for (const [i, r] of read.entries()) {
      if (images.length >= MAX_MAP_IMAGES) break;
      if (!spots.some(s => s.page === r.n) || pages[i].rot) continue;
      try {
        const canvas = await renderPage(pages[i], MAP_IMAGE_WIDTH / (globalThis.devicePixelRatio || 1));
        const k = canvas.width / pageGeometry(pages[i]).w;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        for (const it of r.items ?? []) {
          if (!hidesData(it.str, saved)) continue;
          ctx.fillRect(it.x * k - 1, canvas.height - (it.y + it.size) * k - 1, it.w * k + 2, it.size * 1.3 * k + 2);
        }
        const data = canvas.toDataURL('image/jpeg', 0.6).split(',')[1];
        if (data && data.length <= MAX_MAP_IMAGE_CHARS) images.push({ page: r.n, media_type: 'image/jpeg', data });
      } catch {
        // without the image the map still reads the text
      }
    }
    return images;
  }

  /* The map's entries for a side, each with its label and kind. */
  const entriesFor = (info, side) => withSide(info.map, side, info.spots).spots.map(s => {
    const at = info.lookup[s.id];
    // a part of a date («a __ de ____ de 20__»): the parts on one line are asked as one date
    const part = at?.spot?.part ? { part: at.spot.part, sep: at.spot.sep, century: at.spot.century, run: `${at.pageIndex}:${Math.round(at.spot.y)}` } : {};
    return { ...s, label: info.spots[s.id]?.label ?? '', kind: info.spots[s.id]?.kind, ...part };
  });

  /* The id in the map of a spot of a page. */
  const mapIdOf = (info, page, spot) => {
    const index = info.pageIds.indexOf(page.id);
    return Object.keys(info.lookup).find(id => info.lookup[id].pageIndex === index && info.lookup[id].spot.id === spot.id);
  };

  /* Which spots are the person's by the map: keep(page, spot) for the spots of findSpots, extra(next) for the blanks the map gives to
     the person without a key, and keys, the details those need. A value never goes where the label names another detail. */
  function mineIn(info, side) {
    const byId = new Map(withSide(info.map, side, info.spots).spots.map(s => [s.id, s]));
    const keep = (page, spot) => {
      if (spot.key === 'check') return true;
      const entry = byId.get(mapIdOf(info, page, spot));
      if (!entry) return true;
      if (entry.owner !== 'me' || entry.confidence < LOW_CONFIDENCE) return false;
      return entry.field === spot.key;
    };
    const blanks = [...byId.values()].filter(e => e.owner === 'me' && DETAIL_FIELDS.includes(e.field) && e.confidence >= LOW_CONFIDENCE)
      .map(e => ({ e, at: info.lookup[e.id] })).filter(({ e, at }) => at && (!at.spot.key || at.spot.key === TEXT_KEY) && fieldOfLabel(info.spots[e.id]?.label) === e.field);
    const extra = next => {
      const out = {};
      for (const { e, at } of blanks) {
        if (isBlank(next[e.field])) continue;
        (out[info.pageIds[at.pageIndex]] ||= []).push({ ...at.spot, key: e.field, value: next[e.field].trim() });
      }
      return out;
    };
    return { keep, extra, keys: [...new Set(blanks.map(({ e }) => e.field))] };
  }

  /* The values the document already has in the map's spots: { id: value }. */
  function currentValues(info) {
    const doc = host.doc();
    const out = {};
    for (const [id, { pageIndex, spot }] of Object.entries(info.lookup)) {
      const value = doc.fills?.[info.pageIds[pageIndex]]?.find(f => f.id === spot.id)?.value;
      if (!isBlank(value)) out[id] = value;
    }
    return out;
  }

  /* Puts the guide's values in the document, as one change. They are the other party's or the booking's: marked theirs, so a change
     of the person's details never touches them. */
  function applyValues(info, values) {
    const list = Object.entries(values).filter(([id]) => info.lookup[id]);
    if (!list.length) return;
    host.change(S => {
      for (const [id, value] of list) {
        const { pageIndex, spot } = info.lookup[id];
        const fills = ((S.fills ||= {})[info.pageIds[pageIndex]] ||= []);
        const at = fills.findIndex(f => f.id === spot.id);
        if (at >= 0) fills[at] = { ...fills[at], value, theirs: true };
        else fills.push({ ...spot, key: spot.key ?? 'guided', value, theirs: true });
      }
      S.filledOnce = true;
    }, GUIDE_FILLED);
  }

  let justGiven = []; // the details the person just typed, filled without «Voy a usar»
  const stem = word => fold(word).replace(/(es|as|os|a|o)$/, '');
  const sameRole = (a, b) => stem(a) === stem(b);
  let guided = null; // the map the guide is filling
  let guidedDoc = null; // and its document
  const guide = createGuide({
    // while the box asks for the person's details, the guide's question waits and comes back after them
    ask: (text, buttons, opts) => { if (!detailAsk) host.askInBox?.(text, buttons, opts); },
    say: text => { if (!detailAsk) host.sayInBox?.(doneText(text)); },
    apply: values => { if (guided) applyValues(guided, values); },
    remember: (contact, template) => {
      if (contact) contacts.saveContact(contact).then(refreshContacts);
      if (template && guided) contacts.saveTemplate(guided.hash, template);
    },
    answer: (text, list) => fields.answer({ answer: text, fields: list, today: new Date().toISOString().slice(0, 10) }),
    today: () => new Date(),
    // what the document holds now: a blank filled since the guide started (the date asked after the details) is not asked again
    values: () => (guided && guidedDoc === host.doc() ? currentValues(guided) : {}),
    // Done or stopped is kept with the document: a reload never starts the questions again, only «rellénalo» does.
    ended: how => {
      if (!guidedDoc) return;
      guidedDoc.guide = how;
      if (host.doc() === guidedDoc) host.save?.();
    },
  });

  /* Opens the box with the first question of the document, if anything of it is not the person's. fillFirst: once the person says
     which side is theirs, their details go in first (Rellenar por mí asked for that side). */
  async function startGuide(info, { fillFirst = false } = {}) {
    if (!info || !isReal()) return false;
    const doc = host.doc();
    const side = doc.fieldSide || '';
    const map = withSide(info.map, side, info.spots);
    const roles = needsSide(map) && !side ? (map.parties.filter(p => p.role !== 'otra parte').length >= 2 ? map.parties.map(p => p.role).filter(r => r !== 'otra parte') : openParties(map)) : [];
    guided = info;
    guidedDoc = doc;
    doc.guide = 'asking';
    host.save?.();
    return guide.start({
      entries: entriesFor(info, side), values: currentValues(info), roles, contacts: contactList, template: await contacts.template(info.hash),
      onSide: role => {
        host.doc().fieldSide = role;
        host.claimSide?.(role);
        host.save?.();
        if (fillFirst) fillMine(info, { guide: false });
        return entriesFor(info, role);
      },
    });
  }

  /* After a document opens: its map, and the first question when part of it is someone else's or the booking's. */
  async function prepare() {
    if (!isReal()) return;
    const doc = host.doc();
    if (guide.active() && guidedDoc !== doc) guide.reset(); // the questions were about another document
    // A document whose guide started once (asking, done or stopped) never starts it again by itself: after a reload the box is free.
    if (doc.guide || doc.guided) return;
    const info = await fieldMap(doc);
    if (!info || host.doc() !== doc || doc.guide || guide.active()) return;
    const entries = entriesFor(info, doc.fieldSide);
    if (entries.some(e => e.owner === 'other_party' || e.owner === 'booking')) startGuide(info, { fillFirst: true });
  }

  /* What the ask box sends the guide first: an answer while it asks, or «rellénalo para Ana». true when it took the text. */
  async function take(text) {
    if (detailAsk) return takeDetail(text);
    if (await takeStatement(text)) return true;
    if (guide.active() && guidedDoc !== host.doc()) guide.reset();
    if (guide.active()) return guide.take(text);
    if (!isReal() || !/\bpara\b/i.test(text)) return false;
    const contact = contactIn(text, await contacts.contacts());
    if (!contact) return false;
    const info = await fieldMap(host.doc());
    if (!info) return false;
    const values = fillFromContact(entriesFor(info, host.doc().fieldSide), contact, currentValues(info));
    if (!Object.keys(values).length) return false;
    applyValues(info, values);
    startGuide(info);
    return true;
  }

  /* Fills the document. When details are missing it waits for their window: { ok: true } once they are saved and filled,
     cancelled() when the window is closed without them. With a field map (#224), the person's details go only in the spots of the map
     that are theirs and whose label names that detail; then the ask box asks for the rest. */
  async function fill() {
    if (!isReal()) {
      const outcome = await host.sample.fill();
      return outcome?.ok === false ? outcome : done();
    }
    await scan(host.doc().pages);
    const doc = host.doc();
    guide.reset(); // «rellénalo» starts the questions again from the start, whatever was asked before
    const info = await fieldMap(doc);
    if (!allSpots(doc).length && !info?.entries.length) { host.toast(NOTHING_TO_FILL); return done(); }
    host.openChat?.(); // the fill runs as a conversation in the box
    if (info && needsSide(info.map) && !doc.fieldSide) {
      // The map does not know whose spots are the person's: the box asks first, and fills after the answer.
      startGuide(info, { fillFirst: true });
      return done();
    }
    return fillMine(info);
  }

  /* The person's details in their spots: the side of #180 (host.side) and the map decide which spots are theirs. */
  async function fillMine(info, { guide: ask = true } = {}) {
    await store.ready;
    const doc = host.doc();
    const side = host.side ? await host.side(realPages(doc).flatMap(page => spotsOf(page).map(spot => ({ page, spot })))) : () => true;
    if (!side) return cancelled();
    const mine = info ? mineIn(info, doc.fieldSide) : null;
    const keep = (page, spot) => side(page, spot) && (!mine || mine.keep(page, spot));
    const spots = realPages(doc).flatMap(page => spotsOf(page).filter(spot => keep(page, spot)));
    const lacking = [...new Set([...neededKeys(spots), ...(mine?.keys ?? [])])].filter(key => DETAIL_KEYS.includes(key));
    let filledWith = null; // the details last put in: the end fills again only when they changed
    let date = null; // the date she chose for her date blanks; none until the chat asked
    const finish = (next, { quiet = false } = {}) => {
      const now = JSON.stringify([...DETAIL_KEYS.map(key => next[key] ?? ''), date ? date.toDateString() : '']);
      if (now === filledWith) {
        if (!quiet && missing(host.doc()).some(key => DETAIL_KEYS.includes(key))) setTimeout(host.toMissing, 500);
        return;
      }
      filledWith = now;
      apply(next, keep, mine ? mine.extra(next) : {}, { quiet, date });
    };
    // a date blank of hers still empty: the chat asks for the date at the end
    const wantsDate = () => {
      const now = host.doc();
      return realPages(now).some(page => spotsOf(page).some(spot => spot.key === DATE_KEY && keep(page, spot)
        && isBlank(now.fills?.[page.id]?.find(f => f.id === spot.id)?.value)));
    };
    // Nothing goes in before the person sees it: the saved details are shown first (Usar / Cambiar), the missing ones asked one by one.
    return new Promise(resolve => {
      confirmDetails(DETAIL_KEYS.filter(key => lacking.includes(key)), {
        onEach: next => finish(next, { quiet: true }),
        date: wantsDate,
        onDone: (next, skipped = [], chosen = null) => {
          if (chosen) date = chosen;
          // what she skipped stays empty on purpose: not «Falta 1 dato», no ring on it, and «Rellenado.» says it under
          const blank = skipped.filter(key => DETAIL_KEYS.includes(key) || key === DATE_KEY);
          host.doc().skipped = blank;
          skipNote = leftBlank(blank);
          if (blank.length) filledWith = null; // drawn again: the skipped blanks lose their «falta» mark
          finish(next);
          // the guide asks what is left of the document and ends with «Listo»; without one, «Listo» comes here
          // the guide's «Rellenado.» says what was left blank; when it has nothing to ask and says nothing, it is said here
          if (info && ask && !guide.active()) setTimeout(() => Promise.resolve(startGuide(info)).finally(() => {  if (skipNote && !guide.active()) host.sayInBox?.(doneText(GUIDE_DONE)); }), 600);
          else if (!guide.active()) host.sayInBox?.(doneText(GUIDE_DONE));
          resolve(done());
        },
        onCancel: () => resolve(cancelled()),
      });
    });
  }

  /* ---------- the person's details, asked in the ask box ---------- */

  let skipNote = ''; // «He dejado el IBAN en blanco.»: said once, under the «Rellenado.» of the fill where she skipped it
  const doneText = text => {
    if (!skipNote || !String(text).startsWith(GUIDE_DONE)) return text;
    const note = skipNote; skipNote = '';
    return `${text}\n${note}`;
  };
  let detailAsk = null; // { keys, known, hadSaved, phase: 'confirm' | 'change' | 'missing' | 'save', at, skipped, given, tries, hint, onEach, onDone, onCancel }
  const detailLine = (keys, values) => keys.map(key => values[key]).join(', ');

  /* Asks in the chat for the details keys of a document, one message at a time. With saved ones: «Voy a usar …. ¿Vale?» with Usar and
     Cambiar (given: the keys the person just typed, which need no check), then «¿Cuál es tu teléfono?» for each missing one, saved
     as they come. With none saved: only the questions the document needs, each short («¿Tu nombre y apellidos?»), with
     Saltar and Dejarlo así, and at the end «¿Lo guardo para la próxima vez?»: Tus datos keep them only on Guardar. A DNI/NIE or an email
     that does not look right is asked once more with a hint; the second answer goes in as it is. onEach(next) after every answer once the
     saved ones are accepted (each value shows on its line at once), onDone(next) at the end, onCancel() when the person stops. */
  /* date (optional): () => true while a date blank of hers is empty: after the details (and «¿Lo guardo?») the chat asks
     «¿Pongo la fecha de hoy?» (Sí, Otra fecha, or a date typed), and onDone gets the date as its third argument (null: none). */
  function confirmDetails(keys, { given = justGiven, saved: read = details, onEach = () => {}, onDone = () => {}, onCancel = () => {}, date = null } = {}) {
    if (detailAsk) stopDetails(); // a new request for details ends the one before, which answers cancelled
    const saved = read();
    const known = keys.filter(key => !isBlank(saved[key]) && !given.includes(key));
    const hadSaved = DETAIL_KEYS.some(key => !isBlank(saved[key]));
    host.openChat?.();
    detailAsk = { read, keys, known, hadSaved, phase: known.length ? 'confirm' : 'missing', at: 0, skipped: new Set(), given: {}, tries: {}, hint: '', ack: '', mode: '', many: false, onEach, onDone, onCancel, doc: host.doc?.(), wantsDate: date, date: null, dateAsked: false };
    askDetail();
  }

  // what the flow fills with: the saved details and what the person typed in it (kept apart until Guardar when none were saved)
  const valuesNow = a => ({ ...a.read(), ...a.given });
  const missingNow = () => detailAsk.keys.filter(key => isBlank(valuesNow(detailAsk)[key]) && !detailAsk.skipped.has(key));
  const live = a => detailAsk === a;

  function toMissingPhase(a) {
    a.phase = 'missing';
    a.hint = '';
    a.onEach(valuesNow(a));
    askDetail();
  }

  // the end of the questions: what was given is offered to Tus datos when none were saved, then the document is filled
  function finishDetails(a) {
    if (!live(a)) return;
    if (!a.hadSaved && Object.keys(a.given).length && a.phase !== 'save' && a.phase !== 'date') {
      a.phase = 'save';
      askDetail();
      return;
    }
    if (!a.dateAsked && a.wantsDate?.()) {
      a.dateAsked = true;
      a.phase = 'date';
      a.hint = '';
      a.dateOther = false;
      askDetail();
      return;
    }
    const next = valuesNow(a);
    endDetails();
    a.onDone(next, [...a.skipped], a.date);
  }

  function keepGiven(a) {
    const next = { ...a.read(), ...(a.more ?? {}), ...a.given };
    if (!persist(next)) setTimeout(() => host.toast(NOT_SAVED), 1500);
    a.given = {};
  }

  function acceptOdd(a) {
    const { key, text } = a.pendingOdd; a.pendingOdd = null; a.hint = '';
    if (!a.hadSaved) a.given = { ...a.given, [key]: text };
    else { const next = { ...a.read(), [key]: text }; if (!persist(next)) setTimeout(() => host.toast(NOT_SAVED), 1500); }
    a.onEach(valuesNow(a));
    setTimeout(() => view.glowSpots([key], { scroll: true }), 50);
    askDetail();
  }

  function askDetail(opts = {}) {
    const a = detailAsk;
    if (!a) return;
    const values = valuesNow(a);
    if (a.phase === 'confirm') {
      host.askInBox?.(`${DETAILS_WILL_USE} ${detailLine(a.known, values)}. ${DETAILS_OK}`, [
        { label: DETAILS_USE, fn: () => { if (live(a)) toMissingPhase(a); } },
        { label: DETAILS_CHANGE, fn: () => { if (!live(a)) return; a.phase = 'change'; a.at = 0; askDetail(); } },
      ], opts);
      host.placeholder?.('');
      return;
    }
    if (a.phase === 'change') {
      const key = a.known[a.at];
      if (!key) { toMissingPhase(a); return; }
      host.askInBox?.(`${a.hint ? `${a.hint} ` : ''}${DETAIL_LABELS[key]}: ${values[key]}`, [
        { label: DETAILS_KEEP, fn: () => { if (!live(a)) return; a.at += 1; a.hint = ''; askDetail(); } },
      ], opts);
      host.placeholder?.(DETAIL_PROMPTS[key], key);
      return;
    }
    if (a.phase === 'date') {
      const today = new Date();
      const pick = d => { if (!live(a)) return; a.date = d; finishDetails(a); };
      if (a.dateOther) host.askInBox?.([DATE_WHICH, a.hint].filter(Boolean).join('\n'), [{ label: 'Hoy', fn: () => pick(today) }], opts);
      else host.askInBox?.([DATE_ASK, a.hint || longDate(today)].join('\n'), [
        { label: DATE_YES, fn: () => pick(today) },
        { label: DATE_OTHER, fn: () => { if (!live(a)) return; a.dateOther = true; a.hint = ''; askDetail(); } },
        { label: GUIDE_SKIP, fn: () => { if (!live(a)) return; a.skipped.add(DATE_KEY); finishDetails(a); } },
      ], opts);
      host.placeholder?.(DATE_PROMPT);
      return;
    }
    if (a.phase === 'save') {
      host.askInBox?.(SAVE_ASK, [
        { label: SAVE_YES, fn: () => { if (!live(a)) return; keepGiven(a); finishDetails(a); } },
        { label: SAVE_NO, fn: () => { if (!live(a)) return; a.hadSaved = true; finishDetails(a); } },
      ], opts);
      host.placeholder?.('Responde sí o no');
      return;
    }
    const left = missingNow();
    const key = left[0];
    if (!key) { finishDetails(a); return; }
    const leave = Object.keys(a.given).length || a.skipped.size || a.ack ? [{ label: DETAILS_LEAVE, fn: () => { if (live(a)) finishDetails(a); } }] : [];
    // several missing: one message with all of them, answered in one go as it comes (pasted, in any order); «Uno a uno» asks them one by one
    a.many = a.mode !== 'one' && left.length >= 4;
    if (a.many) {
      host.askInBox?.([askMany(left), a.hint, a.ack].filter(Boolean).join('\n'), [{ label: DETAILS_ONE, fn: () => { if (!live(a)) return; a.mode = 'one'; a.ack = ''; a.hint = ''; askDetail(); } }, ...leave], opts);
      host.placeholder?.(DETAILS_PASTE);
      return;
    }
    const question = a.known.length || a.hadSaved || a.ack ? DETAIL_MISSING[key] : DETAIL_QUESTIONS[key];
    const odd = a.pendingOdd?.key === key;
    if (!odd) a.pendingOdd = null;
    const buttons = odd
      ? [{ label: 'Está bien', fn: () => { if (live(a)) acceptOdd(a); } }, { label: GUIDE_SKIP, fn: () => { if (!live(a)) return; a.pendingOdd = null; a.skipped.add(key); a.hint = ''; askDetail(); } }]
      : [{ label: GUIDE_SKIP, fn: () => { if (!live(a)) return; a.skipped.add(key); a.hint = ''; a.ack = ''; askDetail(); } }, ...leave];
    // the first question says that everything can also come at once
    const first = false; // the paste hint said once in the list of what is needed is enough
    if (first) a.hinted = true;
    // the question on its own line, then what helps with it (muted in the chat): the hint, what was just taken, that all can be pasted
    host.askInBox?.([question, a.hint, a.ack, first ? DETAILS_PASTE_HINT : ''].filter(Boolean).join('\n'), buttons, opts);
    host.placeholder?.(DETAIL_PROMPTS[key], key);
  }

  /* After a request the details did not take (a question to the box): the same question again, under the answer. */
  function reaskDetail() {
    if (!detailAsk) return false;
    if (detailAsk.doc && host.doc?.() !== detailAsk.doc) { stopDetails({ quiet: true }); return false; } // another document: the questions end
    askDetail({ below: true });
    return true;
  }

  function endDetails() {
    detailAsk = null;
    host.placeholder?.('');
    host.clearAskInBox?.();
    if (guide.active()) setTimeout(() => { if (!detailAsk) guide.reask(); }, 0);
  }

  function stopDetails({ quiet = false } = {}) {
    const a = detailAsk;
    if (!a) return;
    endDetails();
    if (!quiet) host.sayInBox?.(GUIDE_STOPPED);
    a.onCancel();
  }

  const HINTS = { dni: ID_WRONG, email: EMAIL_WRONG };

  /* The details in a pasted text, any order and format: the rules of extract.js first, the simpler reading of details-chat.js
     for what they leave. Only keys. */
  function readPasted(text, keys) {
    let local = { values: {} };
    try { local = extractLocal(text, keys.map(key => ({ id: key, label: DETAIL_LABELS[key], kind: key }))); } catch (error) { captureError(error); }
    const simple = readAll(text);
    const values = {};
    for (const key of keys) {
      const value = local.values?.[key] || simple.values[key];
      if (value) values[key] = value;
    }
    return { values, bad: simple.bad.filter(key => !(key in values)) };
  }

  /* What the person typed while a detail is asked: true when it was an answer. Forgiving: «sí», «vale», «usa esos», «cambiar»,
     «salta», «no lo sé», «déjalo así». A question is left to the box (false), which answers it, and the same question comes back
     under its answer. Another request («añade la fecha», «resume lo que firmo») ends the questions quietly and goes to the box as
     any request: the question never comes back as the reply to it. */
  function takeDetail(text) {
    const a = detailAsk;
    if (!a) return false;
    if (a.doc && host.doc?.() !== a.doc) { stopDetails({ quiet: true }); return false; }
    const kind = replyKind(text);
    const command = kind ? '' : commandKind(text);
    const moveOn = () => { stopDetails({ quiet: true }); return false; };
    // «déjalo así», «sí», «está bien» after «la letra no coincide»: the value she typed goes in as it is, and the questions go on
    if (a.pendingOdd && a.phase === 'missing' && (kind === 'stop' || kind === 'yes' || /^\s*est[aá] bien\b/i.test(text))) { acceptOdd(a); return true; }
    if (a.phase === 'date') {
      const typed = readDate(text);
      if (typed) { a.date = typed; finishDetails(a); return true; }
      if (kind === 'yes') { a.date = new Date(); finishDetails(a); return true; }
      if (kind === 'no' && !a.dateOther) { a.dateOther = true; a.hint = ''; askDetail(); return true; }
      if (kind === 'skip' || kind === 'stop') { a.skipped.add(DATE_KEY); finishDetails(a); return true; }
      // «pon la fecha», «add date»: what the question offers, today's date
      if (command === 'other' && DATE_ORDER.test(plain(text))) { a.date = new Date(); finishDetails(a); return true; }
      if (/[?¿]/.test(text)) return false; // a question: the box answers it, the date is asked again under it
      if (command === 'fill') { askDetail({ below: true }); return true; }
      if (command) return moveOn();
      a.hint = DATE_BAD; // not a date: asked again
      askDetail();
      return true;
    }
    if (a.phase === 'save') {
      if (kind === 'yes') { keepGiven(a); finishDetails(a); return true; }
      if (kind === 'no' || kind === 'skip' || kind === 'stop') { a.hadSaved = true; finishDetails(a); return true; }
      return command === 'other' && !/[?¿]/.test(text) ? moveOn() : false;
    }
    if (a.phase === 'confirm') {
      if (kind === 'yes') { toMissingPhase(a); return true; }
      if (kind === 'change' || kind === 'no') { a.phase = 'change'; a.at = 0; askDetail(); return true; }
      if (kind === 'stop') { stopDetails(); return true; }
    }
    if (a.phase === 'change') {
      if (kind === 'yes' || kind === 'skip') { a.at += 1; a.hint = ''; askDetail(); return true; }
      if (kind === 'stop') { a.at = a.known.length; askDetail(); return true; }
    }
    const current = a.phase === 'change' ? a.known[a.at] : missingNow()[0];
    if (a.phase === 'missing') {
      if (kind === 'skip' && a.many) { finishDetails(a); return true; }
      if (kind === 'skip') { a.skipped.add(current); a.hint = ''; askDetail(); return true; }
      if (kind === 'stop') { if (Object.keys(a.given).length) finishDetails(a); else stopDetails(); return true; }
    }
    // a request typed while a detail is asked is never taken as the detail: «rellénalo» asks the same question again (this is the
    // filling), a question goes to the box and the question comes back under its answer, any other request ends the questions
    if (command === 'fill') { askDetail({ below: true }); return true; }
    if (/[?¿]/.test(text)) return false; // a question: the box answers it
    if (command) return moveOn();
    a.ack = '';
    let { values, bad } = a.phase === 'confirm' ? labeledDetails(text) : readDetails(text, current);
    const pasted = a.phase === 'missing' ? readPasted(text, DETAIL_KEYS) : null;
    if (pasted && (a.many || Object.keys(pasted.values).length >= 2)) {
      // everything at once: each detail where it fits, only the ones this document asks for; the others she gave are kept for Tus datos
      const all = pasted;
      const saved = a.read();
      const more = Object.fromEntries(Object.entries(all.values).filter(([key]) => !a.keys.includes(key) && isBlank(saved[key])));
      if (Object.keys(more).length) {
        if (a.hadSaved) { if (!persist({ ...saved, ...more })) setTimeout(() => host.toast(NOT_SAVED), 1500); }
        else a.more = { ...(a.more ?? {}), ...more };
      }
      const wanted = Object.fromEntries(Object.entries(all.values).filter(([key]) => a.keys.includes(key)));
      if (Object.keys(wanted).length) {
        values = wanted;
        bad = all.bad.filter(key => a.keys.includes(key) && !(key in wanted));
        if (bad.includes('dni') && !(a.tries.dni >= 1)) { a.tries.dni = 1; a.hint = ID_WRONG; }
        const got = a.keys.filter(key => key in values);
        a.ack = putLine(got, values);
      }
    }
    if (a.phase === 'confirm' && !Object.keys(values).length) return false;
    // a DNI/NIE or an email that does not look right: once with a hint, the second time it goes in as typed
    const odd = !a.many && !(current in values) && (bad.includes(current) || (current === 'email' && !values.email));
    if (odd && HINTS[current]) {
      a.tries[current] = (a.tries[current] ?? 0) + 1;
      if (a.tries[current] < 2) { a.hint = HINTS[current]; a.pendingOdd = { key: current, text: text.trim() }; askDetail(); return true; }
      values = { ...values, [current]: text.trim() };
    }
    if (!Object.keys(values).length) { a.hint = ''; askDetail(); return true; }
    if (!a.many) a.hint = '';
    if (a.phase === 'missing' && !a.hadSaved) a.given = { ...a.given, ...values }; // kept for «¿Lo guardo?»
    else {
      const next = { ...a.read(), ...values };
      if (!persist(next)) setTimeout(() => host.toast(NOT_SAVED), 1500);
    }
    if (a.phase === 'change' && current in values) a.at += 1;
    if (a.phase === 'confirm') { a.known = a.known.filter(key => !(key in values)); if (!a.known.length) a.phase = 'missing'; }
    if (a.phase === 'missing') {
      a.onEach(valuesNow(a));
      setTimeout(() => view.glowSpots(Object.keys(values), { scroll: true }), 50); // each answer shows on its line at once
    }
    askDetail();
    return true;
  }
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && detailAsk) stopDetails(); });

  /* «Soy el arrendatario. Nombre Ana Ruiz, DNI …, domicilio …»: the details go to Tus datos as they are and the document is filled
     with them, on the side the person names, without asking it again. true when the text was such a message. */
  async function takeStatement(text) {
    if (/[?¿]/.test(text)) return false;
    const { values } = labeledDetails(text);
    const role = roleIn(text);
    const count = Object.keys(values).length;
    if (count < 2 && !(count === 1 && role)) return false;
    const old = details();
    const next = { ...old, ...values };
    if (!persist(next)) setTimeout(() => host.toast(NOT_SAVED), 1500);
    if (role) {
      await host.claimSide?.(role);
      if (isReal()) {
        const info = await fieldMap(host.doc());
        const party = info && [...(info.map.parties ?? []).map(p => p.role), ...openParties(info.map)].find(r => sameRole(r, role));
        if (party) { host.doc().fieldSide = party; host.save?.(); }
      }
    }
    justGiven = Object.keys(values);
    try { await fill(); } finally { justGiven = []; }
    return true;
  }

  /* «pon la fecha»: today's date in the date blanks of the page asked for (1-based), or of the whole document when that page has none,
     as part of the fill and in one undo step. False when the document has no date blank (the caller then adds a date to place). */
  async function putDate(page) {
    if (!isReal()) return false;
    await scan(host.doc().pages);
    const doc = host.doc();
    const dated = realPages(doc).map(p => ({ p, spots: spotsOf(p).filter(s => s.key === DATE_KEY) })).filter(d => d.spots.length);
    if (!dated.length) return false;
    const asked = page === undefined ? [] : dated.filter(d => d.p.id === doc.pages[page - 1]?.id);
    const today = new Date();
    const next = {};
    for (const { p, spots } of asked.length ? asked : dated) {
      const list = [...(doc.fills?.[p.id] ?? [])];
      let changed = false;
      for (const spot of spots) {
        const value = dateValue(spot, today);
        const at = list.findIndex(f => f.id === spot.id);
        if (at >= 0 && list[at].value === value) continue;
        changed = true;
        if (at >= 0) list[at] = { ...list[at], value };
        else list.push({ ...spot, value });
      }
      if (changed) next[p.id] = list;
    }
    if (Object.keys(next).length) host.change(S => { S.fills = { ...(S.fills ?? {}), ...next }; }, DATE_PUT);
    view.glowSpots([DATE_KEY]);
    return true;
  }

  /* After a change of details: the sample and the real document update their own spots. */
  function afterEdit(old, next) {
    if (!isReal()) return host.sample.detailsChanged(old, next);
    const doc = host.doc();
    const updated = doc.filledOnce && doc.stage !== 'done' ? updateFills(doc.fills, old, next) : { changed: 0 };
    if (!updated.changed) return host.toast(SAVED);
    const cut = firstCut(updated.fills, textWidth);
    host.change(S => { S.fills = updateFills(S.fills, old, next).fills; }, cut ? tooLongText(cut.key) : CHANGED_ALSO, cut ? goToCut : undefined);
    view.flash(DETAIL_KEYS.filter(key => old[key] !== next[key]));
  }

  /* The button of the notice that a value does not fit whole: it takes the person to that blank to edit it. */
  const goToCut = { label: GO_TO_CUT, fn: () => view.showCut() };

  /* Something Olvidar can delete: details, a pending deletion, the certificate, the signature, or what the prototype keeps (files, sends, an own key). */
  const hasSavedData = () => DETAIL_KEYS.some(key => !isBlank(details()[key])) || contactList.length > 0 || store.isPending() || Boolean(host.certificate())
    || Boolean(host.savedSigning?.()) || Boolean(host.savedOther?.());

  async function forgetAll() {
    store.forget();
    if (guide.active()) guide.stop();
    maps.clear();
    contactList = [];
    contacts.forget();
    store.setPending(true);
    host.onDetails(emptyDetails());
    host.forgotten();
    const result = await me.forget();
    if (result.ok) store.setPending(false);
    if (result.ok) host.savedChanged?.();
    host.toast(result.ok ? FORGOTTEN : NOT_DELETED);
  }

  /* The window of the details: all six to change them (default) or only the keys a document asks for.
     opts: { keys, edit, prefill, then(next, old), onCancel() }: onCancel runs when the window closes without saving. */
  function openDetails(opts = {}) {
    const edit = opts.edit ?? true;
    const values = details();
    const certificate = host.certificate();
    view.openDetails({
      keys: opts.keys ?? DETAIL_KEYS, edit, values, prefill: opts.prefill, certificate,
      saved: hasSavedData(), contacts: contactList,
      onRemoveContact: id => contacts.removeContact(id).then(refreshContacts),
      onSave(entered) {
        const old = details();
        const next = { ...old, ...entered };
        const kept = persist(next);
        if (!kept) setTimeout(() => host.toast(NOT_SAVED), 1500);
        if (opts.then) opts.then(next, old);
        else afterEdit(old, next);
      },
      onForget: forgetAll,
      onCancel: opts.onCancel,
    });
  }

  /* Replaces a text in the document as it reads now, with the changes made before. A text the person already changed is also found
     by its original words. Nothing found: { ok: false } with the answer that says so, and nothing changes. */
  function replace(find, replacement) {
    if (!isReal()) { host.sample.replaceText(find, replacement); return done(); }
    return scan(host.doc().pages).then(() => {
      const doc = host.doc();
      const pass = original => {
        let count = 0;
        const changes = [];
        for (const page of realPages(doc)) {
          const items = scanned.get(pageKey(page))?.items ?? [];
          const edits = doc.pdfEdits?.[page.id] ?? [];
          const read = original ? items.map((it, i) => (edits.some(e => e.item === i) ? it : { ...it, str: '' })) : applyEdits(items, edits);
          const result = replaceMatches(read, find, replacement);
          count += result.count;
          result.edits.forEach(edit => changes.push({ page, ...edit }));
        }
        return { count, changes };
      };
      let { count, changes } = pass(false);
      if (!count) ({ count, changes } = pass(true));
      if (!count) return { ok: false, reason: 'not_available', message: NOT_REPLACED };
      return withCovers(changes).then(covered => {
        host.change(S => { covered.forEach(c => setEdit(S, c.page, c.item, c.text, c.bg)); }, count === 1 ? '1 cambio' : `${count} cambios`);
        view.glowEdits(changes.map(c => c.item));
        return done();
      });
    });
  }

  /* The changes ({ page, item, text }) with bg, the background that covers their original text (see pdf findCovers); a change
     already covered keeps the cover it has. Read once per page. */
  async function withCovers(changes) {
    const doc = host.doc();
    const byPage = new Map();
    for (const c of changes) {
      const kept = doc.pdfEdits?.[c.page.id]?.find(e => e.item === c.item)?.bg;
      if (kept) { c.bg = kept; continue; }
      if (!byPage.has(c.page)) byPage.set(c.page, []);
      byPage.get(c.page).push(c);
    }
    for (const [page, list] of byPage) {
      const items = scanned.get(pageKey(page))?.items ?? [];
      const covers = await findCovers(page, list.map(c => coverBox(items[c.item])));
      list.forEach((c, i) => { if (covers[i]) c.bg = covers[i]; });
    }
    return changes;
  }

  /* An edit keeps the original item, its new text and bg, the background that covers the original; the same text as the original removes it. */
  function setEdit(S, page, item, text, bg) {
    const original = scanned.get(pageKey(page)).items[item];
    const list = ((S.pdfEdits ||= {})[page.id] ||= []);
    const at = list.findIndex(e => e.item === item);
    if (text === original.str) {
      if (at >= 0) list.splice(at, 1);
      return;
    }
    const edit = { item, x: original.x, y: original.y, w: original.w, h: original.h, size: original.size, from: original.str, text };
    if (original.font) edit.font = original.font;
    if (bg) edit.bg = bg;
    if (at >= 0) list[at] = edit;
    else list.push(edit);
  }

  function find(term) {
    if (!isReal()) { host.sample.findText(term); return done(); }
    return scan(host.doc().pages).then(() => {
      const doc = host.doc();
      view.clearHits();
      let count = 0;
      let first = null;
      doc.pages.forEach((page, index) => {
        if (!page.src) return;
        const items = applyEdits(scanned.get(pageKey(page))?.items ?? [], doc.pdfEdits?.[page.id]);
        const matches = findMatches(items, term);
        count += matches.length;
        const mark = view.showHits(index, pageGeometry(page), matches.map(m => matchBox(items[m.item], m)));
        first ||= mark;
      });
      first?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
      host.toast(count ? `${count} resultado${count > 1 ? 's' : ''}` : NOT_FOUND);
      return done();
    });
  }

  const pageAt = index => host.doc().pages[index];
  view.bindTextEditing({
    idle: host.idle,
    begin(index, item) {
      const page = pageAt(index);
      const original = page?.src && scanned.get(pageKey(page))?.items[item];
      if (!original) return null;
      return { text: host.doc().pdfEdits?.[page.id]?.find(e => e.item === item)?.text ?? original.str };
    },
    commit(index, item, text) {
      const page = pageAt(index);
      return withCovers([{ page, item, text }]).then(([c]) => host.change(S => setEdit(S, page, item, text, c.bg), 'Texto cambiado'));
    },
  });

  register('fill', fill);
  register('set_detail', input => {
    const key = detailKey(input?.key);
    const value = cleanDetail(input?.value);
    if (!DETAIL_KEYS.includes(key) || value === null) return invalid();
    const old = details();
    const next = { ...old, [key]: value };
    if (!persist(next)) setTimeout(() => host.toast(NOT_SAVED), 1500);
    afterEdit(old, next);
    view.glowSpots([key]);
    return done();
  });
  register('replace_text', input => (typeof input?.find === 'string' && input.find && typeof input.replace === 'string' ? replace(input.find, input.replace) : invalid()));
  register('find_text', input => (typeof input?.text === 'string' && input.text ? find(input.text) : invalid()));
  register('ask_user', input => {
    if (input?.window === 'details') openDetails();
    else host.askUserOther(input);
    return done();
  });

  return {
    scan, needed, missing, details, openDetails, confirmDetails, hasSavedData, putDate, prepare, take,
    askingDetails: () => detailAsk !== null, takeDetail,
    guiding: () => guide.active(), reaskQuestion: () => reaskDetail() || (guide.active() && guidedDoc === host.doc() && guide.reask()), skipQuestion: () => guide.skip(), stopGuide: () => guide.stop(),
    marksFor: doc => toMarks(doc, textWidth),
    decorate(sheet, page, doc) {
      const fills = doc.fills?.[page.id] ?? [];
      const edits = doc.pdfEdits?.[page.id] ?? [];
      if (!page.src || (!fills.length && !edits.length)) return;
      const live = fills.filter(f => !underEdit(f, edits));
      view.decorate(sheet, pageGeometry(page), {
        fills: live.map(f => fitFill(shifted(doc.skipped?.includes(f.key) && isBlank(f.value) ? { ...f, skipped: true } : f), textWidth)), edits, refit: f => fitFill(f, textWidth),
        lines: lineLayouts(live, textWidth),
        hooks: {
          input(spot, value) {
            const mine = host.doc().fills?.[page.id]?.find(f => f.id === spot.id);
            if (mine) mine.value = value;
            host.save();
          },
          /* a value dragged by dx, dy points: it is drawn and downloaded there (drawn again when the page was drawn anew meanwhile) */
          move(spot, dx, dy, gone = false) {
            const mine = host.doc().fills?.[page.id]?.find(f => f.id === spot.id);
            if (!mine) return;
            mine.shift = { x: (mine.shift?.x || 0) + dx, y: (mine.shift?.y || 0) + dy };
            host.save();
            if (gone) host.redraw?.();
          },
        },
      });
    },
  };
}
export { AUTOFILL } from './view.js';
export { DETAILS_KEY, createDetailsStore } from './details-store.js';
