/* Reads and draws PDFs with pdf.js. Infrastructure. */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { damaged, notPdf, passwordCancelled } from './errors.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const base = new URL('../../node_modules/pdfjs-dist/', import.meta.url).href;
const NEEDED = pdfjs.PasswordResponses?.NEED_PASSWORD ?? 1;

/* askPassword(reason) resolves with the password or null; reason is "needed" or "incorrect". */
export async function loadPdf(bytes, { askPassword, password } = {}) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw notPdf();
  let used = password;
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    password,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
  });
  task.onPassword = (update, reason) => {
    if (!askPassword) return task.destroy();
    askPassword(reason === NEEDED ? 'needed' : 'incorrect').then(p => {
      if (p == null) { task.destroy(); cancelled = true; } else { used = p; update(p); }
    });
  };
  let cancelled = false;
  let pdf;
  try {
    pdf = await task.promise;
  } catch (e) {
    if (cancelled) throw passwordCancelled(e);
    throw damaged(e);
  }
  const sizes = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const [x0, y0, x1, y1] = page.view;
    sizes.push({ w: x1 - x0, h: y1 - y0, rot: page.rotate || 0 });
  }
  return { pdf, pageCount: pdf.numPages, sizes, signed: await hasSignature(pdf), password: used };
}

/* True when a signature field has a value. */
async function hasSignature(pdf) {
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const annots = await page.getAnnotations();
      if (annots.some(a => a.fieldType === 'Sig' && a.fieldValue)) return true;
    }
  } catch { /* an unreadable annotation is not a signature */ }
  return false;
}

/* Draws page n (0-based) at the given CSS width plus an extra rotation. Returns a canvas. */
export async function drawPage(pdf, n, width, rot = 0) {
  const page = await pdf.getPage(n + 1);
  const rotation = ((page.rotate || 0) + rot) % 360;
  const natural = page.getViewport({ scale: 1, rotation });
  const scale = (width / natural.width) * (globalThis.devicePixelRatio || 1);
  const viewport = page.getViewport({ scale, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}
