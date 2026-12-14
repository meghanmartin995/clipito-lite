/* PNG and zip output. Infrastructure: canvas and fflate. */
import { zipSync } from 'fflate';
import { drawPage, loadPdf } from './reader.js';

export async function pagePng(pdf, n, rot = 0) {
  const canvas = await drawPage(pdf, n, 612 * 2, rot);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG failed'))), 'image/png'));
}

/* PNG of the first page of a PDF built in memory (the output of buildPdf). */
export async function bytesPng(bytes) {
  const { pdf } = await loadPdf(bytes);
  try {
    return await pagePng(pdf, 0, 0);
  } finally {
    pdf.destroy();
  }
}

/* entries: [{ name, blob }] */
export async function zipPngs(entries) {
  const files = {};
  for (const e of entries) files[e.name] = new Uint8Array(await e.blob.arrayBuffer());
  return new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
}
