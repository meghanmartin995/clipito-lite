/* Test helper: builds small PDFs in memory with pdf-lib. */
import { PDFDocument, PDFName, PDFString, PDFHexString, StandardFonts } from '@cantoo/pdf-lib';

/* opts: { pages, fields: [{ name, page, value }], lines: [{ text, x, y, size, page }], password, signature, size }. y counts from the bottom. */
export async function makePdf({ pages = 3, fields = [], lines = [], password, signature = false, size = [300, 400], label = 'P' } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([size[0] + i * 10, size[1]]); // each page has its own width, so order is checkable
    page.drawText(`${label}${i + 1}`, { x: 20, y: size[1] - 40, size: 24, font });
  }
  for (const l of lines) doc.getPage(l.page ?? 0).drawText(l.text, { x: l.x, y: l.y, size: l.size ?? 12, font });
  const form = doc.getForm();
  fields.forEach((f, i) => {
    const tf = form.createTextField(f.name);
    tf.setText(f.value ?? '');
    tf.addToPage(doc.getPage(f.page ?? 0), { x: 20, y: 100 + i * 30, width: 150, height: 20 });
  });
  if (signature) {
    const ctx = doc.context;
    const sigValue = ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', Contents: PDFHexString.of('00'), ByteRange: [0, 0, 0, 0] });
    const widget = ctx.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Signature1'),
      Rect: [20, 20, 120, 60], F: 4, V: ctx.register(sigValue), P: doc.getPage(0).ref,
    });
    const ref = ctx.register(widget);
    doc.getPage(0).node.addAnnot(ref);
    form.acroForm.addField(ref);
  }
  if (password) doc.encrypt({ userPassword: password, ownerPassword: `${password}-owner`, permissions: {} });
  return new Uint8Array(await doc.save());
}

export const asFile = (bytes, name = 'doc.pdf') => new File([bytes], name, { type: 'application/pdf' });

/* Field summary of a PDF: [{ name, type, value, page }] sorted by name. */
export async function readFields(bytes, password) {
  const doc = await PDFDocument.load(bytes, { password });
  return doc.getForm().getFields().map(f => ({
    name: f.getName(),
    type: f.constructor.name,
    value: f.getText ? f.getText() : null,
  })).sort((a, b) => a.name.localeCompare(b.name));
}

/* Size and rotation of each page, in order. */
export async function pageSizes(bytes, password) {
  const doc = await PDFDocument.load(bytes, { password });
  return doc.getPages().map(p => ({ w: p.getWidth(), h: p.getHeight(), rot: p.getRotation().angle }));
}
