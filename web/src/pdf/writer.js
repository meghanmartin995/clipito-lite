/* Builds a new PDF from a page list with pdf-lib. Infrastructure. */
import { drawItems } from './overlay.js';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFHexString, PDFString, PDFNumber, PDFInvalidObject, degrees } from '@cantoo/pdf-lib';

/* pages: [{ src, n, rot }]; sources: { [srcId]: { bytes, password } }; items: optional, items[k] is what is drawn on pages[k] (see overlay.js). Returns Uint8Array. */
export async function buildPdf(pages, sources, items) {
  const baseId = pages[0].src;
  const docs = new Map();
  const load = async id => {
    if (!docs.has(id)) docs.set(id, await PDFDocument.load(sources[id].bytes, { password: sources[id].password, ignoreEncryption: false, updateMetadata: false }));
    return docs.get(id);
  };
  const out = await load(baseId);
  const basePages = out.getPages();

  dropFieldsOfRemovedPages(out, basePages, pages.filter(p => p.src === baseId).map(p => p.n));

  const used = new Set();
  const placed = [];
  const copiedAnnots = [];
  for (const p of pages) {
    let page;
    const key = `${p.src}:${p.n}`;
    if (p.src === baseId && !used.has(key)) page = basePages[p.n];
    else {
      const doc = await load(p.src);
      [page] = await out.copyPages(doc, [p.n]);
      copiedAnnots.push(page);
    }
    used.add(key);
    placed.push({ page, rot: p.rot || 0 });
  }

  // Flatten the page tree: one root node whose kids are the pages in the wanted order.
  const rootRef = out.catalog.get(PDFName.of('Pages'));
  const root = out.context.lookup(rootRef, PDFDict);
  const kids = out.context.obj([]);
  for (const { page, rot } of placed) {
    if (rot) page.setRotation(degrees((page.getRotation().angle + rot) % 360));
    page.node.set(PDFName.of('Parent'), rootRef);
    kids.push(page.ref);
  }
  for (let k = 0; k < placed.length; k++) await drawItems(out, placed[k].page, items?.[k]);
  root.set(PDFName.of('Kids'), kids);
  root.set(PDFName.of('Count'), PDFNumber.of(placed.length));
  registerCopiedFields(out, copiedAnnots);
  // Rewrite instead of appending an incremental update: that update would keep the original
  // encrypted bytes (and their trailer /Encrypt) in the file. The loaded objects are decrypted.
  dropEncryption(out);
  return out.save({ rewrite: true });
}

/* Removes what is left of the encryption of a decrypted source: the trailer entry, the Encrypt
   dictionary and the old cross-reference stream, whose dictionary still names /Encrypt. */
function dropEncryption(doc) {
  const { context } = doc;
  delete context.trailerInfo.Encrypt;
  for (const [ref, obj] of [...context.enumerateIndirectObjects()]) {
    if (obj instanceof PDFInvalidObject) {
      // pdf-lib keeps an unparsed cross-reference stream object as raw bytes.
      if (new TextDecoder('latin1').decode(obj.data.subarray(0, 2048)).includes('/Encrypt')) context.delete(ref);
      continue;
    }
    const dict = obj instanceof PDFDict ? obj : obj.dict;
    if (!(dict instanceof PDFDict)) continue;
    const isXref = dict.get(PDFName.of('Type')) === PDFName.of('XRef');
    const isEncryptDict = dict.has(PDFName.of('Filter')) && dict.has(PDFName.of('O')) && dict.has(PDFName.of('U')) && dict.has(PDFName.of('P'));
    if (isXref || isEncryptDict || dict.has(PDFName.of('Encrypt'))) context.delete(ref);
  }
}

function fieldName(field) {
  const parts = [];
  for (let f = field; f; f = f.lookupMaybe(PDFName.of('Parent'), PDFDict)) {
    const t = f.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString);
    if (t) parts.unshift(t.decodeText());
  }
  return parts.join('.');
}

function topField(widget) {
  let f = widget;
  for (let p = f.lookupMaybe(PDFName.of('Parent'), PDFDict); p; p = f.lookupMaybe(PDFName.of('Parent'), PDFDict)) f = p;
  return f;
}

/* Removes the fields whose widgets were all on pages that no longer appear. */
function dropFieldsOfRemovedPages(doc, basePages, keptIdx) {
  let form;
  try { form = doc.getForm(); } catch { return; }
  const kept = new Set();
  keptIdx.forEach(i => (basePages[i].node.Annots()?.asArray() ?? []).forEach(r => kept.add(doc.context.lookup(r))));
  for (const field of form.getFields()) {
    const widgets = field.acroField.getWidgets();
    if (!widgets.length) continue;
    if (widgets.some(w => kept.has(w.dict))) continue;
    // Detach the widgets from their pages, then drop the field from the form.
    form.removeField(field);
  }
}

/* Adds to the AcroForm the fields of the copied pages, renaming a field whose name already exists. */
function registerCopiedFields(doc, pagesCopied) {
  if (!pagesCopied.length) return;
  const catalog = doc.catalog;
  let acro = catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const names = new Set();
  const fieldsOf = a => a.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (acro) fieldsOf(acro)?.asArray().forEach(r => names.add(fieldName(doc.context.lookup(r, PDFDict))));
  const added = [];
  for (const page of pagesCopied) {
    for (const ref of page.node.Annots()?.asArray() ?? []) {
      const widget = doc.context.lookup(ref, PDFDict);
      if (widget.get(PDFName.of('Subtype')) !== PDFName.of('Widget')) continue;
      const top = topField(widget);
      const topRef = top === widget ? ref : widget.get(PDFName.of('Parent')) && findTopRef(doc, widget);
      if (!topRef || added.includes(topRef)) continue;
      let name = fieldName(top);
      if (names.has(name)) {
        let i = 2;
        while (names.has(`${name}_${i}`)) i++;
        const own = top.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString)?.decodeText() ?? '';
        top.set(PDFName.of('T'), PDFHexString.fromText(`${own}_${i}`));
        name = fieldName(top);
      }
      names.add(name);
      added.push(topRef);
    }
  }
  if (!added.length) return;
  if (!acro) {
    acro = doc.context.obj({ Fields: [] });
    catalog.set(PDFName.of('AcroForm'), doc.context.register(acro));
  }
  let fields = fieldsOf(acro);
  if (!fields) { fields = doc.context.obj([]); acro.set(PDFName.of('Fields'), fields); }
  added.forEach(r => fields.push(r));
}

function findTopRef(doc, widget) {
  let current = widget;
  let ref = null;
  for (let next = current.get(PDFName.of('Parent')); next; next = current.get(PDFName.of('Parent'))) {
    ref = next;
    current = doc.context.lookup(next, PDFDict);
  }
  return ref;
}
