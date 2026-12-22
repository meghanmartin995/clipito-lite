/* Finds the signature sites pdf/ does not («Firmado:», «Conforme:», «Signature:», «Signed:», a role alone on its line), chooses which site is the person's
   (their details in the document's own text; otherwise the parties to ask about), where the text of each party is, and fits the signature to its line. Service: pure, imports nothing. */

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const compact = s => norm(s).replace(/[\s.\-]/g, '');
const LABEL = /^\s*(fdo\b\.?|firma\b)/i;
const BELOW = 9; // % of the page height under a label that still counts as its column
const BESIDE = 30; // % of the page width to the right of a label on its line

const roleOf = label => norm(label).replace(/^(fdo\.?|firmado|firma|conforme|signature|signed)\s*,?\s*(por|de la|del|de|by|of the|of)?\s*:?\s*/, '').replace(/[:._\s]+$/, '').replace(OWN_SIGNATURE, '');
/* «Tenant's Signature», «Landlord Signature»: the role before the word, with or without its «'s». */
const OWN_SIGNATURE = /(?:['’]s|s['’])?\s+(?:signature|firma)$/;

/* Role words as data: the roots of the parties a label can name. Add words here, the logic does not change. */
const ROLES = ['arrendatario', 'inquilino', 'cliente', 'comprador', 'alumno', 'titular', 'solicitante', 'deudor', 'consumidor', 'usuario', 'padre', 'madre', 'tutor',
  'arrendador', 'propietario', 'profesional', 'empresa', 'vendedor', 'proveedor', 'prestador', 'colegio', 'banco', 'acreedor', 'entidad',
  'firmante', 'interesado', 'representante', 'avalista', 'fiador', 'cedente', 'cesionario', 'testigo', 'socio',
  'tenant', 'lessee', 'client', 'customer', 'buyer', 'purchaser', 'student', 'holder', 'applicant', 'debtor', 'borrower', 'parent', 'guardian',
  'landlord', 'lessor', 'owner', 'provider', 'supplier', 'seller', 'vendor', 'company', 'contractor', 'school', 'bank', 'creditor', 'lender',
  'signer', 'signatory', 'witness', 'guarantor', 'representative', 'partner'];

/* Every written form of a root: plural and, for -o and -or words, the feminine. */
function forms(root) {
  const stem = root.replace(/(o|or)$/, '');
  const fem = /o$/.test(root) ? [`${stem}a`] : /or$/.test(root) ? [`${root}a`] : [];
  return [root, ...fem].flatMap(w => [w, `${w}s`, `${w}es`]);
}
const ROLE_WORDS = new Set(ROLES.flatMap(forms));
/* Words that can go with a role on its line: articles, joins, «persona», «legal»… and the «a» of «arrendatario/a». */
const ROLE_GLUE = new Set(['el', 'la', 'los', 'las', 'lo', 'the', 'a', 'y', 'e', 'o', 'u', 'and', 'or', 'de', 'del', 'of', 'persona', 'person', 'parte', 'party', 'legal', 'su', 'sus', 'his', 'her', 'its']);

const SIGN_WORD = /^(fdo\b\.?|firmado\b|firma\b|conforme\b|signature\b|signed\b)\s*,?\s*(?:(?:por|de la|del|de|by|of the|of)\b)?\s*:?\s*/;

/* The role a label or a signature field names, as the document writes it, in lower case and without its article: «Fdo. El Arrendador:» is «arrendador»,
   «sellerSignature» is «seller». '' when it names no role («Firma:», «Fdo.: Juan Pérez»). */
export function roleName(label) {
  const text = String(label || '').replace(/[_.…]{3,}/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim();
  const rest = text.replace(SIGN_WORD, '').replace(OWN_SIGNATURE, '').replace(/[\s:.,;]+$/, '').replace(/^(el|la|los|las|lo|the)\s+/, '').trim();
  return isRoleLine(rest) ? rest : '';
}

/* Text under a label, in its column, or next to it on the same line. */
function around(spot, lines, isLabel) {
  const b = spot.box;
  if (!b) return '';
  return lines.filter(l => l.page === spot.page && !isLabel(l)).filter(l => {
    const below = l.y0 >= b.y1 - 0.5 && l.y0 - b.y1 <= BELOW && l.x < b.x1 + 2 && (l.x1 ?? l.x) > b.x0 - 2;
    const beside = Math.abs(l.y - (b.y0 + b.y1) / 2) <= 1.2 && l.x >= b.x1 - 0.5 && l.x - b.x1 < BESIDE;
    return below || beside;
  }).map(l => l.text).join('\n');
}

/* A line defines a party when it names the role in capitals, between brackets or quotes, or after "en adelante". */
function defines(line, role) {
  const plain = line.text.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const n = norm(line.text);
  if (!new RegExp(`(^|[^a-z])${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(n)) return false;
  return plain.includes(role.toUpperCase()) || /en adelante|\(\s*(el|la)\s|«|"/.test(n);
}

/* The stretches of text of each role: from the line that defines it to the next line that defines another, a label, a page break or a larger gap.
   [{ role, lines }], lines in reading order. A line that defines two roles starts a stretch for each. */
function stretches(roles, lines, isLabel) {
  const sorted = [...lines].sort((p, q) => p.page - q.page || p.y - q.y);
  const gaps = sorted.slice(1).map((l, i) => (l.page === sorted[i].page ? l.y - sorted[i].y : 0)).filter(g => g > 0.2).sort((a, b) => a - b);
  const pitch = gaps.length ? gaps[Math.floor((gaps.length - 1) / 4)] : 3;
  const defined = sorted.map(l => (isLabel(l) ? [] : roles.filter(r => defines(l, r))));
  const out = [];
  sorted.forEach((l, i) => {
    for (const role of defined[i]) {
      const own = [l];
      for (let j = i + 1; j < sorted.length; j++) {
        const m = sorted[j];
        if (m.page !== l.page || isLabel(m) || defined[j].some(r => r !== role) || m.y - sorted[j - 1].y > 1.6 * pitch) break;
        own.push(m);
      }
      out.push({ role, lines: own });
    }
  });
  return out;
}

/* The text of each party: role -> its stretches joined. */
function parties(roles, lines, isLabel) {
  const out = new Map();
  for (const { role, lines: own } of stretches(roles, lines, isLabel)) out.set(role, `${out.get(role) || ''}\n${own.map(l => l.text).join('\n')}`);
  return out;
}

/* The parties the sites name, in reading order: [{ role, name, spots }], role the key and name as the document writes it.
   Empty unless every site names a role and there are two or more. */
function rolesOf(spots) {
  const order = [...spots].sort((p, q) => p.page - q.page || (Math.abs(p.y - q.y) > 2 ? p.y - q.y : p.x - q.x));
  const out = [];
  for (const s of order) {
    const name = roleName(s.label);
    if (!name) return [];
    const role = norm(name);
    const known = out.find(r => r.role === role);
    if (known) known.spots.push(s);
    else out.push({ role, name, spots: [s] });
  }
  return out.length >= 2 ? out : [];
}

/* One site: that one. Several: ask, with the parties they name when rolesOf finds them. */
function pick(list) {
  if (list.length === 1) return { spot: list[0] };
  const roles = rolesOf(list);
  return roles.length ? { ask: list, roles } : { ask: list };
}

/* data: { spots, lines } from findSignSpots plus the added texts and what Rellenar por mí wrote (marked added: true); details: { name, dni } from "Tus datos".
   Only the person's details in the document's own text decide: next to a label, or in the text of a party. What was added (what Rellenar por mí wrote,
   the texts the person added) never decides: the app may have put it there without knowing the side. Otherwise the person chooses.
   Returns { spot }, { ask: [spots], roles } or { none: true }; roles, when every site names a party and there are two or more,
   is [{ role, name, spots }] in reading order, to ask «¿Firmas como arrendador o como arrendatario?». */
export function chooseSpot({ spots, lines }, details = {}) {
  if (!spots.length) return { none: true };
  if (spots.length === 1) return pick(spots);
  const nameTerm = norm(details.name).length >= 3 ? norm(details.name) : '';
  const dniTerm = compact(details.dni).length >= 7 ? compact(details.dni) : '';
  const has = text => Boolean((nameTerm && norm(text).includes(nameTerm)) || (dniTerm && compact(text).includes(dniTerm)));
  const isLabel = labelTest(spots);

  if (nameTerm || dniTerm) {
    const original = lines.filter(l => !l.added);
    const roles = [...new Set(spots.map(s => (s.kind === 'label' ? roleOf(s.label) : '')).filter(Boolean))];
    const own = parties(roles, original, isLabel);
    const partyOf = s => (s.kind === 'label' ? own.get(roleOf(s.label)) || '' : '');
    const mine = spots.filter(s => has(`${s.label}\n${around(s, original, isLabel)}`) || has(partyOf(s)));
    if (mine.length) return pick(mine);
  }

  return pick(spots);
}

const labelTest = spots => l => LABEL.test(l.text) || spots.some(s => s.kind === 'label' && s.box && s.page === l.page && onBox(s.box)(l));

/* The parties of the sites, when they name two or more: [{ role, name, spots }] in reading order (see rolesOf); [] otherwise. */
export const partiesOf = spots => rolesOf(spots);

/* The party a choice of chooseSpot settles: the role of its site among roles, '' when it settles none. */
export const roleOfChoice = (choice, roles) => (choice?.spot && roles.find(r => r.spots.includes(choice.spot))?.role) || '';

/* Where the text of each party is, as the document's own text defines it (the line that names it in capitals, between quotes or after «en adelante»,
   down to the next party, label, page break or larger gap): [{ role, page, y0, y1 }] in % of the page, role as partiesOf gives it.
   The blanks of a party are the ones inside its area. Empty when the sites name fewer than two parties. */
export function partyAreas({ spots, lines }) {
  const roles = rolesOf(spots);
  if (!roles.length) return [];
  const own = stretches(roles.map(r => r.role), lines.filter(l => !l.added), labelTest(spots));
  return own.filter(({ lines: list }) => !own.some(o => o.lines[0] === list[0] && o.lines !== list)) // a line that defines two parties belongs to neither
    .map(({ role, lines: list }) => ({ role, page: list[0].page, y0: list[0].y0 ?? list[0].y, y1: list.at(-1).y1 ?? list.at(-1).y }));
}

/* The party whose area holds the point { page, y } (y in % of the page), or '' when it is in none. */
export const partyAt = (areas, { page, y }) => areas.find(a => a.page === page && y >= a.y0 - 0.5 && y <= a.y1 + 0.5)?.role ?? '';

const MARGIN = 0.4; // % of the page height kept free around the signature
const MIN_FIT = 0.3; // smallest scale the signature is shrunk to so it does not touch text
const MAX_FIT = 2.5; // largest scale a signature grows to on a wide line or field: the largest one Cambiar tamaño gives
const ALONE = /^_{3,}$/;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const hits = (box, l) => l.x < box.x1 && (l.x1 ?? l.x) > box.x0 && l.y0 < box.y1 && l.y1 > box.y0;
const onBox = box => l => Math.abs(l.x - box.x0) < 0.3 && Math.abs(l.x1 - box.x1) < 0.3 && Math.abs(l.y0 - box.y0) < 0.3;
const floor2 = v => Math.floor(v * 100 + 1e-9) / 100;
/* Scales from top down to floor in steps of 0.05, rounded down to the hundredth. */
const steps = (top, floor) => { const out = []; for (let s = top; s > floor - 1e-9; s -= 0.05) out.push(floor2(s)); return out.length ? out : [floor2(floor)]; };
/* The scales with floor itself last, so a floor between two steps is tried too (rounded up to the hundredth, never below it). */
const withFloor = (list, floor) => { const f = Math.ceil(floor * 100 - 1e-9) / 100; return list.at(-1) > f + 1e-9 ? [...list, f] : list; };
/* box grown by gap on every side (% of the page). */
const grow = (b, gap) => (gap ? { x0: b.x0 - gap, x1: b.x1 + gap, y0: b.y0 - gap, y1: b.y1 + gap } : b);

const ABOVE = 4; // % of the page height between a line of underscores and the role named under it
const CROWDED = 6; // % of the page width: a text this near a role on its row makes the role a word of a sentence
const NEXT = 9; // % of the page height between a role and the line of underscores under it, the room to sign between them
const MAX_LABEL = 80;
const NOMINAL = { w: 20, h: 6.4 }; // a site's signature at scale 1 in % of an A4 page, as pdf/ sizes the sites it finds

/* The line of underscores just above a label, in its column: a role named under its line. */
function ruleAbove(b, pg) {
  const mid = l => (l.x + l.x1) / 2;
  const centre = (b.x0 + b.x1) / 2;
  return pg.filter(l => ALONE.test(l.text) && l.y1 <= b.y0 + 0.5 && b.y0 - l.y1 <= ABOVE && l.x < b.x1 && l.x1 > b.x0)
    .sort((p, q) => q.y1 - p.y1 || Math.abs(mid(p) - centre) - Math.abs(mid(q) - centre))[0] ?? null;
}

/* The line of underscores right under a label, in its column, with no text between them. */
function ruleUnder(b, pg) {
  const rule = pg.filter(l => ALONE.test(l.text) && l.y0 >= b.y1 - 0.5 && l.y0 - b.y1 <= NEXT && l.x < b.x1 && l.x1 > b.x0).sort((p, q) => p.y0 - q.y0)[0];
  return rule && !pg.some(l => l !== rule && !ALONE.test(l.text) && l.y0 >= b.y1 && l.y1 <= rule.y0 && l.x < b.x1 && l.x1 > b.x0) ? rule : null;
}

/* A role on its own: articles, joins and role words only («El arrendatario», «La persona solicitante», «Padre, madre o tutor», «The Tenant»). */
export function isRoleLine(text) {
  const words = norm(String(text || '').replace(/[_.]{3,}/g, ' ').replace(/[:.\s]+$/, '')).split(/[^a-z]+/).filter(Boolean);
  return words.length > 0 && words.length <= 8 && words.every(w => ROLE_WORDS.has(w) || ROLE_GLUE.has(w)) && words.some(w => ROLE_WORDS.has(w));
}

const NEW_LABEL = /^(firmado|conforme|signature|signed)(?:\s*,)?(?:\s+(?:por|by|of|de|del))?(?:\s+(?:la|el|the))?\s*(:)?\s*(.*)$/;
const BLANK_ONLY = /^(?:_{3,}|\.{6,})[\s_.]*$/;
const NOT_A_NAME = /\d|\b(fecha|date|lugar|place|day|dia)\b/;

/* «Tenant's Signature», «Landlord Signature», «Buyer's signature:»: a role and the word signature after it, as a role alone is. */
export function isRoleSignature(text) {
  const n = norm(String(text || '').replace(/[_.]{3,}/g, ' ')).replace(/[:\s]+$/, '');
  return n.length <= MAX_LABEL && OWN_SIGNATURE.test(n) && isRoleLine(n.replace(OWN_SIGNATURE, ''));
}

/* «Firmado:», «Conforme:», «Signature:», «Signed:» (alone, before a line or a name) and «Firmado por…», «Signed by…», «Signature of…» before a role.
   A sentence that starts with those words («Conforme a lo dispuesto…», «Signed this ___ day of…») is no label. */
export function isNewLabel(text) {
  const n = norm(text);
  const m = NEW_LABEL.exec(n);
  if (!m || n.length > MAX_LABEL) return false;
  const rest = m[3].trim();
  if (!rest || BLANK_ONLY.test(rest)) return true;
  if (isRoleLine(rest)) return true;
  return Boolean(m[2]) && rest.split(' ').length <= 5 && !NOT_A_NAME.test(rest);
}

/* The sites pdf/ does not find, from the lines it read: the new labels, and a role alone with its line on the same row, right under it or right above it.
   A role whose line is already the line of a site, or that sits next to the label of one, is that site and no new one. */
export function findMoreSpots(lines, spots = []) {
  const out = [];
  const taken = spots.filter(s => s.kind === 'label' && s.box).map(s => ({ s, rule: findRule(s, lines)?.line }));
  const near = (l, s) => s.page === l.page && Math.abs((s.box.y0 + s.box.y1) / 2 - l.y) <= 6 && s.box.x0 < l.x1 && s.box.x1 > l.x;
  for (const l of lines) {
    if (l.added || !l.text || l.text.length > MAX_LABEL || LABEL.test(l.text)) continue;
    const box = { x0: l.x, x1: l.x1, y0: l.y0, y1: l.y1 };
    const pg = lines.filter(m => m.page === l.page && !m.added);
    let above = false;
    if (!isNewLabel(l.text)) {
      if (!isRoleLine(l.text) && !isRoleSignature(l.text)) continue;
      // a role between other words of its row is one of them («by ☐ Landlord ☐ Tenant for procuring»), not a label of its own
      if (pg.some(m => m !== l && m.text?.trim() && !ALONE.test(m.text) && m.y0 < l.y1 && m.y1 > l.y0 && (Math.abs(m.x - l.x1) < CROWDED || Math.abs(l.x - m.x1) < CROWDED))) continue;
      // the line on the role's own row, else the nearer of the one right under it and the one right above it
      const under = ruleUnder(box, pg);
      const over = ruleAbove(box, pg);
      const own = /(_{3,}|\.{6,})\s*$/.test(l.text);
      above = !own && Boolean(over) && (!under || box.y0 - over.y1 <= under.y0 - box.y1);
      const line = own ? null : above ? over : under;
      if (!own && !line) continue;
      if (taken.some(t => (line && t.rule === line) || near(l, t.s))) continue;
    }
    const spot = { page: l.page, kind: 'label', label: l.text, box, s: 1, w: NOMINAL.w, h: NOMINAL.h, ...(above && { ruleAbove: true }) };
    const rule = findRule(spot, lines);
    if (rule) Object.assign(spot, { x: (rule.x + rule.x1) / 2, y: rule.y1 - NOMINAL.h / 2 });
    else if (/:\s*$/.test(l.text)) Object.assign(spot, { x: l.x1 + 1.5, y: l.y, align: 'start' });
    else Object.assign(spot, { x: (l.x + l.x1) / 2, y: Math.max(l.y0 - NOMINAL.h / 2 - 0.5, NOMINAL.h / 2) });
    out.push(spot);
  }
  return out;
}

/* Every site of the document: what pdf/ found and what findMoreSpots adds. found: { spots, lines } from findSignSpots. */
export const allSpots = found => [...found.spots, ...findMoreSpots(found.lines, found.spots)];

/* The line of a signature site, in % of the page: { x, x1, y0, y1, y, line } or null.
   The underlined part of the label's own line, for a role named under its line that line, a line of underscores below the label in its column
   (nearest its centre), or one beside it on its row. */
export function findRule(spot, lines) {
  const b = spot.box;
  if (!b) return null;
  const pg = lines.filter(l => l.page === spot.page);
  const own = pg.find(onBox(b));
  const m = own && /(_{3,}|\.{6,})\s*$/.exec(own.text);
  if (m) return { x: own.x + (own.x1 - own.x) * m.index / own.text.length, x1: own.x1, y0: own.y0, y1: own.y1, y: own.y, line: own };
  const up = spot.ruleAbove ? ruleAbove(b, pg) : null;
  if (up) return { x: up.x, x1: up.x1, y0: up.y0, y1: up.y1, y: up.y, line: up };
  const below = pg.filter(l => ALONE.test(l.text) && l.y0 >= b.y1 && l.y0 - b.y1 <= 12 && l.x < b.x1 && l.x1 > b.x0).sort((p, q) => p.y0 - q.y0);
  const row = below.filter(l => l.y0 - below[0].y0 < 0.5 * (l.y1 - l.y0));
  const centre = (b.x0 + b.x1) / 2;
  const mid = l => (l.x + l.x1) / 2;
  const line = row.sort((p, q) => Math.abs(mid(p) - centre) - Math.abs(mid(q) - centre))[0]
    || pg.filter(l => ALONE.test(l.text) && Math.abs(l.y - (b.y0 + b.y1) / 2) <= 1.2 && l.x >= b.x1 - 0.5 && l.x - b.x1 < 30).sort((p, q) => p.x - q.x)[0];
  return line ? { x: line.x, x1: line.x1, y0: line.y0, y1: line.y1, y: line.y, line } : null;
}

/* Where the signature goes at a site and how big: { page, x, y, s }, x and y the centre of its box in % of the page.
   natural: { w, h } of the signature at scale 1 in % of the page width and height.
   A signature field: as large as fits inside the field, up or down (between MIN_FIT and MAX_FIT), centred in it.
   With a line: as wide as the line, up or down (up to MAX_FIT), centred on it, its lower edge on the line, smaller while it touches other text
   (centred on the line when it does not fit above). Without: after the label or above it, no wider than the room left. */
export function fitToLine(spot, lines, natural) {
  const pg = lines.filter(l => l.page === spot.page);
  const free = (box, others) => !others.some(l => hits(box, l));
  const w1 = Math.max(natural.w, 1);
  const h1 = Math.max(natural.h, 1);
  if (spot.kind === 'field' && spot.box) {
    const b = spot.box;
    const s = floor2(clamp(Math.min((b.x1 - b.x0) / w1, (b.y1 - b.y0) / h1), MIN_FIT, MAX_FIT));
    return { page: spot.page, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, s };
  }
  if (spot.kind !== 'label' || !spot.box) return { page: spot.page, x: spot.x, y: spot.y, s: 1 };
  const rule = findRule(spot, lines);

  if (rule) {
    const others = pg.filter(l => l !== rule.line);
    const top = floor2(clamp((rule.x1 - rule.x) / w1, 0, MAX_FIT));
    const cx = (rule.x + rule.x1) / 2;
    const base = rule.y1 - 0.1;
    const at = (s, centred) => {
      const w = natural.w * s;
      const h = natural.h * s;
      const y = centred ? rule.y : base - h / 2;
      return { page: spot.page, x: clamp(cx, w / 2 + 1, 99 - w / 2), y, s, box: { x0: cx - w / 2, x1: cx + w / 2, y0: y - h / 2 - MARGIN / 2, y1: y + h / 2 } };
    };
    // from the width of the line down to half of it; a signature that grows goes down to half its own size
    const lowest = Math.min(top / 2, 0.5);
    for (const centred of [false, true]) {
      const s = steps(top, lowest).find(k => free(at(k, centred).box, others));
      if (s) { const { box, ...out } = at(s, centred); return out; }
    }
    const { box, ...out } = at(Math.min(top, 1), true);
    return out;
  }

  const others = pg.filter(l => !onBox(spot.box)(l));
  const start = spot.align === 'start';
  const room = start ? 98 - spot.x : 2 * Math.min(spot.x - 2, 98 - spot.x);
  const top = Math.min(1, Math.max(room, 1) / w1);
  const at = s => {
    const w = natural.w * s;
    const h = natural.h * s;
    const x = start ? spot.x + w / 2 : spot.x;
    const y = start ? spot.y : spot.y + (spot.h || natural.h) / 2 - h / 2;
    return { page: spot.page, x: clamp(x, w / 2 + 1, 99 - w / 2), y, s, box: { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 } };
  };
  const s = steps(top, Math.min(top, MIN_FIT)).find(k => free(at(k).box, others)) ?? Math.min(top, MIN_FIT);
  const { box, ...out } = at(s);
  return out;
}

const RULE = /^[\s_.…-]+$/; // a line of underscores or dots: the place to sign on, not text to keep clear of

/* Where a signature placed with a click goes and how big: { page, x, y, s }, x and y the centre of its box in % of the page.
   at: { page, x, y } the click; natural: { w, h } of the signature at scale 1 in % of the page width and height; lines: as for fitToLine.
   Its left edge goes on the click and its middle on the click's height, as large as it can be up to scale 1 without touching a line read on the page
   (lines of underscores or dots do not count: it is signed on them). When no scale down to MIN_FIT is free there, it goes just after the lines it touches
   on its row, then just above or below the lines it touches, then moved left inside the page. With no free place it stays on the click at MIN_FIT.
   opts: { min } another smallest scale (MIN_FIT), { rules: true } lines of underscores count too, { gap } % of the page kept free around it. */
export function fitAtPoint(at, lines, natural, { min = MIN_FIT, rules = false, gap = 0 } = {}) {
  const pg = lines.filter(l => l.page === at.page && (rules || !RULE.test(l.text || '')));
  const w1 = Math.max(natural.w, 1);
  const h1 = Math.max(natural.h, 1);
  const box = (x0, y, s) => ({ x0, x1: x0 + w1 * s, y0: y - h1 * s / 2, y1: y + h1 * s / 2 });
  const free = b => b.x0 >= 1 - 1e-9 && b.x1 <= 99 + 1e-9 && b.y0 >= 1 - 1e-9 && b.y1 <= 99 + 1e-9 && !pg.some(l => hits(grow(b, gap), l));
  const out = (b, s) => ({ page: at.page, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, s });
  const top = floor2(clamp(98 / w1, min, 1));
  const scales = withFloor(steps(top, min), min);
  const onClick = s => box(at.x, at.y, s);
  const inside = s => box(clamp(at.x, 1, 99 - w1 * s), at.y, s);
  // beside: after the lines the box on the click touches on its row (their middle inside its height)
  const after = s => {
    const b = onClick(s);
    const row = pg.filter(l => hits(b, l) && l.y >= b.y0 && l.y <= b.y1);
    return row.length ? box(Math.max(...row.map(l => l.x1 ?? l.x)) + 1.5 + gap, at.y, s) : null;
  };
  // above or below: off the lines the box on the click touches, the nearer side first
  const offRows = s => {
    const b = onClick(s);
    const touched = pg.filter(l => hits(b, l));
    if (!touched.length) return [];
    const h = h1 * s;
    const up = box(b.x0, Math.min(...touched.map(l => l.y0)) - MARGIN - gap - h / 2, s);
    const down = box(b.x0, Math.max(...touched.map(l => l.y1)) + MARGIN + gap + h / 2, s);
    return Math.abs(up.y1 - b.y1) <= Math.abs(down.y0 - b.y0) ? [up, down] : [down, up];
  };
  for (const s of scales) {
    const b = onClick(s);
    if (free(b)) return out(b, s);
  }
  for (const s of scales) {
    const b = after(s);
    if (b && free(b)) return out(b, s);
  }
  for (const s of scales) {
    const b = offRows(s).find(free);
    if (b) return out(b, s);
  }
  for (const s of scales) {
    const b = inside(s);
    if (free(b)) return out(b, s);
  }
  return out(inside(min), min);
}

/* The certificate stamp. It never grows, shrinks only down to the scale that keeps its Courier legible, and its rectangle,
   with STAMP_GAP around it, touches no line read on the page: lines of underscores and dots count too, they are characters of the document. */
const STAMP_GAP = 0.6; // % of the page kept free between the stamp's rectangle and the text around it
const EDGE = 2; // % of the page kept free between the stamp and the page's edge
const GRID = 0.5; // % of the page between two places tried when looking for room

/* size: { w, h, min } of the stamp at scale 1 (sign/items.js certStampSize). The box of the stamp centred on x, y at scale s. */
const stampBox = (x, y, s, size) => ({ x0: x - size.w * s / 2, x1: x + size.w * s / 2, y0: y - size.h * s / 2, y1: y + size.h * s / 2 });
const stampScales = size => withFloor(steps(1, size.min), size.min);
const inPage = b => b.x0 >= EDGE - 1e-9 && b.x1 <= 100 - EDGE + 1e-9 && b.y0 >= EDGE - 1e-9 && b.y1 <= 100 - EDGE + 1e-9;

/* True when the stamp's box is inside the page and touches none of the lines pg (those of its page). */
export const stampFits = (b, pg) => inPage(b) && !pg.some(l => hits(grow(b, STAMP_GAP), l));

/* The free place nearest to anchor { x, y } on a page: { x, y, s } with the largest scale that has one, or null when no scale has.
   Places 0.5 % apart; among the free ones, the one whose centre is nearest to the anchor. */
export function nearestFree(pg, size, anchor) {
  for (const s of stampScales(size)) {
    const w = size.w * s;
    const h = size.h * s;
    let best = null;
    let far = Infinity;
    for (let x0 = EDGE; x0 + w <= 100 - EDGE + 1e-9; x0 += GRID) {
      for (let y0 = EDGE; y0 + h <= 100 - EDGE + 1e-9; y0 += GRID) {
        const d = (x0 + w / 2 - anchor.x) ** 2 + (y0 + h / 2 - anchor.y) ** 2;
        if (d >= far) continue;
        const b = { x0, x1: x0 + w, y0, y1: y0 + h };
        if (pg.some(l => hits(grow(b, STAMP_GAP), l))) continue;
        best = b;
        far = d;
      }
    }
    if (best) return { x: (best.x0 + best.x1) / 2, y: (best.y0 + best.y1) / 2, s };
  }
  return null;
}

const firstFree = (candidates, pg) => candidates.find(c => stampFits(stampBox(c.x, c.y, c.s, c.size), pg));

/* The stamp on an empty signature line (a rule of underscores or dots), centred on it: its lower edge on the line, else across it, else hanging
   under it; the line itself may be covered (it is a blank to sign on), no other text. null when none of these has room at any scale. */
function onRule(rule, pg, size) {
  const others = pg.filter(l => l !== rule.line);
  const cx = (rule.x + rule.x1) / 2;
  const centred = y => s => ({ x: clamp(cx, EDGE + size.w * s / 2, 100 - EDGE - size.w * s / 2), y: y(s), s, size });
  const scales = stampScales(size);
  for (const y of [s => rule.y1 - size.h * s / 2, () => rule.y, s => rule.y0 + size.h * s / 2]) {
    const found = firstFree(scales.map(centred(y)), others);
    if (found) return found;
  }
  return null;
}

/* Where the stamp goes at a signature site: { page, x, y, s }, x and y the centre of its box in % of the page; null when the site's page has no room.
   spot: as for fitToLine; size: { w, h, min } of the stamp on that page.
   A signature field: centred in it, as large as fits up to scale 1. A line: centred on it, its lower edge just above it.
   A label with no line: where the signature would go (after a label ending in a colon, its left edge on the site; else centred, above it).
   Each one from scale 1 down to size.min; when none is free, the free place nearest to the site on its page. */
export function fitStamp(spot, lines, size) {
  const pg = lines.filter(l => l.page === spot.page);
  const scales = stampScales(size);
  const centred = (x, y) => s => ({ x: clamp(x, EDGE + size.w * s / 2, 100 - EDGE - size.w * s / 2), y, s, size });
  let make = null;
  if (spot.kind === 'field' && spot.box) {
    const b = spot.box;
    make = centred((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  } else if (spot.kind === 'label' && spot.box) {
    const rule = findRule(spot, lines);
    if (rule) {
      make = s => centred((rule.x + rule.x1) / 2, rule.y0 - STAMP_GAP - 0.1 - size.h * s / 2)(s);
      const near = firstFree(scales.map(make), pg) ?? onRule(rule, pg, size);
      if (near) return { page: spot.page, x: near.x, y: near.y, s: near.s };
    } else if (spot.align === 'start') make = s => ({ x: spot.x + size.w * s / 2, y: spot.y, s, size });
    else make = s => centred(spot.x, spot.y + (spot.h || 0) / 2 - size.h * s / 2)(s);
  }
  let near = make && firstFree(scales.map(make), pg);
  // a label with no line and no room on it («Fdo. El arrendatario»): under the label, where the signature goes, else above it; never beside it
  const label = spot.kind === 'label' && spot.box && !spot.align && !findRule(spot, lines) ? spot.box : null;
  if (!near && label) {
    const cx = (label.x0 + label.x1) / 2;
    near = firstFree(scales.map(k => centred(cx, label.y1 + STAMP_GAP + 0.1 + size.h * k / 2)(k)), pg)
      ?? firstFree(scales.map(k => centred(cx, label.y0 - STAMP_GAP - 0.1 - size.h * k / 2)(k)), pg);
  }
  if (near) return { page: spot.page, x: near.x, y: near.y, s: near.s };
  const anchor = label ? { x: (label.x0 + label.x1) / 2, y: label.y1 + size.h / 2 } : { x: spot.align === 'start' ? spot.x + size.w / 2 : spot.x, y: spot.y };
  const room = nearestFree(pg, size, anchor);
  return room && { page: spot.page, ...room };
}

/* Where the stamp goes on a click: { page, x, y, s }, as fitAtPoint places a signature (its left edge on the click), never below size.min
   and clear of every line; when that finds no free place, the free place nearest to the click on its page; with none, on the click at size.min. */
export function fitStampAtPoint(at, lines, size) {
  const pg = lines.filter(l => l.page === at.page);
  // a click on or near an empty signature line: the stamp goes on that line
  const rule = pg.filter(l => ALONE.test(l.text) && at.x >= l.x - 1 && at.x <= l.x1 + 1 && Math.abs(at.y - l.y) <= 8)
    .sort((p, q) => Math.abs(p.y - at.y) - Math.abs(q.y - at.y))[0];
  const lined = rule && onRule({ x: rule.x, x1: rule.x1, y0: rule.y0, y1: rule.y1, y: rule.y, line: rule }, pg, size);
  if (lined) return { page: at.page, x: lined.x, y: lined.y, s: lined.s };
  const g = fitAtPoint(at, lines, size, { min: size.min, rules: true, gap: STAMP_GAP });
  if (stampFits(stampBox(g.x, g.y, g.s, size), pg)) return g;
  const room = nearestFree(pg, size, { x: at.x + size.w / 2, y: at.y });
  return room ? { page: at.page, ...room } : g;
}

/* Where the stamp goes when the document has no signature site: { page, x, y, s } or null when no page has room.
   pages: the number of pages; sizeOf(k): { w, h, min } of the stamp on page k. From the last page back, the free place nearest to
   just under the page's last line, at its left margin (the top of an empty page); the first page with room is the one. */
export function freeStamp(pages, lines, sizeOf) {
  for (let k = pages - 1; k >= 0; k--) {
    const pg = lines.filter(l => l.page === k);
    const size = sizeOf(k);
    const left = pg.length ? Math.max(EDGE, Math.min(...pg.map(l => l.x))) : 10;
    const below = pg.length ? Math.max(...pg.map(l => l.y1)) : 8;
    const room = nearestFree(pg, size, { x: left + size.w / 2, y: below + STAMP_GAP + size.h / 2 });
    if (room) return { page: k, ...room };
  }
  return null;
}

/* The area of a signature site, in % of the page: { x0, x1, y0, y1 }. The box where pdf/ would put the signature, its label,
   its line (findRule) and, for a role named over or under its line, the room between them; a signature field is its own box. */
export function spotArea(spot, lines) {
  if (spot.kind === 'field' && spot.box) return { ...spot.box };
  const w = spot.w || NOMINAL.w;
  const h = spot.h || NOMINAL.h;
  const x0 = spot.align === 'start' ? spot.x : spot.x - w / 2;
  const parts = [{ x0, x1: x0 + w, y0: spot.y - h / 2, y1: spot.y + h / 2 }];
  if (spot.box) parts.push(spot.box);
  const rule = spot.box && findRule(spot, lines);
  if (rule) parts.push({ x0: rule.x, x1: rule.x1, y0: rule.y0, y1: rule.y1 });
  return {
    x0: Math.min(...parts.map(b => b.x0)), x1: Math.max(...parts.map(b => b.x1)),
    y0: Math.min(...parts.map(b => b.y0)), y1: Math.max(...parts.map(b => b.y1)),
  };
}

/* The site under a click: the one whose area (spotArea), grown by pad ({ x, y } in % of the page), holds at ({ page, x, y } in %);
   the nearest centre when the grown areas of two sites overlap; null when there is none. */
export function spotUnder(spots, lines, at, pad = { x: 0, y: 0 }) {
  const near = spots.filter(s => s.page === at.page).map(s => ({ s, b: spotArea(s, lines) }))
    .filter(({ b }) => at.x >= b.x0 - pad.x && at.x <= b.x1 + pad.x && at.y >= b.y0 - pad.y && at.y <= b.y1 + pad.y);
  const far = ({ b }) => ((b.x0 + b.x1) / 2 - at.x) ** 2 + ((b.y0 + b.y1) / 2 - at.y) ** 2;
  return near.sort((p, q) => far(p) - far(q))[0]?.s ?? null;
}
