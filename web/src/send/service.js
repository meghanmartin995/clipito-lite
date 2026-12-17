/* Rules of sending a document to be signed by link. Pure: no DOM, no network, imports nothing. */

export const MAX_NAME = 80;
export const MAX_REASON = 500;
export const MAX_BLANKS = 20;
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const SIGN_PATH = '/firmar/';
export const VIEW_PATH = '/ver/';
export const PHONE_POLL_MS = 2000; // how often the computer asks whether the phone has sent the signature
export const PHONE_MAX_BYTES = 300 * 1024;
const PNG_BASE64_START = 'iVBORw0KGgo'; // the 8 bytes every PNG starts with, in base64

const DESCENT = 0.2; // of the font size, below the baseline: the box of a blank starts there (as fill/ draws it)
const BOX_HEIGHT = 1.2; // of the font size
const SAME_SPOT = 2; // % of the page: two sites closer than this are the same one
const SIGNATURE_HEIGHT = 0.09; // of the page width, as the signature the person draws is added
const SIGNATURE_MAX_WIDTH = 0.35; // of the page width
// The line of the signer's site, and the fit to it, as the sender's signature (sign/spots.js fitToLine):
const MIN_FIT = 0.3; // smallest scale the signature shrinks to so it does not touch text, unless the line itself is narrower
const MAX_FIT = 2.5; // largest scale it grows to on a wide line
const RULE_BELOW = 12; // % of the page height under the site where its line can be
const FIT_MARGIN = 0.4; // % of the page height kept free above the signature
const RULE = /^(?:_{3,}|\.{6,})$/;
const RULE_END = /(_{3,}|\.{6,})\s*$/;

const round2 = value => Math.round(value * 100) / 100;
const isBlank = value => value === undefined || value === null || String(value).trim() === '';

/* The link of a request: the token goes after the #, so it never reaches the server hosting the page. */
export const signLink = (origin, token) => `${String(origin).replace(/\/+$/, '')}${SIGN_PATH}#${token}`;

/* The link of a document sent only to read and download (Solo enviar), with the token after the # as well. */
export const viewLink = (origin, token) => `${String(origin).replace(/\/+$/, '')}${VIEW_PATH}#${token}`;

/* The token of a link opened by the person who signs: what follows the #. */
export const tokenOf = hash => String(hash ?? '').replace(/^#/, '').trim();

/* The name of who signs as it is sent: trimmed, spaces collapsed, at most 80 characters. '' when there is none. */
export const cleanName = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/* The reason for not signing as it is sent: trimmed, at most 500 characters. */
export const cleanReason = value => String(value ?? '').trim().slice(0, MAX_REASON);

/* The site where the other person signs: the first site of the document that is not mine.
   sites: { spots, mine } with spots as pdf/ finds them (page 0-based, x and y in % of the page) and mine as findSignSite gives it.
   Returns { page (1-based), x, y } with the centre of the signature, or null: without my own site there is no way to tell which one is the other's. */
export function pickSignerSpot({ spots, mine } = {}) {
  if (!mine) return null;
  const other = (spots ?? []).find(s => !(s.page === mine.page && Math.abs(s.x - mine.x) < SAME_SPOT && Math.abs(s.y - mine.y) < SAME_SPOT));
  if (!other) return null;
  const x = other.align === 'start' ? other.x + (other.w ?? 0) / 2 : other.x;
  return { page: other.page + 1, x: round2(x), y: round2(other.y) };
}

/* The site sent with the document: the other site (pickSignerSpot); when the document has only her site and her signature is on the page,
   a place beside that signature (to its right, or under it when the page has no room), so the two signatures never land on top of each other.
   sites.signed: { page (0-based), x, y } the centre of her signature in % of the page, or null. Otherwise null: the signer chooses. */
const BESIDE = 35; // % of the page width between the two centres: the widest signature (SIGNATURE_MAX_WIDTH) fits between them
const BELOW = 10; // % of the page height
const NEAR = 12; // % of the page height: her signature this close to her site is on it
export function signerSpotOf(sites) {
  const spot = pickSignerSpot(sites);
  const sig = sites?.signed;
  if (spot || !sites?.mine || !sig) return spot;
  if (sig.page !== sites.mine.page || Math.abs(sig.y - sites.mine.y) > NEAR) return null; // she signed somewhere else: her site is still free, the signer chooses
  if (sig.x + BESIDE + (SIGNATURE_MAX_WIDTH * 100) / 2 <= 99) return { page: sig.page + 1, x: round2(sig.x + BESIDE), y: round2(sig.y) };
  return { page: sig.page + 1, x: round2(sig.x), y: round2(Math.min(95, sig.y + BELOW)) };
}

/* The blanks left empty for the signer, as the API takes them: page 1-based, x and the baseline y, the width and the size in PDF points.
   pages: the pages of the PDF that is sent, in order; fills: the fills of the document by page id. */
export function blanksOf(pages, fills) {
  const out = [];
  pages.forEach((page, index) => {
    for (const fill of fills?.[page.id] ?? []) {
      if (!isBlank(fill.value)) continue;
      out.push({
        page: index + 1, kind: String(fill.kind), key: fill.key, ...(fill.name === undefined ? {} : { name: fill.name }),
        x: round2(fill.x), y: round2(fill.base), w: round2(fill.w), size: round2(fill.size),
      });
    }
  });
  return out.slice(0, MAX_BLANKS);
}

/* Where a blank shows over the sheet, in % of the sheet, given the page as pdf/ measures it: { w, h, rot } unrotated and the total turn. */
export function placeBlank(blank, geo) {
  const { w: W, h: H, rot = 0 } = geo;
  const rect = { x: blank.x, y: blank.y - DESCENT * blank.size, w: blank.w, h: BOX_HEIGHT * blank.size };
  const cx = rect.x + rect.w / 2;
  const cyTop = H - (rect.y + rect.h / 2);
  const [sw, sh] = rot % 180 ? [H, W] : [W, H];
  const [px, py] = rot === 90 ? [H - cyTop, cx] : rot === 180 ? [W - cx, H - cyTop] : rot === 270 ? [cyTop, W - cx] : [cx, cyTop];
  return {
    left: ((px - rect.w / 2) / sw) * 100, top: ((py - rect.h / 2) / sh) * 100,
    width: (rect.w / sw) * 100, height: (rect.h / sh) * 100, rotate: rot, size: (blank.size / sw) * 100,
  };
}

/* The size a text takes to fit the width of its blank: the blank's own size, smaller if it does not fit, never under 6. */
export function fitSize(text, blank, measure) {
  const room = Math.max(1, blank.w - 2);
  const width = measure(text, blank.size);
  return width <= room ? blank.size : Math.max(6, round2((blank.size * room) / width));
}

/* What the signer's browser writes in the PDF for the blanks she filled: { fields: { name: value }, texts: [{ page, x, y, size, text }] }.
   values[i] is the text of blanks[i]; an empty one writes nothing. */
export function marksOfBlanks(blanks, values, measure) {
  const fields = {};
  const texts = [];
  blanks.forEach((blank, i) => {
    const text = String(values[i] ?? '').trim();
    if (!text) return;
    if (blank.kind === 'field' && blank.name !== undefined) fields[blank.name] = text;
    else texts.push({ page: blank.page, x: blank.x + 1, y: blank.y, size: fitSize(text, blank, measure), text });
  });
  return { fields, texts };
}

/* The index of the first blank without text, or -1. */
export const firstEmptyBlank = (blanks, values) => blanks.findIndex((_, i) => isBlank(values[i]));

/* Width and height of a PNG, read from its header; { w: 0, h: 0 } if it is not a PNG. */
export function pngSize(bytes) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!bytes || bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return { w: 0, h: 0 };
  const read = at => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  return { w: read(16), h: read(20) };
}

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const floor2 = value => Math.floor(value * 100 + 1e-9) / 100;

/* The line where the signer signs: on the page of at, a line of underscores or dots (or the underlined end of a line) that has at.x inside
   and is at the height of at.y or up to 12 % of the page below it; the nearest one. at: { page (1-based), x, y } in % of the page;
   lines: as pdf/ findSignSpots reads them (page 0-based, in % of the page). Returns { x, x1, y0, y1, y, line } or null. */
export function signerRule(at, lines = []) {
  const found = [];
  for (const line of lines) {
    if (line.page !== at.page - 1 || line.added) continue;
    const text = String(line.text ?? '');
    const alone = RULE.test(text.trim());
    const end = alone ? null : RULE_END.exec(text);
    if (!alone && !end) continue;
    const x = end ? line.x + ((line.x1 - line.x) * end.index) / text.length : line.x;
    if (x <= at.x && line.x1 >= at.x && line.x1 > x && line.y1 >= at.y && line.y0 - at.y <= RULE_BELOW) found.push({ x, x1: line.x1, y0: line.y0, y1: line.y1, y: line.y, line });
  }
  return found.sort((a, b) => a.y0 - b.y0)[0] ?? null;
}

/* The signature image as pdf/overlay.js takes it: the centre in fractions of the page, the size in fractions of its width.
   It starts 0.09 of the page width high and at most 0.35 wide. fit: { lines, size }: the lines of the document and the size of the page of at
   as it is seen ({ w, h }). With a line under at it fits that line as the sender's signature does: as wide as the line and never wider,
   between 0.3 and 2.5 times its starting size, centred on it with its lower edge on it, smaller while it touches other text, and centred
   on the line when it does not fit above it. Without a line it keeps its starting size, inside the page. */
export function signatureItem(at, png, { lines = [], size } = {}) {
  const { w, h } = pngSize(png);
  if (!w || !h) return null;
  let height = SIGNATURE_HEIGHT;
  let width = height * (w / h);
  if (width > SIGNATURE_MAX_WIDTH) {
    height = (height * SIGNATURE_MAX_WIDTH) / width;
    width = SIGNATURE_MAX_WIDTH;
  }
  const ratio = size?.w > 0 && size?.h > 0 ? size.w / size.h : null; // of the page height, one page width
  const rule = ratio ? signerRule(at, lines) : null;
  if (!rule) {
    const tall = ratio ? height * ratio : 0;
    return {
      kind: 'image', x: clamp(at.x / 100, width / 2 + 0.01, 0.99 - width / 2), y: ratio ? clamp(at.y / 100, tall / 2 + 0.01, 0.99 - tall / 2) : at.y / 100,
      w: width, h: height, png,
    };
  }
  const others = lines.filter(l => l.page === at.page - 1 && l !== rule.line);
  const top = floor2(Math.min(MAX_FIT, (rule.x1 - rule.x) / (width * 100)));
  const lowest = Math.min(top, MIN_FIT);
  const cx = (rule.x + rule.x1) / 2;
  const place = (s, centred) => {
    const wide = width * s * 100;
    const tall = height * s * 100 * ratio;
    const x = clamp(cx, wide / 2 + 1, 99 - wide / 2);
    const y = centred ? rule.y : rule.y1 - 0.1 - tall / 2;
    return { s, x, y, box: { x0: x - wide / 2, x1: x + wide / 2, y0: y - tall / 2 - FIT_MARGIN / 2, y1: y + tall / 2 } };
  };
  const free = box => !others.some(l => l.x < box.x1 && (l.x1 ?? l.x) > box.x0 && l.y0 < box.y1 && l.y1 > box.y0);
  let best = null;
  for (const centred of [false, true]) {
    for (let k = 0; !best; k++) {
      const s = floor2(top - 0.05 * k);
      if (s < lowest - 1e-9) break;
      const candidate = place(s, centred);
      if (free(candidate.box)) best = candidate;
    }
    if (best) break;
  }
  best ??= place(Math.min(top, 1), true);
  return { kind: 'image', x: best.x / 100, y: best.y / 100, w: width * best.s, h: height * best.s, png };
}

/* What a person who sent a document sees: the text of Enviar in the top bar for the state of the send. */
export function buttonText(entry) {
  if (!entry) return 'Enviar';
  // waiting: the link was made, but it may never have been sent, so the button stays «Enviar» (she can copy it again)
  // signed: the chat says who signed, so the button goes back to «Enviar» (to send the signed copy to someone else)
  if (entry.status === 'declined') return 'No firmado · Enviar de nuevo';
  return 'Enviar';
}

/* The main button when sending is the next step: «Enviar a Laura» when the name is known; after a refusal, the same text as Enviar.
   A file only sent to read (shared) says Enviar: the name was not someone who signs. */
export const mainText = entry => (entry?.status === 'declined' ? buttonText(entry) : entry?.signer && entry.status !== 'shared' ? `Enviar a ${entry.signer}` : 'Enviar');

/* Whether a document only sent to read still has its link: it expires after 7 days. */
export const shareAlive = (entry, now = Date.now()) => entry?.status === 'shared' && !(Date.parse(entry.expiresAt) <= now);

/* The state of the send on the card of a file; '' when it was not sent. now: for a share, which says nothing once its link expired. */
export function cardText(entry, now = Date.now()) {
  if (!entry) return '';
  if (entry.status === 'shared') return shareAlive(entry, now) ? `Enviado a ${entry.signer}` : '';
  if (entry.status === 'waiting') return `Esperando a ${entry.signer}`;
  if (entry.status === 'signed') return 'Firmado';
  if (entry.status === 'declined') return 'No firmado';
  return '';
}

/* The files of Archivos whose send still waits for an answer, each once and in order. find(fileId) gives the kept entry or null. */
export const pendingSends = (fileIds, find) => [...new Set(fileIds ?? [])].filter(id => id && find(id)?.status === 'waiting');

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const pad2 = n => String(n).padStart(2, '0');

/* A moment as the ask box reads it, in local time: «15 de diciembre de 2026, a las 10:42». '' when there is none or it is not a date. */
export function momentText(value) {
  if (value === undefined || value === null || value === '') return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}, a las ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/* The state of one document's send as the ask box reads it, after the pages: who it went to and when, and whether they signed
   (and when), are still to sign, or will not sign (and why). '' when the document was not sent. Only this entry: never other documents. */
export function sendContext(entry) {
  if (!entry || !['waiting', 'signed', 'declined', 'shared'].includes(entry.status)) return '';
  const who = cleanName(entry.signer) || 'La otra persona';
  const sent = momentText(entry.sentAt);
  if (entry.status === 'shared') return ['Estado del envío de este documento:', `Enviado a ${who}${sent ? ` el ${sent}` : ''} solo para verlo y descargarlo, sin firma.`].join('\n');
  const lines = ['Estado del envío a firmar de este documento:', `Enviado a ${who}${sent ? ` el ${sent}` : ''}.`];
  if (entry.status === 'waiting') lines.push(`${who} aún no ha firmado.`);
  if (entry.status === 'signed') {
    const at = momentText(entry.record?.signedAt);
    lines.push(at ? `${who} firmó el ${at}.` : `${who} ya ha firmado.`);
  }
  if (entry.status === 'declined') {
    const reason = cleanReason(entry.reason);
    lines.push(reason ? `${who} no va a firmar. Motivo: «${reason}».` : `${who} no va a firmar.`);
  }
  return lines.join('\n');
}

/* The main button is Enviar when I signed, the document has a site that is not mine and it was not sent to be signed
   (or was refused, or was only sent to read). Without a site for someone else the main button never becomes Enviar. */
export function offersSend({ isReal, hasCert, signed, hasSite, entry }) {
  return Boolean(isReal && !hasCert && signed && hasSite && (!entry || entry.status === 'declined' || entry.status === 'shared'));
}

/* The two ways of the window Enviar: «Para que firme» (sign) when the document has a site for someone else, «Solo enviar» (share) otherwise.
   A document signed with a certificate can only be shared. */
export const sendModes = ({ hasSite, certified = false }) => (certified ? { modes: ['share'], mode: 'share' } : { modes: ['sign', 'share'], mode: 'sign' });

/* The certificate goes last: a document signed with a certificate is not sent, because the other signature would make mine invalid.
   Once it is waiting or signed there is nothing to block: the link is copied again or the record is shown. */
export const blocksSend = ({ hasCert, entry }) => Boolean(hasCert && entry?.status !== 'waiting' && entry?.status !== 'signed');

/* What the window Enviar does for the state of the send. */
export function sendAction(entry) {
  if (entry?.status === 'signed') return 'record';
  if (entry?.status === 'waiting') return 'copy';
  return 'window';
}

export const STAMP_LABEL = 'Sello de tiempo RFC 3161 (no cualificado)';
export const NO_STAMP = 'Sin sello: la autoridad de tiempo no respondió';

/* The record page of a signed copy: the lines it shows, in order, as { label, value }; a line with a moment also has { time, authority }. */
export function recordRows(record) {
  return [
    { label: 'Firmado por', value: record.signerName },
    { label: 'Cuándo', value: record.signedAt },
    { label: 'Huella del documento enviado', value: record.documentSha256 },
    { label: 'Huella del documento firmado', value: record.signedSha256 },
    record.timestamp
      ? { label: STAMP_LABEL, value: `${record.timestamp.time}, ${record.timestamp.authority}`, time: record.timestamp.time, authority: record.timestamp.authority }
      : { label: STAMP_LABEL, value: NO_STAMP },
  ];
}

/* The signature that came from the phone as an image address, or null when it is not a PNG of a size the API would have accepted. */
export function phoneSignatureUrl(base64) {
  const text = String(base64 ?? '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || !text.startsWith(PNG_BASE64_START)) return null;
  if (Math.floor((text.length * 3) / 4) > PHONE_MAX_BYTES) return null;
  return `data:image/png;base64,${text}`;
}
