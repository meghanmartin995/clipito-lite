/* A file attached in the fill chat instead of typing the details: the text of a PDF's first pages, or those pages drawn
   when they have no text (a scan), and a photo made smaller. Infrastructure: pdf.js, createImageBitmap, canvas. Nothing is kept. */
import * as pdfjs from 'pdfjs-dist';
import { pdfjsAssets } from './reader.js';
import { decodePhoto } from '../ocr/index.js';

/* The long side of an image sent to read, in pixels: what Claude reads without making it smaller itself. */
export const ATTACH_SIDE = 1568;
const JPEG_QUALITY = 0.85;

const toBlob = (canvas, quality) =>
  new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('canvas export failed'))), 'image/jpeg', quality));

async function base64Of(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/* A drawable (bitmap, image or canvas) as a JPEG of at most `side` px on its long side, on white:
   { media_type: 'image/jpeg', data (base64), bytes, width, height }. */
async function jpegOf(source, width, height, side = ATTACH_SIDE, quality = JPEG_QUALITY) {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await toBlob(canvas, quality);
  return { media_type: 'image/jpeg', data: await base64Of(blob), bytes: blob.size, width: canvas.width, height: canvas.height };
}

/* A photo or screenshot made smaller to be read: the JPEG above. Throws when the browser cannot decode it. */
export async function attachedImage(file, { side = ATTACH_SIDE } = {}) {
  const bitmap = await decodePhoto(file);
  try {
    return await jpegOf(bitmap, bitmap.width, bitmap.height, side);
  } finally {
    bitmap.close?.();
  }
}

/* A small preview of a photo, as a data URL, for the chip and the thread. */
export async function attachedThumb(file, side = 480) {
  const image = await attachedImage(file, { side });
  return `data:image/jpeg;base64,${image.data}`;
}

/* The first pages of an attached PDF (maxPages): { pageCount, text, images }. text is their text, one line per text line;
   images, only when they have almost no text (a scan), each page drawn as the JPEG above. Throws when pdf.js cannot open it
   (damaged, or with a password). */
export async function readAttachedPdf(file, { maxPages = 3, minText = 40, side = ATTACH_SIDE } = {}) {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data, ...pdfjsAssets(), cMapPacked: true });
  task.onPassword = () => task.destroy();
  const pdf = await task.promise;
  try {
    const count = Math.min(pdf.numPages, maxPages);
    const pages = [];
    for (let n = 1; n <= count; n += 1) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const item of items) {
        if (typeof item.str !== 'string') continue;
        line += item.str;
        if (item.hasEOL) { lines.push(line); line = ''; } else if (item.str && !line.endsWith(' ')) line += ' ';
      }
      lines.push(line);
      pages.push({ page, text: lines.map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n') });
    }
    const text = pages.map(p => p.text).filter(Boolean).join('\n');
    if (text.replace(/\s/g, '').length >= minText) return { pageCount: pdf.numPages, text, images: [] };
    const images = [];
    for (const { page } of pages) {
      const natural = page.getViewport({ scale: 1 });
      const scale = side / Math.max(natural.width, natural.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      images.push(await jpegOf(canvas, canvas.width, canvas.height, side));
    }
    return { pageCount: pdf.numPages, text, images };
  } finally {
    task.destroy();
  }
}
