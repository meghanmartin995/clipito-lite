/* Real PDFs: public API. Opens, adds, reopens and downloads; keeps each opened document in memory for the visit. */
import { loadPdf, drawPage } from './reader.js';
import { buildPdf } from './writer.js';
import { pagePng, zipPngs } from './images.js';
import { findSpots } from './spots.js';
import { notPdf } from './errors.js';
import { saveSource, findSource, keepStorage } from '../files/index.js';

export * from './errors.js';

/* srcId -> { pdf, bytes, password, sizes, name }. Memory only: the password is never stored anywhere else. */
const open = new Map();

const localId = () => `local-${globalThis.crypto?.randomUUID?.() ?? Date.now() + Math.random().toString(36).slice(2)}`;
const pagesOf = (src, count) => Array.from({ length: count }, (_, n) => ({ id: `${src}:${n}`, rot: 0, src, n }));
const stem = name => String(name || 'document').replace(/\.pdf$/i, '');

async function readFile(file) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') throw notPdf();
  return new Uint8Array(await file.arrayBuffer());
}

/* Opens a PDF and saves its original. saved is false when IndexedDB failed: the PDF still opens for this visit. */
export async function openPdf(file, { askPassword } = {}) {
  const bytes = await readFile(file);
  const loaded = await loadPdf(bytes, { askPassword });
  let srcId;
  let saved = true;
  try {
    srcId = await saveSource(file.name, bytes);
    keepStorage();
  } catch {
    srcId = localId();
    saved = false;
  }
  open.set(srcId, { pdf: loaded.pdf, bytes, password: loaded.password, sizes: loaded.sizes, name: file.name });
  return { srcId, name: stem(file.name), pages: pagesOf(srcId, loaded.pageCount), signed: loaded.signed, saved };
}

/* Opens another PDF to add its pages to the open document. */
export async function addPdf(file, { askPassword } = {}) {
  const { pages } = await openPdf(file, { askPassword });
  return pages;
}

/* record: a saved file { sources, pages }. Loads its originals (asking the password once each). */
export async function reopenPdf(record, { askPassword } = {}) {
  for (const id of record.sources) {
    if (open.has(id)) continue;
    const source = await findSource(id);
    if (!source) throw notPdf();
    const loaded = await loadPdf(source.bytes, { askPassword });
    open.set(id, { pdf: loaded.pdf, bytes: source.bytes, password: loaded.password, sizes: loaded.sizes, name: source.name });
  }
  return { pages: record.pages, signed: false };
}

export const hasSource = id => open.has(id);
export const sourceIds = pages => [...new Set(pages.filter(p => p.src).map(p => p.src))];

/* Page size in points after the page's own giro; odd quarter turns swap width and height. */
export function pageSize(page) {
  const s = open.get(page.src)?.sizes[page.n];
  if (!s) return { w: 612, h: 792 };
  const turned = ((s.rot + (page.rot || 0)) / 90) % 2 !== 0;
  return turned ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
}

/* Where a signature can go in these pages: { spots, lines }, in % of each page as it is seen. page is the index in pages. */
export function findSignSpots(pages) {
  return findSpots(pages.map(p => ({ entry: open.get(p.src), n: p.n, rot: p.rot || 0 })));
}

export function renderPage(page, width) {
  return drawPage(open.get(page.src).pdf, page.n, width, page.rot || 0);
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

/* items[k] is what is drawn on pages[k] (see overlay.js); without it, or without anything in it, the download is the document as it is. */
const hasItems = items => Boolean(items?.some(list => list?.length));

export async function downloadPdf(pages, name, { items } = {}) {
  save(pdfBlob(await buildPdf(pages, sourcesFor(pages), items)), `${stem(name)}.pdf`);
}

export async function downloadPage(pages, i, name, { items } = {}) {
  const one = [pages[i]];
  save(pdfBlob(await buildPdf(one, sourcesFor(one), [items?.[i]])), `${stem(name)} p${i + 1}.pdf`);
}

export async function downloadSelection(pages, idx, name, { items } = {}) {
  const chosen = idx.map(i => pages[i]);
  save(pdfBlob(await buildPdf(chosen, sourcesFor(chosen), idx.map(i => items?.[i]))), `${stem(name)} (extracto).pdf`);
}

/* The PNG of each page. With added items, the pages are drawn from the PDF built with them, so the image shows what the PDF shows. */
async function pngsOf(pages, items) {
  if (!hasItems(items)) {
    const plain = [];
    for (const p of pages) plain.push(await pagePng(open.get(p.src).pdf, p.n, p.rot || 0));
    return plain;
  }
  const { pdf } = await loadPdf(await buildPdf(pages, sourcesFor(pages), items));
  try {
    const out = [];
    for (let k = 0; k < pages.length; k++) out.push(await pagePng(pdf, k, 0));
    return out;
  } finally {
    await pdf.loadingTask?.destroy();
  }
}

export async function downloadPagePng(pages, i, name, { items } = {}) {
  const [png] = await pngsOf([pages[i]], [items?.[i]]);
  save(png, `${stem(name)} p${i + 1}.png`);
}

export async function downloadPngs(pages, name, { items } = {}) {
  const blobs = await pngsOf(pages, items);
  save(await zipPngs(blobs.map((blob, i) => ({ name: `${stem(name)} p${i + 1}.png`, blob }))), `${stem(name)} (imágenes).zip`);
}
