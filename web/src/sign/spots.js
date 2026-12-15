/* Chooses which signature site is the person's (their details, the role words of the labels, the only party that still has blanks) and fits the signature to its line. Service: pure, imports nothing. */

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const compact = s => norm(s).replace(/[\s.\-]/g, '');
const LABEL = /^\s*(fdo\b\.?|firma\b)/i;
const BLANKS = /_{3,}|\.{6,}/;
const IDENTITY = /\b[xyz]?\d{7,8}[a-z]\b|\b[a-hj-np-suvw]\d{7}[0-9a-j]\b|\b(d\.|dna?\.|sr\.|sra\.)\s+\p{Lu}/iu;
const BELOW = 9; // % of the page height under a label that still counts as its column
const BESIDE = 30; // % of the page width to the right of a label on its line

const roleOf = label => norm(label).replace(/^(fdo\.?|firma|signature|signed)\s*(de la|del|de|by|of the|of)?\s*:?\s*/, '').replace(/[:.\s]+$/, '');

/* Role words as data: roots of who receives the document and of who issues it. Add words here, the logic does not change. */
const RECIPIENT = ['arrendatario', 'inquilino', 'cliente', 'comprador', 'alumno', 'titular', 'solicitante', 'deudor', 'consumidor', 'usuario', 'padre', 'madre', 'tutor',
  'tenant', 'lessee', 'client', 'customer', 'buyer', 'purchaser', 'student', 'holder', 'applicant', 'debtor', 'borrower', 'parent', 'guardian'];
const ISSUER = ['arrendador', 'propietario', 'profesional', 'empresa', 'vendedor', 'proveedor', 'prestador', 'colegio', 'banco', 'acreedor', 'entidad',
  'landlord', 'lessor', 'owner', 'provider', 'supplier', 'seller', 'vendor', 'company', 'contractor', 'school', 'bank', 'creditor', 'lender'];

/* Every written form of a root: plural and, for -o and -or words, the feminine. */
function forms(root) {
  const stem = root.replace(/(o|or)$/, '');
  const fem = /o$/.test(root) ? [`${stem}a`] : /or$/.test(root) ? [`${root}a`] : [];
  return [root, ...fem].flatMap(w => [w, `${w}s`, `${w}es`]);
}
const SIDE = new Map([...RECIPIENT.map(r => [r, 'recipient']), ...ISSUER.map(r => [r, 'issuer'])].flatMap(([r, side]) => forms(r).map(f => [f, side])));

/* 'recipient', 'issuer' or null: whole words only, so "clientela" is no role, and null when a label names both sides. */
export function roleSide(label) {
  const words = norm(String(label || '').replace(/([a-z])([A-Z])/g, '$1 $2')).split(/[^a-z]+/);
  const sides = new Set(words.map(w => SIDE.get(w)).filter(Boolean));
  return sides.size === 1 ? [...sides][0] : null;
}

/* Text under a label, in its column, or next to it on the same line. */
function around(spot, lines) {
  const b = spot.box;
  if (!b) return '';
  return lines.filter(l => l.page === spot.page && !LABEL.test(l.text)).filter(l => {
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

/* From the line that defines each role to the next line that defines another, a label, a page break or a larger gap. */
function parties(roles, lines) {
  const sorted = [...lines].sort((p, q) => p.page - q.page || p.y - q.y);
  const gaps = sorted.slice(1).map((l, i) => (l.page === sorted[i].page ? l.y - sorted[i].y : 0)).filter(g => g > 0.2).sort((a, b) => a - b);
  const pitch = gaps.length ? gaps[Math.floor((gaps.length - 1) / 4)] : 3;
  const defined = sorted.map(l => (LABEL.test(l.text) ? [] : roles.filter(r => defines(l, r))));
  const out = new Map();
  sorted.forEach((l, i) => {
    for (const role of defined[i]) {
      let text = l.text;
      for (let j = i + 1; j < sorted.length; j++) {
        const m = sorted[j];
        if (m.page !== l.page || LABEL.test(m.text) || defined[j].some(r => r !== role) || m.y - sorted[j - 1].y > 1.6 * pitch) break;
        text += `\n${m.text}`;
      }
      out.set(role, `${out.get(role) || ''}\n${text}`);
    }
  });
  return out;
}

const pick = list => (list.length === 1 ? { spot: list[0] } : { ask: list });

/* data: { spots, lines } from findSignSpots plus the added texts (marked added: true); details: { name, dni } from "Tus datos".
   Order: details in the document's own text or next to the label, role words, details in the added texts of a party, the only party with blanks.
   Returns { spot }, { ask: [spots] } or { none: true }. */
export function chooseSpot({ spots, lines }, details = {}) {
  if (!spots.length) return { none: true };
  if (spots.length === 1) return { spot: spots[0] };
  const nameTerm = norm(details.name).length >= 3 ? norm(details.name) : '';
  const dniTerm = compact(details.dni).length >= 7 ? compact(details.dni) : '';
  const has = text => Boolean((nameTerm && norm(text).includes(nameTerm)) || (dniTerm && compact(text).includes(dniTerm)));
  const roles = [...new Set(spots.map(s => (s.kind === 'label' ? roleOf(s.label) : '')).filter(Boolean))];
  const own = parties(roles, lines.filter(l => !l.added));
  const all = parties(roles, lines);
  const partyOf = (map, s) => (s.kind === 'label' ? map.get(roleOf(s.label)) || '' : '');

  if (nameTerm || dniTerm) {
    const mine = spots.filter(s => has(`${s.label}\n${around(s, lines)}`) || has(partyOf(own, s)));
    if (mine.length) return pick(mine);
  }

  const sides = spots.map(s => roleSide(s.label));
  if (sides.includes('recipient') && sides.includes('issuer') && sides.every(Boolean)) return pick(spots.filter((s, i) => sides[i] === 'recipient'));

  if (nameTerm || dniTerm) {
    const mine = spots.filter(s => has(partyOf(all, s)));
    if (mine.length) return pick(mine);
  }

  const known = roles.filter(r => all.has(r));
  if (known.length >= 2 && known.length === roles.length) {
    const open = known.filter(r => BLANKS.test(all.get(r)));
    const filled = known.filter(r => !BLANKS.test(all.get(r)) && IDENTITY.test(all.get(r)));
    if (open.length === 1 && filled.length === known.length - 1) {
      const mine = spots.filter(s => s.kind === 'label' && roleOf(s.label) === open[0]);
      if (mine.length) return pick(mine);
    }
  }
  return { ask: spots };
}

const MARGIN = 0.4; // % of the page height kept free around the signature
const MIN_FIT = 0.3; // smallest scale the signature is shrunk to so it does not touch text
const ALONE = /^_{3,}$/;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const hits = (box, l) => l.x < box.x1 && (l.x1 ?? l.x) > box.x0 && l.y0 < box.y1 && l.y1 > box.y0;
const onBox = box => l => Math.abs(l.x - box.x0) < 0.3 && Math.abs(l.x1 - box.x1) < 0.3 && Math.abs(l.y0 - box.y0) < 0.3;

/* The line of a signature site, in % of the page: { x, x1, y0, y1, y, line } or null.
   The underlined part of the label's own line, a line of underscores below it in its column (nearest its centre), or one beside it on its row. */
export function findRule(spot, lines) {
  const b = spot.box;
  if (!b) return null;
  const pg = lines.filter(l => l.page === spot.page);
  const own = pg.find(onBox(b));
  const m = own && /(_{3,}|\.{6,})\s*$/.exec(own.text);
  if (m) return { x: own.x + (own.x1 - own.x) * m.index / own.text.length, x1: own.x1, y0: own.y0, y1: own.y1, y: own.y, line: own };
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
   With a line: no wider than the line, centred on it, its lower edge on the line (centred on the line when it does not fit above). Without: after the label or above it, no wider than the room left. */
export function fitToLine(spot, lines, natural) {
  const pg = lines.filter(l => l.page === spot.page);
  const free = (box, others) => !others.some(l => hits(box, l));
  const w1 = Math.max(natural.w, 1);
  const steps = (top, floor) => { const out = []; for (let s = top; s > floor - 1e-9; s -= 0.05) out.push(Math.round(s * 100) / 100); return out.length ? out : [floor]; };
  if (spot.kind !== 'label' || !spot.box) return { page: spot.page, x: spot.x, y: spot.y, s: 1 };
  const rule = findRule(spot, lines);

  if (rule) {
    const others = pg.filter(l => l !== rule.line);
    const top = Math.min(1, (rule.x1 - rule.x) / w1);
    const cx = (rule.x + rule.x1) / 2;
    const base = rule.y1 - 0.1;
    const at = (s, centred) => {
      const w = natural.w * s;
      const h = natural.h * s;
      const y = centred ? rule.y : base - h / 2;
      return { page: spot.page, x: clamp(cx, w / 2 + 1, 99 - w / 2), y, s, box: { x0: cx - w / 2, x1: cx + w / 2, y0: y - h / 2 - MARGIN / 2, y1: y + h / 2 } };
    };
    for (const centred of [false, true]) {
      const s = steps(top, top / 2).find(k => free(at(k, centred).box, others));
      if (s) { const { box, ...out } = at(s, centred); return out; }
    }
    const { box, ...out } = at(top, true);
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
