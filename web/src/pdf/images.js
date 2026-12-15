/* PNG and zip output. Infrastructure: canvas and fflate. */
import { zipSync } from 'fflate';
import { drawPage, loadPdf } from './reader.js';

export const PNG_WIDTH = 612 * 2;

/* PNG of page n, 1224 px wide on every screen: the screen's pixel ratio would take it over Safari's canvas limit on an iPhone. */
export async function pagePng(pdf, n, rot = 0) {
  const canvas = await drawPage(pdf, n, PNG_WIDTH, rot, { dpr: 1 });
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG failed'))), 'image/png'));
}

/* PNG of the first page of a PDF built in memory (the output of buildPdf). */
export async function bytesPng(bytes) {
  const { pdf } = await loadPdf(bytes);
  try {
    return await pagePng(pdf, 0, 0);
  } finally {
    // pdf.js 6 destroys a document through its loading task; the document itself has no destroy().
    pdf.loadingTask.destroy().catch(() => {});
  }
}

/* entries: [{ name, blob }] */
export async function zipPngs(entries) {
  const files = {};
  for (const e of entries) files[e.name] = new Uint8Array(await e.blob.arrayBuffer());
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}
