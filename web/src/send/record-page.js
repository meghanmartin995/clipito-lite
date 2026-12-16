/* Adds the signature record to the end of a signed PDF with pdf-lib. Infrastructure. */
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

const A4 = [595.28, 841.89];
const MARGIN = 56;

const TEXT = {
  es: {
    title: 'Registro de firma', signer: 'Firmado por', when: 'Cuándo (hora del servidor)', sent: 'Huella SHA-256 del documento enviado',
    signed: 'Huella SHA-256 del documento firmado', kind: 'Firma electrónica simple.',
    stamp: 'Sello de tiempo RFC 3161 (no cualificado)', noStamp: 'Sin sello: la autoridad de tiempo no respondió.',
    note: 'La huella del documento firmado es la del archivo que subió quien firma, antes de añadir esta página.',
    code_sent: 'Código enviado', code_verified: 'Código verificado', via: { sms: 'SMS a', email: 'Correo a' },
    history: 'Historial', ip: 'IP',
    events: { sent: 'Enviado', opened: 'Abierto', consent: 'Aceptó firmar de forma electrónica', signed: 'Firmado', declined: 'Rechazado' },
  },
  en: {
    title: 'Signature record', signer: 'Signed by', when: 'When (server time)', sent: 'SHA-256 of the document sent',
    signed: 'SHA-256 of the signed document', kind: 'Simple electronic signature.',
    stamp: 'RFC 3161 time stamp (non-qualified)', noStamp: 'No stamp: the time authority did not respond.',
    note: 'The signed document hash is that of the file the signer uploaded, before this page was added.',
    code_sent: 'Code sent', code_verified: 'Code verified', via: { sms: 'SMS to', email: 'Email to' },
    history: 'History', ip: 'IP',
    events: { sent: 'Sent', opened: 'Opened', consent: 'Agreed to sign electronically', signed: 'Signed', declined: 'Declined' },
  },
};

function whenText(iso, lang) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'UTC' }).format(date) + ' UTC';
}

const BROWSERS = [
  [/Edg(A|iOS)?\//, 'Edge'], [/SamsungBrowser\//, 'Samsung Internet'], [/OPR\/|Opera/, 'Opera'], [/Firefox\/|FxiOS\//, 'Firefox'],
  [/CriOS\/|Chrome\//, 'Chrome'], [/Safari\//, 'Safari'],
];
const DEVICES = [
  [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'ChromeOS'], [/Macintosh|Mac OS X/, 'Mac'], [/Linux/, 'Linux'],
];

/* The browser and device of a User-Agent in a few words, as «Safari · iPhone»; '' when neither is known. */
export function deviceOf(userAgent) {
  const ua = String(userAgent ?? '');
  const browser = BROWSERS.find(([re]) => re.test(ua))?.[1];
  const device = DEVICES.find(([re]) => re.test(ua))?.[1];
  return [browser, device].filter(Boolean).join(' · ');
}

/* The text with what Helvetica cannot write turned into "?". */
function writable(font, text) {
  const known = new Set(font.getCharacterSet());
  return [...String(text)].map(c => (known.has(c.codePointAt(0)) ? c : '?')).join('');
}

/* Breaks a text into lines that fit the width. */
function wrap(font, text, size, width) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/* Draws the record on a new A4 page at the end of doc (and a second one if the history does not fit).
   record: { signerName, signedAt, documentSha256, signedSha256, timestamp: { time, authority } | null, events: [{ type, at, ip, userAgent }],
   code (optional): the events of the code to sign, [{ type: code_sent | code_verified, at, channel, to (masked) }] }. */
async function drawRecordPage(doc, record, lang) {
  const t = TEXT[lang === 'en' ? 'en' : 'es'];
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);
  let page = doc.addPage(A4);
  const width = A4[0] - 2 * MARGIN;
  let y = A4[1] - MARGIN - 10;

  const put = (text, { font = regular, size = 11, color = rgb(0.1, 0.1, 0.12), gap = 6 } = {}) => {
    for (const line of wrap(font, writable(font, text), size, width)) {
      if (y < MARGIN) { page = doc.addPage(A4); y = A4[1] - MARGIN - 10; }
      page.drawText(line, { x: MARGIN, y, size, font, color });
      y -= size * 1.35;
    }
    y -= gap;
  };

  put(t.title, { font: bold, size: 20, gap: 18 });
  put(t.signer, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
  put(record.signerName, { size: 12, gap: 12 });
  put(t.when, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
  put(whenText(record.signedAt, lang), { size: 12, gap: 12 });
  put(t.sent, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
  put(record.documentSha256, { font: mono, size: 9, gap: 12 });
  put(t.signed, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
  put(record.signedSha256, { font: mono, size: 9, gap: 12 });
  put(t.stamp, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
  put(record.timestamp ? `${whenText(record.timestamp.time, lang)}, ${record.timestamp.authority}` : t.noStamp, { size: 12, gap: 18 });
  for (const event of (record.code ?? []).filter(e => t[e.type])) {
    put(t[event.type], { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 0 });
    put(`${whenText(event.at, lang)} · ${t.via[event.channel] ?? event.channel} ${event.to}`, { size: 12, gap: 18 });
  }
  const events = Array.isArray(record.events) ? record.events : [];
  if (events.length) {
    put(t.history, { font: bold, size: 9, color: rgb(0.4, 0.4, 0.45), gap: 4 });
    for (const event of events) {
      put(`${whenText(event.at, lang)} · ${t.events[event.type] ?? event.type}`, { size: 10, gap: 0 });
      const where = [event.ip ? `${t.ip} ${event.ip}` : '', deviceOf(event.userAgent)].filter(Boolean).join(' · ');
      if (where) put(where, { size: 9, color: rgb(0.25, 0.25, 0.3), gap: 0 });
      if (event.userAgent) put(event.userAgent, { font: mono, size: 6.5, color: rgb(0.45, 0.45, 0.5), gap: 0 });
      y -= 6;
    }
    y -= 8;
  }
  put(t.kind, { font: bold, size: 11, gap: 4 });
  put(t.note, { size: 9, color: rgb(0.4, 0.4, 0.45) });
}

/* bytes: the signed PDF; record as in drawRecordPage. Returns the bytes of the PDF with the record page last. */
export async function addRecordPage(bytes, record, { lang = 'es' } = {}) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  await drawRecordPage(doc, record, lang);
  return doc.save();
}

/* The record page alone, as a one-page PDF: the same page addRecordPage adds to the signed copy. */
export async function recordPagePdf(record, { lang = 'es' } = {}) {
  const doc = await PDFDocument.create();
  doc.setTitle(TEXT[lang === 'en' ? 'en' : 'es'].title);
  await drawRecordPage(doc, record, lang);
  return doc.save();
}
