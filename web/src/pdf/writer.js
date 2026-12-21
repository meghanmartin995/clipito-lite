/* Builds a new PDF from a page list with pdf-lib. Infrastructure. */
import { drawItems } from './overlay.js';
import { PDFDocument, PDFName, PDFArray, PDFDict, PDFHexString, PDFString, PDFNumber, PDFInvalidObject, PDFRawStream, PDFRef, PDFStream, PDFCheckBox, PDFTextField, StandardFonts, decodePDFRawStream, rgb, degrees } from '@cantoo/pdf-lib';

/* Characters of text that the standard Helvetica (WinAnsi) can write; the rest is counted in skipped. */
function writable(font, text) {
  let clean = '';
  let skipped = 0;
  const known = new Set(font.getCharacterSet());
  for (const ch of String(text).replace(/[\r\n\t]/g, ' ')) {
    if (known.has(ch.codePointAt(0))) clean += ch; else skipped++;
  }
  return { clean, skipped };
}

/* The smallest size a long value shrinks to in a one-line field, as a viewer's automatic size does (fill/ MIN_FIELD_SIZE). */
const MIN_FIELD_SIZE = 4;
const TF = /(\/[^\s/]+\s+)(\d*\.?\d+)(\s+Tf)/;

/* A one-line field with a fixed font size in its /DA whose text is wider than the widget gets, in the widget's /DA, the size
   at which the text fits (to 0.1 down, not under MIN_FIELD_SIZE), so the written field shows it whole. An automatic size (0),
   a field of several lines and one of cells keep theirs. Bounds as pdf-lib's appearance: the border and 1 pt of padding. */
function fitFieldText(field, font, text) {
  if (!text || field.isMultiline() || field.isCombed()) return;
  for (const widget of field.acroField.getWidgets()) {
    const da = widget.getDefaultAppearance() ?? field.acroField.getDefaultAppearance() ?? '';
    const size = Number(TF.exec(da)?.[2]);
    if (!(size > 0)) continue;
    const { width, height } = widget.getRectangle();
    const turned = (widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0;
    const room = (turned ? height : width) - ((widget.getBorderStyle()?.getWidth() ?? 0) + 1) * 2;
    const wide = font.widthOfTextAtSize(text, size);
    if (!(room > 0) || wide <= room) continue;
    const fits = Math.max(MIN_FIELD_SIZE, Math.floor((size * room / wide) * 10) / 10);
    widget.setDefaultAppearance(da.replace(TF, `$1${fits}$3`));
  }
}

/* A text field takes the text, shrunk to fit when it is too wide (fitFieldText); a check box is ticked by any value.
   Other fields keep theirs. */
function applyFields(doc, values, font, tally) {
  let form;
  try { form = doc.getForm(); } catch { return; }
  for (const [name, value] of Object.entries(values)) {
    try {
      const field = form.getField(name);
      if (field instanceof PDFCheckBox) {
        if (String(value).trim()) field.check();
        continue;
      }
      if (!(field instanceof PDFTextField)) continue;
      const { clean, skipped } = writable(font, value);
      tally.skipped += skipped;
      field.setText(clean);
      fitFieldText(field, font, clean);
    } catch { /* a missing field keeps its value */ }
  }
  form.updateFieldAppearances(font);
}

/* A cover takes the background it was given: a patch of the page (a PNG data URL) or a flat colour ([r, g, b], 0-255);
   white when it has neither (edits made before covers read the page). */
async function drawCover(page, m, x, y) {
  if (m.patch) {
    try {
      const image = await page.doc.embedPng(m.patch);
      page.drawImage(image, { x, y, width: m.w, height: m.h });
      return;
    } catch { /* a patch that cannot be read is covered with its colour */ }
  }
  const [r, g, b] = Array.isArray(m.color) ? m.color.map(v => Math.min(255, Math.max(0, Number(v) || 0)) / 255) : [1, 1, 1];
  page.drawRectangle({ x, y, width: m.w, height: m.h, color: rgb(r, g, b) });
}

/* The standard font a text mark is written in: the kind of font of the text it replaces (font: serif, sans-serif or monospace,
   see reader.js), Helvetica otherwise. */
const MARK_FONTS = { serif: StandardFonts.TimesRoman, monospace: StandardFonts.Courier };

/* Marks come in points from the corner of the page's visible box (see reader.js), so that corner is added back.
   fontFor(kind) -> the embedded font for that kind. */
async function drawMarks(page, list, fontFor, tally) {
  const { x: ox, y: oy } = page.getCropBox();
  for (const m of list) {
    if (m.kind === 'cover') await drawCover(page, m, m.x + ox, m.y + oy);
    else if (m.kind === 'text') {
      const font = await fontFor(m.font);
      const { clean, skipped } = writable(font, m.text);
      tally.skipped += skipped;
      if (clean) page.drawText(clean, { x: m.x + ox, y: m.y + oy, size: m.size, font, color: rgb(0, 0, 0) });
    }
  }
}

/* The written file shows what Clipito showed: the AcroForm fields and the pages, without the XFA form other readers would draw instead. */
function dropXfa(doc) {
  doc.catalog.delete(PDFName.of('NeedsRendering'));
  doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.delete(PDFName.of('XFA'));
}

/* pages: [{ id, src, n, rot }]; sources: { [srcId]: { bytes, password } }.
   marks (optional): { fields: { [srcId]: { [name]: value } }, pages: { [pageId]: [{ kind: 'text', x, y, size, text } | { kind: 'cover', x, y, w, h, color?, patch? }] },
     items: added items, items[k] is what is drawn on pages[k] (see overlay.js) }.
   options.ai ({ model }) marks the file as changed with AI (see markAiAssisted).
   Returns Uint8Array; report.skipped counts the characters that could not be written. */
export async function buildPdf(pages, sources, marks, report = {}, { ai } = {}) {
  const baseId = pages[0].src;
  const docs = new Map();
  const tally = { skipped: 0 };
  const load = async id => {
    if (!docs.has(id)) {
      // A file with only an owner password opens with ''; pdf-lib decrypts only when the password is defined.
      const doc = await PDFDocument.load(sources[id].bytes, { password: sources[id].password ?? '', ignoreEncryption: false, updateMetadata: false, preserveXFA: true });
      dropXfa(doc);
      const values = marks?.fields?.[id];
      if (values && Object.keys(values).length) {
        // Each document gets its own font: a font embedded in another document is not an object of this one.
        const font = await doc.embedFont(StandardFonts.Helvetica);
        applyFields(doc, values, font, tally);
      }
      docs.set(id, doc);
    }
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
    placed.push({ page, rot: p.rot || 0, id: p.id });
  }

  // Drawn after every page is placed, so a copy of a page never carries the marks of the original.
  const hasMarks = placed.some(pl => marks?.pages?.[pl.id]?.length);
  if (hasMarks) {
    const fonts = new Map();
    const fontFor = kind => {
      const name = MARK_FONTS[kind] ?? StandardFonts.Helvetica;
      if (!fonts.has(name)) fonts.set(name, out.embedFont(name));
      return fonts.get(name);
    };
    for (const pl of placed) await drawMarks(pl.page, marks.pages[pl.id] ?? [], fontFor, tally);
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
  root.set(PDFName.of('Kids'), kids);
  for (let k = 0; k < placed.length; k++) await drawItems(out, placed[k].page, marks?.items?.[k]);
  root.set(PDFName.of('Count'), PDFNumber.of(placed.length));
  registerCopiedFields(out, copiedAnnots);
  // Rewrite instead of appending an incremental update: that update would keep the original
  // encrypted bytes (and their trailer /Encrypt) in the file. The loaded objects are decrypted.
  dropEncryption(out);
  if (ai) markAiAssisted(out, ai);
  dropUnreachable(out, placed.map(pl => pl.page.ref), basePages.map(p => p.ref));
  report.skipped = tally.skipped;
  return out.save({ rewrite: true });
}

/* Redaction: each page of pictures ({ [index]: { jpg } | { png } }, the page as it is seen) becomes only that picture, upright and
   the size it is seen. Its content, annotations and the form fields that had a widget on it are dropped, and every object no page
   reaches any more is deleted, so the text under a Tachar box is not in the file at all. Returns Uint8Array. */
export async function flattenPages(bytes, pictures) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const flat = Object.entries(pictures).map(([key, pic]) => ({ page: pages[Number(key)], pic })).filter(f => f.page);
  const widgets = new Set(flat.flatMap(({ page }) => (page.node.Annots()?.asArray() ?? []).map(r => doc.context.lookup(r))));
  dropFieldsOn(doc, widgets);
  for (const { page, pic } of flat) {
    const { width: w, height: h } = page.getCropBox();
    const turned = ((((Math.round(page.getRotation().angle / 90) * 90) % 360) + 360) % 360) % 180 !== 0;
    const [W, H] = turned ? [h, w] : [w, h];
    const image = pic.jpg ? await doc.embedJpg(pic.jpg) : await doc.embedPng(pic.png);
    for (const key of ['CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Contents', 'Annots', 'Group', 'Thumb', 'StructParents']) page.node.delete(PDFName.of(key));
    page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: {}, XObject: {}, ExtGState: {} }));
    page.setMediaBox(0, 0, W, H);
    page.setRotation(degrees(0));
    page.drawImage(image, { x: 0, y: 0, width: W, height: H });
  }
  const refs = pages.map(p => p.ref);
  dropUnreachable(doc, refs, refs);
  return doc.save({ rewrite: true });
}

/* Removes the form fields with one of these widgets (annotations of flattened pages): the picture already shows what they held. */
function dropFieldsOn(doc, widgets) {
  if (!widgets.size) return;
  let form;
  try { form = doc.getForm(); } catch { return; }
  for (const field of form.getFields()) {
    if (field.acroField.getWidgets().some(wd => widgets.has(wd.dict))) {
      try { form.removeField(field); } catch { /* a field that cannot be detached stays in the form, without its page */ }
    }
  }
}

export const AI_DESCRIPTION = 'Changed with AI: the request box of Clipito Lite applied at least one step to this document.';
export const AI_XMP_NS = 'https://lite.clipito.app/ns/ai/1.0/';
const IPTC_EXT = 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/';
const COMPOSITE_WITH_AI = 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia';
const xmlText = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/* Machine-readable mark of content changed with AI (AI Act art. 50.2), in the Info dictionary
   (ClipitoAIAssisted, ClipitoAIModel, ClipitoAIDescription) and in the XMP metadata (clipito:aiAssisted,
   clipito:aiModel, clipito:aiDescription and the IPTC digital source type). An XMP packet the file already
   has keeps its other descriptions; an earlier Clipito mark is replaced. */
function markAiAssisted(doc, { model }) {
  const { context, catalog } = doc;
  let info = context.lookup(context.trailerInfo.Info);
  if (!(info instanceof PDFDict)) {
    info = context.obj({});
    context.trailerInfo.Info = context.register(info);
  }
  const name = model || 'unknown';
  info.set(PDFName.of('ClipitoAIAssisted'), PDFString.of('true'));
  info.set(PDFName.of('ClipitoAIModel'), PDFHexString.fromText(name));
  info.set(PDFName.of('ClipitoAIDescription'), PDFHexString.fromText(AI_DESCRIPTION));

  const description = `<rdf:Description rdf:about="" xmlns:clipito="${AI_XMP_NS}" xmlns:Iptc4xmpExt="${IPTC_EXT}">
<clipito:aiAssisted>true</clipito:aiAssisted>
<clipito:aiModel>${xmlText(name)}</clipito:aiModel>
<clipito:aiDescription>${xmlText(AI_DESCRIPTION)}</clipito:aiDescription>
<Iptc4xmpExt:DigitalSourceType>${COMPOSITE_WITH_AI}</Iptc4xmpExt:DigitalSourceType>
</rdf:Description>`;
  const kept = readXmp(doc)?.replace(/<rdf:Description\b[^>]*xmlns:clipito="[^"]*"[^>]*>[\s\S]*?<\/rdf:Description>\s*/g, '');
  const xml = kept?.includes('</rdf:RDF>')
    ? kept.replace('</rdf:RDF>', `${description}\n</rdf:RDF>`)
    : `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
${description}
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const stream = PDFRawStream.of(context.obj({ Type: 'Metadata', Subtype: 'XML' }), new TextEncoder().encode(xml));
  catalog.set(PDFName.of('Metadata'), context.register(stream));
}

/* The XMP packet of the catalog as text, or null. */
function readXmp(doc) {
  try {
    const stream = doc.catalog.lookup(PDFName.of('Metadata'));
    return stream instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(stream).decode()) : null;
  } catch {
    return null;
  }
}

/* Deletes every object the written file cannot reach from its catalog and info, so a removed page leaves
   neither its dictionary nor its content in the file. A page that is not in the list is never entered,
   even when a link, a destination or a field still points to it: that reference is left to an object
   that no longer exists, which readers take as null. */
function dropUnreachable(doc, keptRefs, sourcePageRefs) {
  const { context } = doc;
  const kept = new Set(keptRefs);
  const removed = new Set(sourcePageRefs.filter(ref => !kept.has(ref)));
  const isPage = obj => {
    const dict = obj instanceof PDFDict ? obj : obj?.dict;
    return dict instanceof PDFDict && dict.get(PDFName.of('Type')) === PDFName.of('Page');
  };
  const reached = new Set();
  const stack = [context.trailerInfo.Root, context.trailerInfo.Info].filter(Boolean);
  while (stack.length) {
    const obj = stack.pop();
    if (obj instanceof PDFRef) {
      if (reached.has(obj) || removed.has(obj)) continue;
      const target = context.lookup(obj);
      if (target === undefined || (isPage(target) && !kept.has(obj))) continue;
      reached.add(obj);
      stack.push(target);
    } else if (obj instanceof PDFDict) {
      for (const [, value] of obj.entries()) stack.push(value);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) stack.push(obj.get(i));
    } else if (obj instanceof PDFStream) {
      stack.push(obj.dict);
    }
  }
  for (const [ref] of [...context.enumerateIndirectObjects()]) if (!reached.has(ref)) context.delete(ref);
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
