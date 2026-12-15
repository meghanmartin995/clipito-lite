/* Repairs damaged PDFs so they can be shown and written. Infrastructure: pdf-lib and pdf.js. */
import { PDFDocument, PDFDict, PDFName, PDFArray, PDFBool, PDFStream } from '@cantoo/pdf-lib';

/* A page whose content was cut off keeps the content streams that are whole; with none left, it is a blank page. */
function keepWholeContent(doc) {
  const CONTENTS = PDFName.of('Contents');
  for (const page of doc.getPages()) {
    const value = page.node.get(CONTENTS);
    if (!value) continue;
    const target = doc.context.lookup(value);
    if (target instanceof PDFStream) continue;
    const whole = target instanceof PDFArray ? target.asArray().filter(ref => doc.context.lookup(ref) instanceof PDFStream) : [];
    if (whole.length) page.node.set(CONTENTS, doc.context.obj(whole));
    else page.node.delete(CONTENTS);
  }
}

/* A file pdf.js cannot open (cut short, broken cross-reference table): pdf-lib reads it object by object,
   finds its catalog and writes it again whole. Returns the new bytes, or null when no page is left. */
export async function repairBytes(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { throwOnInvalidObject: false, updateMetadata: false, ignoreEncryption: true, preserveXFA: true });
    if (doc.isEncrypted || doc.getPageCount() < 1) return null;
    keepWholeContent(doc);
    return new Uint8Array(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  } catch {
    return null;
  }
}

/* A file pdf.js reads and pdf-lib cannot write: pdf.js writes its pages into a new PDF. null if it cannot. */
export async function rewriteWithPdfjs(pdf) {
  try {
    const data = await pdf.extractPages([{ document: null }]);
    return data?.length ? new Uint8Array(data) : null;
  } catch {
    return null;
  }
}

/* What the writer will see in the file: { signed, xfa, writable }.
   signed: a signature field has a value. xfa: 'dynamic' (the form lives only in XFA), 'static' (XFA beside AcroForm fields) or null.
   writable: pdf-lib loads it as writer.js does, with the pages pdf.js counted. */
export async function inspectPdf(bytes, password, pageCount) {
  let doc = null;
  let writable = false;
  try {
    // A file with only an owner password opens with ''; pdf-lib decrypts only when the password is defined.
    doc = await PDFDocument.load(bytes, { password: password ?? '', ignoreEncryption: false, updateMetadata: false, preserveXFA: true });
    writable = doc.getPageCount() === pageCount;
  } catch {
    try {
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false, preserveXFA: true });
    } catch {
      return { signed: false, xfa: null, writable: false };
    }
  }
  return { signed: hasSignature(doc), xfa: xfaOf(doc), writable };
}

/* True when a signature field has a /V entry. pdf.js leaves fieldValue null on signature fields, so the dictionaries are read directly. */
function hasSignature(doc) {
  try {
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      if (obj.get(PDFName.of('FT')) === PDFName.of('Sig') && obj.get(PDFName.of('V'))) return true;
    }
  } catch { /* an unreadable file is not reported as signed */ }
  return false;
}

function xfaOf(doc) {
  try {
    const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    if (!acro?.has(PDFName.of('XFA'))) return null;
    const needsRendering = doc.catalog.lookupMaybe(PDFName.of('NeedsRendering'), PDFBool)?.asBoolean();
    const fields = acro.lookupMaybe(PDFName.of('Fields'), PDFArray);
    return needsRendering || !fields?.size() ? 'dynamic' : 'static';
  } catch {
    return null;
  }
}
