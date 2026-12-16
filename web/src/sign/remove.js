/* What the person added to the pages, as the ask box sends it, and which of it remove_items takes away. Pure: imports nothing.
   An added element is { t, k?, ... } in pages[k].adds (see items.js); t is sig, ini, stamp, text, date, check or cert. */

/* The element kinds by the names of shared/tools.json (remove_items and the items the API reads). */
export const TYPE_OF = { sig: 'signature', ini: 'initials', stamp: 'stamp', text: 'text', date: 'date', check: 'check', cert: 'cert' };
const TYPES = new Set(Object.values(TYPE_OF));
const WHICH = new Set(['all', 'last', 'ids']);

/* The id the box sends for an element: its key k in base 36, short and stable while the element lives; page:index when it has no k. */
export const itemId = (item, page, index) => (Number.isFinite(item?.k) ? item.k.toString(36) : `${page}-${index}`);

/* What the person added, in page order and then in the order they added it on that page: [{ type, page, id, key, text? }].
   page is 1-based; key is "page:index" (0-based, see group.js); text goes only for a date (today: the date it shows).
   extra: elements that are not in pages[k].adds, as { type, page, id, key } (the sample's own signature line). */
export function addedItems(pages, { today = '', extra = [] } = {}) {
  const out = [];
  (pages || []).forEach((p, i) => (p?.adds || []).forEach((a, j) => {
    const type = TYPE_OF[a?.t];
    if (!type) return;
    out.push({ type, page: i + 1, id: itemId(a, i, j), key: `${i}:${j}`, ...(type === 'date' && today ? { text: String(today) } : {}) });
  }));
  return [...out, ...extra];
}

/* What the box sends to the API: the items without their keys. */
export const itemsForAsk = list => list.map(({ key, ...item }) => item);

/* The input of remove_items when it is valid: { type?, page?, which, ids? }; null otherwise. */
export function readRemoveInput(input) {
  const { type, page, which, ids } = input || {};
  if (!WHICH.has(which)) return null;
  if (type !== undefined && !TYPES.has(type)) return null;
  if (page !== undefined && !(Number.isInteger(page) && page >= 1)) return null;
  if (which === 'ids' && !(Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string'))) return null;
  return { type, page, which, ids };
}

/* The items remove_items takes: those of type and page (when given); with which last, the one added last
   (by its key k, else the last in page order); with which ids, those with those ids. */
export function pickItems(list, { type, page, which, ids }) {
  let found = list.filter(item => (type === undefined || item.type === type) && (page === undefined || item.page === page));
  if (which === 'ids') found = found.filter(item => ids.includes(item.id));
  if (which === 'last' && found.length) {
    const order = item => (/^[0-9a-z]+$/.test(item.id) ? parseInt(item.id, 36) : -1);
    found = [found.reduce((last, item) => (order(item) >= order(last) ? item : last))];
  }
  return found;
}

const NAMES = { signature: 'ninguna firma', initials: 'iniciales', stamp: 'ningún sello', text: 'ningún texto', date: 'ninguna fecha', check: 'ninguna marca', cert: 'ninguna firma digital' };

/* The answer when there is nothing to take away: «No hay ninguna firma añadida en la página 2.» */
export function nothingToRemove({ type, page } = {}) {
  const what = type ? `No hay ${NAMES[type]} añadid${type === 'initials' ? 'as' : type === 'stamp' || type === 'text' ? 'o' : 'a'}` : 'No hay nada añadido';
  return `${what}${page ? ` en la página ${page}` : ''}.`;
}
