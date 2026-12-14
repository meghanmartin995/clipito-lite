/* Chooses which signature site is the person's: by their details, or by the only party that still has blanks. Service: pure, imports nothing. */

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const compact = s => norm(s).replace(/[\s.\-]/g, '');
const LABEL = /^\s*(fdo\b\.?|firma\b)/i;
const BLANKS = /_{3,}|\.{6,}/;
const IDENTITY = /\b[xyz]?\d{7,8}[a-z]\b|\b[a-hj-np-suvw]\d{7}[0-9a-j]\b|\b(d\.|dna?\.|sr\.|sra\.)\s+\p{Lu}/iu;
const BELOW = 9; // % of the page height under a label that still counts as its column
const BESIDE = 30; // % of the page width to the right of a label on its line

const roleOf = label => norm(label).replace(/^(fdo\.?|firma)\s*(de la|del|de)?\s*:?\s*/, '').replace(/[:.\s]+$/, '');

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

/* data: { spots, lines } from findSignSpots plus the added texts; details: { name, dni } from "Tus datos".
   Returns { spot }, { ask: [spots] } or { none: true }. */
export function chooseSpot({ spots, lines }, details = {}) {
  if (!spots.length) return { none: true };
  if (spots.length === 1) return { spot: spots[0] };
  const nameTerm = norm(details.name).length >= 3 ? norm(details.name) : '';
  const dniTerm = compact(details.dni).length >= 7 ? compact(details.dni) : '';
  const has = text => Boolean((nameTerm && norm(text).includes(nameTerm)) || (dniTerm && compact(text).includes(dniTerm)));
  const roles = [...new Set(spots.map(s => (s.kind === 'label' ? roleOf(s.label) : '')).filter(Boolean))];
  const party = parties(roles, lines);

  if (nameTerm || dniTerm) {
    const mine = spots.filter(s => has(`${s.label}\n${around(s, lines)}`) || (s.kind === 'label' && has(party.get(roleOf(s.label)) || '')));
    if (mine.length) return pick(mine);
  }

  const known = roles.filter(r => party.has(r));
  if (known.length >= 2 && known.length === roles.length) {
    const open = known.filter(r => BLANKS.test(party.get(r)));
    const filled = known.filter(r => !BLANKS.test(party.get(r)) && IDENTITY.test(party.get(r)));
    if (open.length === 1 && filled.length === known.length - 1) {
      const own = spots.filter(s => s.kind === 'label' && roleOf(s.label) === open[0]);
      if (own.length) return pick(own);
    }
  }
  return { ask: spots };
}
