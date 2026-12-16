/* Root of the fill module: creates the store, the client and the view, registers the actions and answers the prototype. */
import { register } from '../actions.js';
import { getClientId } from '../client-id.js';
import { captureError } from '../sentry.js';
import { findCovers, findPageText, findFormFields, findPageBlanks, findPageCells, pageGeometry, textWidth, DAMAGED, NOT_PDF } from '../pdf/index.js';
import { scrollBehavior } from '../motion/index.js';
import { createDetailsStore } from './details-store.js';
import { createMeClient } from './me-client.js';
import { CHANGED_ALSO, DATE_PUT, FORGOTTEN, GO_TO_CUT, NOT_DELETED, NOT_FOUND, NOT_SAVED, NOTHING_TO_FILL, SAVED, filledTooLong, tooLongText } from './strings.js';
import {
  DATE_KEY, DETAIL_KEYS, applyEdits, blankSpots, cleanDetail, coverBox, dateValue, detailKey, findMatches, fitFill, findSpots, firstCut, fillSpots, matchBox, missingKeys, neededKeys,
  realignFills, replaceMatches, toMarks, updateFills,
} from './service.js';
import { DETAIL_LABELS, createFillView } from './view.js';

export { FILL_EN } from './strings.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const invalid = () => ({ ok: false, reason: 'invalid_input' });
const done = () => ({ ok: true });
/* What an action answers when the person closes the window it opened without going on: the ask box stops there. */
const cancelled = () => ({ ok: false, reason: 'cancelled' });
const isBlank = value => typeof value !== 'string' || !value.trim();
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

  const spotsOf = page => scanned.get(pageKey(page))?.spots ?? [];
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
        if (!fill?.theirs && isBlank(fill?.value)) lacking.add(spot.key);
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

  /* Puts the details in every spot of the person's (keep, see side in the host); a value the person typed in a spot stays.
     The blanks of another party stay empty, marked theirs: they are not missing, and whoever signs for that party fills them. */
  function apply(next, keep = () => true) {
    const doc = host.doc();
    const fills = { ...(doc.fills ?? {}) };
    for (const page of realPages(doc)) {
      const spots = spotsOf(page);
      if (!spots.length) continue;
      const theirs = spots.filter(spot => !keep(page, spot)).map(spot => ({ ...spot, value: '', theirs: true }));
      fills[page.id] = [...fillSpots(spots.filter(spot => keep(page, spot)), next, doc.fills?.[page.id]), ...theirs];
    }
    const lacking = Object.values(fills).flat().some(f => !f.theirs && isBlank(f.value));
    const cut = lacking ? null : firstCut(fills, textWidth);
    host.change(S => {
      S.fills = fills;
      S.filledOnce = true;
      S.filledAt = Date.now();
      if (S.stage === 'fill') S.stage = 'sign';
    }, lacking ? 'Rellenado' : cut ? filledTooLong(cut.key) : 'Rellenado con tus datos', cut ? goToCut : undefined);
    view.typeIn();
    if (lacking) setTimeout(host.toMissing, 500);
  }

  /* Fills the document. When details are missing it waits for their window: { ok: true } once they are saved and filled,
     cancelled() when the window is closed without them. */
  async function fill() {
    if (!isReal()) {
      const outcome = await host.sample.fill();
      return outcome?.ok === false ? outcome : done();
    }
    await scan(host.doc().pages);
    const doc = host.doc();
    if (!allSpots(doc).length) { host.toast(NOTHING_TO_FILL); return done(); }
    const keep = host.side ? await host.side(realPages(doc).flatMap(page => spotsOf(page).map(spot => ({ page, spot })))) : () => true;
    if (!keep) return cancelled();
    const spots = realPages(doc).flatMap(page => spotsOf(page).filter(spot => keep(page, spot)));
    const saved = details();
    const lacking = missingKeys(spots, saved);
    if (!lacking.length) { apply(saved, keep); return done(); }
    return new Promise(resolve => {
      openDetails({ keys: lacking, edit: false, then: next => { apply(next, keep); resolve(done()); }, onCancel: () => resolve(cancelled()) });
    });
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
  const hasSavedData = () => DETAIL_KEYS.some(key => !isBlank(details()[key])) || store.isPending() || Boolean(host.certificate())
    || Boolean(host.savedSigning?.()) || Boolean(host.savedOther?.());

  async function forgetAll() {
    store.forget();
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
      saved: hasSavedData(),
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

  function replace(find, replacement) {
    if (!isReal()) { host.sample.replaceText(find, replacement); return done(); }
    return scan(host.doc().pages).then(() => {
      const doc = host.doc();
      let count = 0;
      const changes = [];
      for (const page of realPages(doc)) {
        const items = scanned.get(pageKey(page))?.items ?? [];
        const result = replaceMatches(applyEdits(items, doc.pdfEdits?.[page.id]), find, replacement);
        count += result.count;
        result.edits.forEach(edit => changes.push({ page, ...edit }));
      }
      if (!count) { host.toast(NOT_FOUND); return done(); }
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
    scan, needed, missing, details, openDetails, hasSavedData, putDate,
    marksFor: doc => toMarks(doc, textWidth),
    decorate(sheet, page, doc) {
      const fills = doc.fills?.[page.id] ?? [];
      const edits = doc.pdfEdits?.[page.id] ?? [];
      if (!page.src || (!fills.length && !edits.length)) return;
      view.decorate(sheet, pageGeometry(page), {
        fills: fills.map(f => fitFill(f, textWidth)), edits, refit: f => fitFill(f, textWidth),
        hooks: {
          input(spot, value) {
            const mine = host.doc().fills?.[page.id]?.find(f => f.id === spot.id);
            if (mine) mine.value = value;
            host.save();
          },
        },
      });
    },
  };
}
