/* A screenshot, photo or file attached in the fill chat instead of typing the details: what can be attached, its limits,
   and its reading. A .txt and a PDF with text are read here, in the browser, and go the way a pasted text goes; a photo, a
   screenshot or a scanned PDF is read by the API (POST /api/details/read). Pure apart from the readers it is given. */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // before it is made smaller (always to 1568 px)
export const MAX_PDF_BYTES = 5 * 1024 * 1024;
export const MAX_TEXT_BYTES = 100 * 1024;
export const PDF_PAGES = 3; // only the first pages of a PDF are read
const MAX_BODY_BYTES = 1_900_000; // what the API takes in one request (2 MB), with room for the JSON
const MAX_ONE_IMAGE_BYTES = 1_300_000;
const MAX_TEXT_CHARS = 2000;

export const ATTACH_ACCEPT = 'image/*,.heic,.heif,.pdf,application/pdf,.txt,text/plain';

export const ATTACH = {
  label: 'Adjuntar',
  remove: 'Quitar',
  hint: 'o adjunta una captura',
  pdfPages: `Solo leo las ${PDF_PAGES} primeras páginas`,
  max: { image: 'Máximo 10 MB', pdf: 'Máximo 5 MB', text: 'Máximo 100 KB' },
  wrongType: 'Adjunta una imagen, un PDF o un .txt',
  one: 'Un archivo cada vez',
  unreadable: 'No puedo abrir el archivo. Prueba con otro.',
  nothing: { image: 'No encuentro datos en la imagen. Escríbelos o prueba con otra.', file: 'No encuentro datos en el archivo. Escríbelos o prueba con otro.' },
  noServer: 'Para leer imágenes falta actualizar el servidor. Escribe los datos.',
  limited: 'Por hoy no puedo leer más imágenes. Escribe los datos.',
  failed: 'No he podido leer la imagen. Escribe los datos o prueba otra vez.',
};
export const ATTACH_EN = {
  [ATTACH.label]: 'Attach', [ATTACH.remove]: 'Remove', [ATTACH.hint]: 'or attach a screenshot', [ATTACH.pdfPages]: `I only read the first ${PDF_PAGES} pages`,
  [ATTACH.max.image]: 'Up to 10 MB', [ATTACH.max.pdf]: 'Up to 5 MB', [ATTACH.max.text]: 'Up to 100 KB',
  [ATTACH.wrongType]: 'Attach an image, a PDF or a .txt', [ATTACH.one]: 'One file at a time', [ATTACH.unreadable]: "I can't open the file. Try another one.",
  [ATTACH.nothing.image]: "I can't find any details in the image. Type them or try another one.",
  [ATTACH.nothing.file]: "I can't find any details in the file. Type them or try another one.",
  [ATTACH.noServer]: 'Reading images needs a server update. Type the details.',
  [ATTACH.limited]: "I can't read more images today. Type the details.",
  [ATTACH.failed]: "I couldn't read the image. Type the details or try again.",
};

/* 'image', 'pdf', 'text' or null for a file that cannot be attached. */
export function kindOf(file) {
  const name = String(file?.name ?? '').toLowerCase();
  const type = String(file?.type ?? '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type === 'text/plain' || name.endsWith('.txt')) return 'text';
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp|avif)$/.test(name)) return 'image';
  return null;
}

/* Whether the files can be attached, before reading them: { ok: true, kind } or { ok: false, error } (one short line). */
export function checkAttachment(files) {
  const list = Array.from(files ?? []);
  if (list.length > 1) return { ok: false, error: ATTACH.one };
  const file = list[0];
  const kind = kindOf(file);
  if (!kind) return { ok: false, error: ATTACH.wrongType };
  const max = { image: MAX_IMAGE_BYTES, pdf: MAX_PDF_BYTES, text: MAX_TEXT_BYTES }[kind];
  if (!(file.size > 0)) return { ok: false, error: ATTACH.unreadable };
  if (file.size > max) return { ok: false, error: ATTACH.max[kind] };
  return { ok: true, kind };
}

/* A text from a file, ready to be read as an answer: no question marks (a question is left to the box), one space between
   words on each line, at most 2000 characters. */
export function cleanText(text) {
  return String(text ?? '')
    .replace(/[?¿]/g, ' ')
    .split('\n').map(line => line.replace(/[ \t\f\v\r]+/g, ' ').trim()).filter(Boolean).join('\n')
    .slice(0, MAX_TEXT_CHARS);
}

const LABELS = { name: 'Nombre', dni: 'DNI', address: 'Domicilio', email: 'Correo', phone: 'Teléfono', iban: 'IBAN' };

/* The details read in a file as one labelled line, the way the chat reads a pasted answer:
   «Nombre Lucía Gómez Pardo, DNI 48392716A, Domicilio Calle Mayor 3, 28013 Madrid». */
export function detailsLine(values) {
  return Object.keys(LABELS).filter(key => String(values?.[key] ?? '').trim()).map(key => `${LABELS[key]} ${String(values[key]).trim()}`).join(', ');
}

/* The images of a scanned PDF that fit in one request, in their order (at least the first). */
export function fitImages(images, max = MAX_BODY_BYTES) {
  const kept = [];
  let total = 0;
  for (const image of images) {
    const size = Math.ceil((image.data?.length ?? 0));
    if (kept.length && total + size > max) break;
    kept.push(image);
    total += size;
  }
  return kept;
}

const CLIENT_ERRORS = { missing: ATTACH.noServer, too_big: ATTACH.max.image, limited: ATTACH.limited, paused: ATTACH.limited };

/* Reads an attached file. deps: { readText(file), readPdf(file) → { pageCount, text, images }, image(file, { side }) → { data, bytes },
   client: { read(images) } } (pre: what readPdf already gave for this file, when the chip read it). Resolves with
   { ok: true, kind, text, values? } (values only for what the API read in images) or { ok: false, error }. */
export async function readAttachment(file, { readText, readPdf, image, client, pre = null }) {
  const check = checkAttachment([file]);
  if (!check.ok) return check;
  const { kind } = check;
  let images;
  try {
    if (kind === 'text') {
      const text = cleanText(await readText(file));
      return text ? { ok: true, kind, text } : { ok: false, error: ATTACH.nothing.file };
    }
    if (kind === 'pdf') {
      const read = pre ?? await readPdf(file);
      if (!read.images?.length) {
        const text = cleanText(read.text);
        return text ? { ok: true, kind, text } : { ok: false, error: ATTACH.nothing.file };
      }
      images = fitImages(read.images);
    } else {
      let picture = await image(file);
      if (picture.bytes > MAX_ONE_IMAGE_BYTES) picture = await image(file, { side: 1100 });
      images = [picture];
    }
  } catch {
    return { ok: false, error: ATTACH.unreadable };
  }
  const result = await client.read(images);
  if (!result.ok) return { ok: false, error: CLIENT_ERRORS[result.reason] ?? ATTACH.failed };
  const text = cleanText(result.text);
  if (!Object.keys(result.values).length && !text) return { ok: false, error: ATTACH.nothing.image };
  return { ok: true, kind, text, values: result.values };
}
