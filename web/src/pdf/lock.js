/* Locks a PDF in the browser: form fields, annotations and what was added are drawn into the page content, the form goes away,
   and the file is encrypted with a random owner password that allows reading, printing and copying, not changing it. Infrastructure. */
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFRef, PDFStream, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from '@cantoo/pdf-lib';

/* What the locked file allows without the owner password. */
export const LOCKED_PERMISSIONS = {
  printing: 'highResolution',
  copying: true,
  contentAccessibility: true,
  modifying: false,
  annotating: false,
  fillingForms: false,
  documentAssembly: false,
};

const HIDDEN = 1 << 1;
const NO_VIEW = 1 << 5;

export function randomPassword() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

const nums = arr => (arr instanceof PDFArray ? arr.asArray().map(n => n.asNumber?.() ?? 0) : null);

/* The normal appearance of an annotation as [ref, stream], following its /AS state; null without one. */
function appearanceOf(context, annot) {
  let n = annot.lookup(PDFName.of('AP'))?.get?.(PDFName.of('N'));
  let target = n instanceof PDFRef ? context.lookup(n) : n;
  if (target instanceof PDFDict && !(target instanceof PDFStream)) {
    const state = annot.lookup(PDFName.of('AS'));
    n = state instanceof PDFName ? target.get(state) : undefined;
    target = n instanceof PDFRef ? context.lookup(n) : n;
  }
  if (!(target instanceof PDFStream)) return null;
  const ref = n instanceof PDFRef ? n : context.register(target);
  return [ref, target];
}

/* The matrix that puts the appearance box (its /BBox through its /Matrix) on the annotation's /Rect (PDF 32000-1, 12.5.5). */
function placement(stream, rect) {
  const bbox = nums(stream.dict.lookup(PDFName.of('BBox')));
  if (!bbox || bbox.length < 4) return null;
  const [a, b, c, d, e, f] = nums(stream.dict.lookup(PDFName.of('Matrix'))) ?? [1, 0, 0, 1, 0, 0];
  const corners = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
  const xs = corners.map(p => p[0]);
  const ys = corners.map(p => p[1]);
  const [bx0, bx1, by0, by1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [rx0, ry0, rx1, ry1] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
  if (bx1 - bx0 <= 0 || by1 - by0 <= 0) return null;
  const sx = (rx1 - rx0) / (bx1 - bx0);
  const sy = (ry1 - ry0) / (by1 - by0);
  return [sx, 0, 0, sy, rx0 - bx0 * sx, ry0 - by0 * sy];
}

/* Draws every visible annotation with an appearance into its page and removes it; links stay, so the file still navigates.
   Returns how many were drawn. */
export function flattenAnnotations(doc) {
  const { context } = doc;
  let drawn = 0;
  doc.getPages().forEach((page, p) => {
    const annots = page.node.lookup(PDFName.of('Annots'));
    if (!(annots instanceof PDFArray)) return;
    const keep = [];
    annots.asArray().forEach((entry, k) => {
      const annot = context.lookup(entry);
      if (!(annot instanceof PDFDict)) return;
      const subtype = annot.lookup(PDFName.of('Subtype'))?.decodeText?.();
      if (subtype === 'Link') return keep.push(entry);
      const flags = annot.lookup(PDFName.of('F'))?.asNumber?.() ?? 0;
      if (subtype === 'Popup' || flags & (HIDDEN | NO_VIEW)) return;
      const appearance = appearanceOf(context, annot);
      const rect = nums(annot.lookup(PDFName.of('Rect')));
      if (!appearance || !rect) return;
      const [ref, stream] = appearance;
      const matrix = placement(stream, rect);
      if (!matrix) return;
      stream.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
      stream.dict.set(PDFName.of('Subtype'), PDFName.of('Form'));
      const xobject = page.node.newXObject(`Flat${p}_${k}`, ref);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(xobject), popGraphicsState());
      drawn++;
    });
    if (keep.length) page.node.set(PDFName.of('Annots'), context.obj(keep));
    else page.node.delete(PDFName.of('Annots'));
  });
  return drawn;
}

/* bytes: an unencrypted PDF. Returns the bytes of the locked copy; options.password sets the owner password (tests),
   options.userPassword the password that opens it (none by default). */
export async function lockPdf(bytes, { password = randomPassword(), userPassword = '' } = {}) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  // pdf-lib writes the fields' appearances first and draws them; a form it cannot read is drawn below with the other annotations
  try { doc.getForm().flatten({ updateFieldAppearances: true }); } catch { /* drawn as annotations */ }
  flattenAnnotations(doc);
  doc.catalog.delete(PDFName.of('AcroForm'));
  doc.encrypt({ ownerPassword: password, userPassword, permissions: LOCKED_PERMISSIONS });
  return doc.save({ updateFieldAppearances: false });
}
