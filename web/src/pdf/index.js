/* Real PDFs: public API. Opens, adds, reopens and downloads; keeps each opened document in memory for the visit. */
import { StandardFontEmbedder } from '@cantoo/pdf-lib';
import { loadPdf, drawPage, drawFlat, readText, readFields, hasImages, OPS } from './reader.js';
import { readBlanks } from './blanks.js';
import { buildPdf, flattenPages } from './writer.js';
import { compressPdf } from './compress.js';
import { lockPdf } from './lock.js';
import { exportFile, compressAt, drawCloseUp, plainName, MIN_GAIN } from './export.js';
import { pagePng, zipPngs, bytesPng } from './images.js';
import { findSpots } from './spots.js';
import { coverFromPixels } from './background.js';
import { notPdf, damaged, badImage, heicUnsupported, convertError, FILE_TOO_LARGE } from './errors.js';
import { XFA_DYNAMIC, REPAIRED } from './strings.js';
import { createConvertClient } from './convert-client.js';
import { getClientId } from '../client-id.js';
import { WAKING_AFTER_MS, isApiAwake, markApiAwake } from '../api-wake.js';
import { isPhoto, convertPhoto, findImageText, HEIC_UNSUPPORTED } from '../ocr/index.js';
import { saveSource, findSource, keepStorage, onSourcesRemoved, markSourceAi } from '../files/index.js';

export * from './errors.js';
export { attachedImage, attachedThumb, readAttachedPdf } from './attached.js';

const DEFAULT_API_URL = 'http://localhost:8000';
export const MAX_CONVERT_BYTES = 20 * 1024 * 1024;
const DOCUMENT = /\.(docx?|odt|rtf|txt|pages|xlsx?|ods|csv|pptx?|odp|key|numbers)$/i;

/* A document the API can convert to PDF: not a PDF and not a photo. */
export const isDocument = file => DOCUMENT.test(file?.name || '');

/* Converts a document to a PDF File named after it. Over 20 MB it fails without touching the network.
   onSlow runs once if the converter takes more than 8 seconds, or 4 while the API has not answered on this page (it may be waking up).
   signal (an AbortSignal) stops the call: it then throws as if the converter did not answer. */
export async function convertDocument(file, { onSlow, signal } = {}) {
  if (file.size > MAX_CONVERT_BYTES) throw convertError(FILE_TOO_LARGE);
  const client = createConvertClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: async (...args) => { const response = await globalThis.fetch(...args); markApiAwake(); return response; }, // a PDF or an HTTP error: it is awake
    clientId: getClientId,
  });
  const bytes = await client.convert(file, { onSlow, signal, slowMs: isApiAwake() ? undefined : WAKING_AFTER_MS });
  return new File([bytes], `${file.name.replace(/\.[^.]+$/, '')}.pdf`, { type: 'application/pdf' });
}

/* srcId -> { pdf, bytes, password, sizes, name, signed }. Memory only: the password is never stored anywhere else.
   signed: the original carries a digital signature, which any change breaks. */
const open = new Map();

const MAX_OCR_PIXELS = 3000;
const localId = () => `local-${globalThis.crypto?.randomUUID?.() ?? Date.now() + Math.random().toString(36).slice(2)}`;
const pagesOf = (src, count) => Array.from({ length: count }, (_, n) => ({ id: `${src}:${n}`, rot: 0, src, n }));
const stem = name => String(name || 'document').replace(/\.pdf$/i, '');

/* { bytes, name } of a PDF, or of the one-page PDF made from a photo. */
async function readFile(file) {
  if (isPhoto(file)) {
    try {
      return await convertPhoto(file);
    } catch (e) {
      throw e?.code === HEIC_UNSUPPORTED ? heicUnsupported(e) : badImage(e);
    }
  }
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw notPdf();
  return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name };
}

/* The line the app shows after opening, or null: a dynamic XFA form cannot be filled here; a damaged file was repaired. */
const openNotice = ({ xfa, repaired }) => (xfa === 'dynamic' ? XFA_DYNAMIC : repaired ? REPAIRED : null);

/* Opens a PDF or a photo and saves its original. saved is false when IndexedDB failed: it still opens for this visit.
   scanned: the first page has no text layer and has an image, so its text needs OCR.
   xfa: 'dynamic', 'static' or null. repaired: the file was damaged and the repaired copy is the original kept.
   notice: the line to show about the file, or null. */
export async function openPdf(file, { askPassword } = {}) {
  const { bytes: original, name } = await readFile(file);
  const loaded = await loadPdf(original, { askPassword });
  const { bytes } = loaded;
  let srcId;
  let saved = true;
  try {
    srcId = await saveSource(name, bytes);
    keepStorage();
  } catch {
    srcId = localId();
    saved = false;
  }
  open.set(srcId, { pdf: loaded.pdf, bytes, password: loaded.password, sizes: loaded.sizes, name, signed: loaded.signed });
  const pages = pagesOf(srcId, loaded.pageCount);
  const { xfa, repaired } = loaded;
  return { srcId, name: stem(name), pages, signed: loaded.signed, saved, scanned: await needsOcr(pages[0]), xfa, repaired, notice: openNotice(loaded) };
}

/* Opens another PDF to add its pages to the open document. */
export async function addPdf(file, { askPassword } = {}) {
  const { pages } = await openPdf(file, { askPassword });
  return pages;
}

/* record: a saved file { sources, pages }. Loads its originals (asking the password once each).
   signed: one of its originals carries a digital signature. */
export async function reopenPdf(record, { askPassword } = {}) {
  for (const id of record.sources) {
    if (open.has(id)) continue;
    const source = await findSource(id);
    if (!source) throw notPdf();
    const loaded = await loadPdf(source.bytes, { askPassword });
    open.set(id, { pdf: loaded.pdf, bytes: loaded.bytes, password: loaded.password, sizes: loaded.sizes, name: source.name, signed: loaded.signed });
    if (source.ai) aiChanged.set(id, source.ai);
  }
  return { pages: record.pages, signed: record.sources.some(id => open.get(id)?.signed === true) };
}

export const hasSource = id => open.has(id);

/* True when an original of these pages, open in memory, carries a digital signature. */
export const isSignedSource = pages => sourceIds(pages).some(id => open.get(id)?.signed === true);

const closedListeners = new Set();

/* listener(srcId) runs after a source is closed. view.js uses it to free the canvases of that source. */
export function onPdfClosed(listener) {
  closedListeners.add(listener);
  return () => closedListeners.delete(listener);
}

/* Forgets an opened source: destroys its pdf.js document and drops its bytes, password, readings and canvases. */
export function closePdf(srcId) {
  const entry = open.get(srcId);
  if (!entry) return;
  open.delete(srcId);
  aiChanged.delete(srcId);
  for (const map of [readings, blankReadings]) for (const key of [...map.keys()]) if (key.startsWith(`${srcId}:`)) map.delete(key);
  entry.pdf.loadingTask?.destroy().catch(() => {});
  for (const listener of closedListeners) listener(srcId);
}

/* The originals of the open document: the ones with a page on screen. */
const shownSources = () => new Set([...(globalThis.document?.querySelectorAll('.pdfpage') ?? [])]
  .filter(el => el.isConnected && el.dataset.src).map(el => el.dataset.src));

/* A source with a page of the open document on screen stays open, so that document keeps working after its saved file goes. */
const onScreen = id => shownSources().has(id);

/* srcId -> { model, at }: originals of a document the AI box changed. Saved with the original too, so the mark outlives the visit. */
const aiChanged = new Map();

/* The AI box changed the open document (AI Act art. 50.2): every PDF written from its originals carries the AI mark. */
export function noteAiChange({ model = null } = {}) {
  const mark = { model, at: new Date().toISOString() };
  for (const id of shownSources()) {
    if (!open.has(id)) continue;
    aiChanged.set(id, mark);
    markSourceAi(id, mark).catch(() => { /* the mark still holds for this visit */ });
  }
}

/* The latest AI mark among the originals of these pages, or null. */
const aiMarkFor = pages => sourceIds(pages).map(id => aiChanged.get(id)).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;

// Originals deleted from the saved files (removing a file, or Olvidar with null) are closed here too.
onSourcesRemoved(ids => {
  for (const id of ids ?? [...open.keys()]) if (!onScreen(id)) closePdf(id);
});

export const sourceIds = pages => [...new Set(pages.filter(p => p.src).map(p => p.src))];

/* Page size in points after the page's own giro; odd quarter turns swap width and height. */
export function pageSize(page) {
  const s = open.get(page.src)?.sizes[page.n];
  if (!s) return { w: 612, h: 792 };
  const turned = ((s.rot + (page.rot || 0)) / 90) % 2 !== 0;
  return turned ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/* Where a signature can go in these pages: { spots, lines }, in % of each page as it is seen. page is the index in pages.
   A page with no text is read as Rellenar por mí reads it (findPageReading), so a photo or a scan has its sites and lines too;
   when that reading has no signature label, the words alone in its blanks are read too (findSparseReading). */
export function findSignSpots(pages) {
  const reading = k => findPageReading(pages[k]).then(r => (r.ocr ? r.items : undefined), () => undefined);
  const sparse = k => findSparseReading(pages[k]);
  return findSpots(pages.map(p => ({ entry: open.get(p.src), n: p.n, rot: p.rot || 0 })), { reading, sparse });
}

export function renderPage(page, width) {
  return drawPage(open.get(page.src).pdf, page.n, width, page.rot || 0);
}

/* Pixels per point at which a page is drawn to read the background behind edited text. */
const COVER_SCALE = 2;

/* What covers each box (PDF points from the corner of the visible box, as text items) on the page as drawn without turns:
   [{ color: [r, g, b], patch?: PNG data URL }], see background.coverFromPixels. A page that cannot be drawn gives [] . */
export async function findCovers(page, boxes) {
  const entry = open.get(page.src);
  if (!entry || !boxes.length) return [];
  try {
    const { w, h, rot } = pageGeometry({ ...page, rot: 0 });
    // the page's own turn is undone, so the canvas has the axes of the points (y down)
    const canvas = await drawPage(entry.pdf, page.n, w * COVER_SCALE, (360 - rot) % 360, { dpr: 1 });
    const k = canvas.width / w;
    const img = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    return boxes.map(b => {
      const cover = coverFromPixels(img, { x0: b.x * k, x1: (b.x + b.w) * k, y0: (h - b.y - b.h) * k, y1: (h - b.y) * k });
      if (!cover.patch) return cover;
      const c = document.createElement('canvas');
      c.width = cover.patch.width;
      c.height = cover.patch.height;
      c.getContext('2d').putImageData(new ImageData(cover.patch.data, c.width, c.height), 0, 0);
      return { color: cover.color, patch: c.toDataURL('image/png') };
    });
  } catch {
    return [];
  }
}

const sourcesFor = pages => Object.fromEntries(sourceIds(pages).map(id => [id, { bytes: open.get(id).bytes, password: open.get(id).password }]));

function save(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const pdfBlob = bytes => new Blob([bytes], { type: 'application/pdf' });

/* marks (optional): { fields, pages, items }, see writer.buildPdf; items[k] goes with pages[k]. Every download returns { skipped }: the characters that could not be written. */
async function build(pages, marks) {
  const report = {};
  const ai = aiMarkFor(pages);
  const bytes = await buildPdf(pages, sourcesFor(pages), marks, report, ai ? { ai } : {});
  return { bytes: await redacted(bytes, marks), skipped: report.skipped ?? 0 };
}

/* Pixels per inch of a page with a Tachar box, downloaded as a picture so the text under the box is gone. */
export const REDACT_DPI = 200;
const JPEG_QUALITY = 0.92;

/* The built PDF with every page that has a redaction (an item with redact, see sign/marks.js) turned into its picture. */
async function redacted(bytes, marks) {
  const pages = (marks?.items ?? []).map((list, k) => (list?.some(d => d?.redact) ? k : -1)).filter(k => k >= 0);
  if (!pages.length) return bytes;
  const { pdf } = await loadPdf(bytes.slice());
  const pictures = {};
  try {
    for (const k of pages) {
      const canvas = await drawFlat(pdf, k, REDACT_DPI);
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', JPEG_QUALITY));
      if (!blob) throw new Error('the redacted page could not be drawn');
      pictures[k] = { jpg: new Uint8Array(await blob.arrayBuffer()) };
      canvas.width = canvas.height = 0;
    }
  } finally {
    pdf.loadingTask?.destroy().catch(() => {});
  }
  return flattenPages(bytes, pictures);
}

/* The PDF of these pages and marks as bytes, without saving it: { bytes, skipped }. */
export const buildPdfBytes = (pages, marks) => build(pages, marks);

/* Saves bytes that are already a PDF, as they are: a signed PDF must not be written again. */
export function downloadPdfBytes(bytes, name) {
  save(pdfBlob(bytes), `${stem(name)}.pdf`);
}

/* A download of bytes that are already a PDF, as they are: { blob, filename, skipped }. */
export const preparePdfBytes = (bytes, name) => ({ blob: pdfBlob(bytes), filename: `${stem(name)}.pdf`, skipped: 0 });

/* The prepare* functions build a download without saving it: { blob, filename, skipped }. */
export async function preparePdf(pages, name, marks) {
  const { bytes, skipped } = await build(pages, marks);
  return { blob: pdfBlob(bytes), filename: `${stem(name)}.pdf`, skipped };
}

/* The marks for a subset of pages: items follow their page; fields and pages are keyed by id already. */
const marksFor = (marks, idx) => (marks?.items ? { ...marks, items: idx.map(i => marks.items[i]) } : marks);

export async function preparePage(pages, i, name, marks) {
  const { bytes, skipped } = await build([pages[i]], marksFor(marks, [i]));
  return { blob: pdfBlob(bytes), filename: `${stem(name)} p${i + 1}.pdf`, skipped };
}

export async function prepareSelection(pages, idx, name, marks) {
  const { bytes, skipped } = await build(idx.map(i => pages[i]), marksFor(marks, idx));
  return { blob: pdfBlob(bytes), filename: `${stem(name)} (extracto).pdf`, skipped };
}

const hasMarks = (p, marks) => !!(marks?.pages?.[p.id]?.length || Object.keys(marks?.fields?.[p.src] ?? {}).length || marks?.items?.[0]?.length);

/* With marks the PNG is drawn from the built PDF, so it matches the PDF download. */
async function pngOf(p, marks) {
  if (!hasMarks(p, marks)) return { blob: await pagePng(open.get(p.src).pdf, p.n, p.rot || 0), skipped: 0 };
  const { bytes, skipped } = await build([p], marks);
  return { blob: await bytesPng(bytes), skipped };
}

export async function preparePagePng(pages, i, name, marks) {
  const { blob, skipped } = await pngOf(pages[i], marksFor(marks, [i]));
  return { blob, filename: `${stem(name)} p${i + 1}.png`, skipped };
}

export async function preparePngs(pages, name, marks) {
  const entries = [];
  let skipped = 0;
  for (let i = 0; i < pages.length; i++) {
    const png = await pngOf(pages[i], marksFor(marks, [i]));
    skipped += png.skipped;
    entries.push({ name: `${stem(name)} p${i + 1}.png`, blob: png.blob });
  }
  return { blob: await zipPngs(entries), filename: `${stem(name)} (imágenes).zip`, skipped };
}

/* The PDF made small enough to send (at most maxBytes): compressed at Recomendada, then at Máxima if that is not enough.
   Returns the smallest of the copies tried, which may still be over maxBytes. */
export async function shrinkToFit(bytes, maxBytes, { compress = compressAt } = {}) {
  let best = bytes;
  for (const level of ['medium', 'high']) {
    if (best.length <= maxBytes) break;
    const { bytes: out } = await compress(bytes, level);
    if (out.length < best.length) best = out;
  }
  return best;
}

/* Below this gain the smaller PDF is not worth it and the normal one is downloaded. */
export { MIN_GAIN, plainName };
const withSuffix = (filename, suffix) => filename.replace(/(\.pdf)?$/i, ` (${suffix}).pdf`);

/* A prepared PDF download made smaller: its images redrawn as JPEG and what nothing uses dropped.
   Adds { before, after, smaller }; when it gains less than MIN_GAIN, the download is the normal one and smaller is false. */
export async function prepareSmaller({ blob, filename, skipped }) {
  const original = new Uint8Array(await blob.arrayBuffer());
  const { bytes } = await compressPdf(original);
  if (bytes.length > original.length * (1 - MIN_GAIN)) return { blob, filename, skipped, before: original.length, after: original.length, smaller: false };
  return { blob: pdfBlob(bytes), filename: withSuffix(filename, 'reducido'), skipped, before: original.length, after: bytes.length, smaller: true };
}

/* A prepared PDF download locked: fields, comments and added items drawn into the pages, and read-only permissions. */
export async function prepareLocked({ blob, filename, skipped }) {
  const bytes = await lockPdf(new Uint8Array(await blob.arrayBuffer()));
  return { blob: pdfBlob(bytes), filename: withSuffix(filename, 'bloqueado'), skipped };
}

/* The file of one choice of the Descargar window, from the PDF of the chosen pages (see export.exportFile):
   base { bytes, name, skipped, numbers }; { blob, filename, skipped, before, after, smaller, over, empty }. */
export const prepareExport = (base, options) => exportFile(base, options, { lang: options.lang });

/* The size of a PDF compressed at a level ('' for none): { size, smaller }. Once per bytes and level. */
export async function compressedSize(bytes, level) {
  if (!level) return { size: bytes.length, smaller: false };
  const r = await compressAt(bytes, level);
  return { size: r.bytes.length, smaller: r.smaller };
}

/* Draws the close-up of the first page before and after compressing at a level on two canvases. */
export async function drawCompression(bytes, level, before, after) {
  const r = await compressAt(bytes, level);
  await drawCloseUp(bytes, before);
  await drawCloseUp(r.bytes, after);
  return { smaller: r.smaller };
}

/* Saves a prepared download with the download link. */
export const saveDownload = save;

const prepareAndSave = async prepared => {
  const { blob, filename, skipped } = await prepared;
  save(blob, filename);
  return { skipped };
};

export const downloadPdf = (pages, name, marks) => prepareAndSave(preparePdf(pages, name, marks));
export const downloadPage = (pages, i, name, marks) => prepareAndSave(preparePage(pages, i, name, marks));
export const downloadSelection = (pages, idx, name, marks) => prepareAndSave(prepareSelection(pages, idx, name, marks));
export const downloadPagePng = (pages, i, name, marks) => prepareAndSave(preparePagePng(pages, i, name, marks));
export const downloadPngs = (pages, name, marks) => prepareAndSave(preparePngs(pages, name, marks));

/* Unrotated page size in points and the total turn (the page's own plus the person's), for placing things over the sheet.
   Text and fields are read from the corner of the visible box, so the size is all they need. */
export function pageGeometry(page) {
  const s = open.get(page.src)?.sizes[page.n];
  return { w: s?.w ?? 612, h: s?.h ?? 792, rot: (((s?.rot ?? 0) + (page.rot || 0)) % 360 + 360) % 360 };
}

const readings = new Map();
const OCR_PPI = 300;

/* True when the page has no text and paints an image, so its text can only come from OCR. */
async function needsOcr(page) {
  const entry = open.get(page.src);
  try {
    const items = await readText(entry.pdf, page.n);
    return !items.some(t => t.str.trim()) && await hasImages(entry.pdf, page.n);
  } catch {
    return false;
  }
}

/* Draws the page with its own rotation and no more pixels than the OCR reads. */
function drawForOcr(entry, page) {
  const { w, h, rot } = pageGeometry({ ...page, rot: 0 });
  const turned = (rot / 90) % 2 !== 0;
  const [tw, th] = turned ? [h, w] : [w, h];
  const k = Math.min(OCR_PPI / 72, MAX_OCR_PIXELS / Math.max(tw, th));
  return drawPage(entry.pdf, page.n, tw * k, 0, { dpr: 1 });
}

async function readPage(entry, page) {
  let items;
  try {
    items = await readText(entry.pdf, page.n);
  } catch (e) {
    throw damaged(e);
  }
  if (items.some(t => t.str.trim()) || !(await hasImages(entry.pdf, page.n).catch(() => false))) {
    return { items, ocr: false, blurry: false, failed: false };
  }
  try {
    const canvas = await drawForOcr(entry, page);
    const { w, h, rot } = pageGeometry({ ...page, rot: 0 });
    const r = await findImageText(canvas, { w, h, rot });
    return { items: r.items, ocr: true, blurry: r.blurry, failed: false };
  } catch (error) {
    return { items: [], ocr: true, blurry: false, failed: true, error };
  }
}

/* Reading of a page: { items, ocr, blurry, failed, error }. Once per visit; a failed OCR is not kept, so it is tried again. */
export function findPageReading(page) {
  const key = `${page.src}:${page.n}`;
  if (!readings.has(key)) {
    const entry = open.get(page.src);
    const reading = readPage(entry, page).then(r => { if (r.failed) readings.delete(key); return r; }, e => { readings.delete(key); throw e; });
    readings.set(key, reading);
  }
  return readings.get(key);
}

const sparseReadings = new Map();

/* Words OCR finds alone in the blanks of a photo or scan page (sparse segmentation), which the reading can leave out, such as a «Firma:»
   at the foot of a form: text items as findPageText gives them, [] when they cannot be read. Once per visit; a failure is tried again. */
function findSparseReading(page) {
  const key = `${page.src}:${page.n}`;
  if (!sparseReadings.has(key)) {
    const entry = open.get(page.src);
    const reading = (async () => {
      const canvas = await drawForOcr(entry, page);
      const { w, h, rot } = pageGeometry({ ...page, rot: 0 });
      return (await findImageText(canvas, { w, h, rot, sparse: true })).items;
    })().catch(() => { sparseReadings.delete(key); return []; });
    sparseReadings.set(key, reading);
  }
  return sparseReadings.get(key);
}

const helvetica = StandardFontEmbedder.for('Helvetica');

/* Width in points of a text in Helvetica, the font writer.js writes with. A character it has no width for counts as half the size. */
export function textWidth(text, size) {
  try { return helvetica.widthOfTextAtSize(String(text), size); } catch { return String(text).length * size * 0.5; }
}

/* Text items of a page: [{ str, x, y, w, h, size }] in PDF points, unrotated page space, origin bottom left, y on the baseline. */
export function findPageText(page) {
  return findPageReading(page).then(r => r.items);
}

const blankReadings = new Map();

/* Blanks of a page drawn as a table or a box, or left under a bold title: [{ kind: 'cell' | 'box' | 'block', label, heading, x, y, w, h,
   size, multiline }] in PDF points, unrotated page space, origin bottom left, like findPageText; x, y, w, h is the room to write in,
   inside the borders. [] on a page read with OCR and on a page that cannot be read. Once per visit. */
export const findPageBlanks = page => readPageBlanks(page).then(r => r.blanks);

/* The cells the drawn lines of a page close: [{ x, y, w, h }] in the same points as findPageBlanks. A blank «label ____» never crosses their borders. */
export const findPageCells = page => readPageBlanks(page).then(r => r.cells);

function readPageBlanks(page) {
  const key = `${page.src}:${page.n}`;
  if (!blankReadings.has(key)) {
    const entry = open.get(page.src);
    const reading = (async () => {
      if (!entry || (await findPageReading(page)).ocr) return { blanks: [], cells: [] };
      return readBlanks(entry.pdf, page.n, OPS);
    })().catch(() => ({ blanks: [], cells: [] }));
    blankReadings.set(key, reading);
  }
  return blankReadings.get(key);
}

/* Form fields with a widget: [{ name, n, x, y, w, h, kind, value, readOnly }]; kind is text, check, choice, sign or other. */
export async function findFormFields(srcId) {
  const entry = open.get(srcId);
  if (!entry) return [];
  try {
    return await readFields(entry.pdf);
  } catch (e) {
    throw damaged(e);
  }
}
