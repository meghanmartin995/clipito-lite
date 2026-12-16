import { describe, expect, test, vi } from 'vitest';
import { unzipSync, zlibSync, strFromU8 } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from '@cantoo/pdf-lib';
import '../test-support/test-env.js';
import { makePdf } from '../test-support/fixtures.js';
import { decoratePdf, addTextLayer, protectPdf, splitPdf, compressAt, finishPdf, exportFile, plainName, readPagesText, rewritesPdf, LEVELS } from './export.js';
import { loadPdf, readText } from './reader.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

/* Text of every page as pdf.js reads it (with a password when given). */
async function pageTexts(bytes, password) {
  const { pdf } = await loadPdf(bytes, password === undefined ? {} : { password });
  try {
    const out = [];
    for (let n = 0; n < pdf.numPages; n++) out.push((await readText(pdf, n)).map(i => i.str).join(' ').replace(/\s+/g, ' ').trim());
    return out;
  } finally {
    pdf.loadingTask.destroy();
  }
}

/* A grainy RGB picture as Flate, large enough for the compressor to redraw. */
function grain(width, height) {
  const pixels = new Uint8Array(width * height * 3);
  let seed = 11;
  for (let i = 0; i < pixels.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; pixels[i] = (seed >> 16) & 0xff; }
  return pixels;
}

/* A scanned page: an image and no text. pages: how many. */
async function scanPdf({ pages = 1, width = 400, height = 300 } = {}) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const image = context.register(context.flateStream(grain(width, height), { Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    const name = page.node.newXObject('Scan', image);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(595, 0, 0, 842, 0, 0), drawObject(name), popGraphicsState());
  }
  return new Uint8Array(await doc.save());
}

/* The test encoder: no canvas here, so it returns a small Flate picture of the requested side and records each call. */
const encoder = () => {
  const calls = [];
  const encode = async (image, opts) => {
    calls.push(opts);
    const side = Math.min(opts.maxSide, 40);
    return { bytes: zlibSync(new Uint8Array(side * side * 3)), width: side, height: side, filter: 'FlateDecode' };
  };
  return { encode, calls };
};

/* A document with a title and two paragraphs on page 1 and one paragraph on page 2, as a word processor writes it. */
async function textPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p1 = doc.addPage([595, 842]);
  p1.drawText('Contrato de alquiler', { x: 72, y: 760, size: 22, font: bold });
  p1.drawText('Primera cláusula', { x: 72, y: 720, size: 14, font: bold });
  p1.drawText('El arrendador cede el trastero número 4', { x: 72, y: 696, size: 11, font });
  p1.drawText('por un año desde la firma.', { x: 72, y: 682, size: 11, font });
  p1.drawText('El precio es de 80 € al mes.', { x: 72, y: 640, size: 11, font });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('Firmado en Madrid <hoy> & "ya".', { x: 72, y: 760, size: 11, font });
  return new Uint8Array(await doc.save());
}

describe('page numbers and watermark', () => {
  test.each([
    ['n', ['1', '2', '3']],
    ['n-of', ['1 / 3', '2 / 3', '3 / 3']],
    ['es', ['Página 1 de 3', 'Página 2 de 3', 'Página 3 de 3']],
    ['en', ['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3']],
  ])('%s writes the number of each page', async (style, labels) => {
    const out = await decoratePdf(await makePdf({ pages: 3 }), { pageNumbers: style });
    const texts = await pageTexts(out);
    texts.forEach((t, i) => expect(t).toContain(labels[i]));
  });

  test('the number sits at the foot of the page, centred, also on a turned page', async () => {
    const doc = await PDFDocument.load(await makePdf({ pages: 2 }));
    doc.getPage(1).setRotation({ type: 'degrees', angle: 90 });
    const out = await decoratePdf(new Uint8Array(await doc.save()), { pageNumbers: 'n' });
    const { pdf } = await loadPdf(out);
    const first = (await readText(pdf, 0)).find(i => i.str === '1');
    expect(first.y).toBeLessThan(40);
    expect(Math.abs(first.x + first.w / 2 - 150)).toBeLessThan(3);
    const second = (await readText(pdf, 1)).find(i => i.str === '2');
    // turned 90 degrees clockwise, the foot of the page as shown is the right edge of the page's own space (310 wide)
    expect(second.x).toBeGreaterThan(270);
    pdf.loadingTask.destroy();
  });

  test('the watermark is written on every page; a character Helvetica lacks is dropped', async () => {
    const out = await decoratePdf(await makePdf({ pages: 2 }), { watermark: 'COPIA ✓' });
    const texts = await pageTexts(out);
    texts.forEach(t => expect(t).toContain('COPIA'));
    expect(texts.join(' ')).not.toContain('✓');
  });

  test('nothing to write leaves the bytes as they are', async () => {
    const bytes = await makePdf({ pages: 1 });
    expect(await decoratePdf(bytes, { pageNumbers: '', watermark: '  ' })).toBe(bytes);
  });
});

describe('password', () => {
  test('the file opens only with the password, and with it shows the pages', async () => {
    const out = await protectPdf(await makePdf({ pages: 2 }), { password: 'trastero 4' });
    await expect(loadPdf(out, { askPassword: async () => null })).rejects.toThrow();
    await expect(loadPdf(out, { password: 'otra' })).rejects.toThrow();
    expect(await pageTexts(out, 'trastero 4')).toEqual(['P1', 'P2']);
    const doc = await PDFDocument.load(out, { password: 'trastero 4' });
    expect(doc.getPageCount()).toBe(2);
  });

  test('locked with a password: asks for it to open and keeps the read-only permissions', async () => {
    const out = await protectPdf(await makePdf({ pages: 1, fields: [{ name: 'nombre', value: 'Laura' }] }), { password: 'abc', locked: true });
    await expect(loadPdf(out, { askPassword: async () => null })).rejects.toThrow();
    const doc = await PDFDocument.load(out, { password: 'abc' });
    expect(doc.getForm().getFields()).toHaveLength(0);
  });

  test('no password and not locked leaves the bytes as they are', async () => {
    const bytes = await makePdf({ pages: 1 });
    expect(await protectPdf(bytes, {})).toBe(bytes);
  });
});

describe('split', () => {
  test('one PDF per group, with its pages in order', async () => {
    const parts = await splitPdf(await makePdf({ pages: 5 }), [{ label: '1-2', pages: [0, 1] }, { label: '3', pages: [2] }, { label: '4-5', pages: [3, 4] }]);
    expect(parts.map(p => p.label)).toEqual(['1-2', '3', '4-5']);
    expect(await Promise.all(parts.map(p => pageTexts(p.bytes)))).toEqual([['P1', 'P2'], ['P3'], ['P4', 'P5']]);
  });

  test('the zip holds one PDF per part, each with its own page numbers and password', async () => {
    const r = await exportFile(
      { bytes: await makePdf({ pages: 4 }), name: 'Contrato', skipped: 0 },
      { format: 'pdf', pageNumbers: 'n-of', password: 'pw', split: [{ label: '1-2', pages: [0, 1] }, { label: '3-4', pages: [2, 3] }] },
    );
    expect(r.filename).toBe('Contrato (partes).zip');
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['Contrato-1-2.pdf', 'Contrato-3-4.pdf']);
    expect(await pageTexts(files['Contrato-1-2.pdf'], 'pw')).toEqual(['P1 1 / 2', 'P2 2 / 2']);
    expect(await pageTexts(files['Contrato-3-4.pdf'], 'pw')).toEqual(['P3 1 / 2', 'P4 2 / 2']);
    await expect(loadPdf(files['Contrato-3-4.pdf'], { askPassword: async () => null })).rejects.toThrow();
  });
});

describe('searchable scans', () => {
  test('the OCR text is written as an invisible layer that pdf.js reads, only on scanned pages', async () => {
    const scan = await scanPdf({ pages: 1 });
    const doc = await PDFDocument.load(scan);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([595, 842]).drawText('Ya tiene texto', { x: 50, y: 700, size: 12, font });
    const bytes = new Uint8Array(await doc.save());
    const ocr = vi.fn(async () => [
      { str: 'Contrato de arrendamiento', x: 60, y: 760, w: 220, h: 14, size: 14 },
      { str: 'Fdo. El arrendatario', x: 60, y: 120, w: 140, h: 11, size: 11 },
    ]);
    const { bytes: out, pages } = await addTextLayer(bytes, { ocr });
    expect(pages).toBe(1);
    expect(ocr).toHaveBeenCalledTimes(1);
    const { pdf } = await loadPdf(out);
    const items = await readText(pdf, 0);
    expect(items.map(i => i.str).join(' ')).toContain('Contrato de arrendamiento');
    const line = items.find(i => i.str === 'Contrato de arrendamiento');
    expect(line.x).toBeCloseTo(60, 0);
    expect(line.y).toBeCloseTo(760, 0);
    expect(line.w).toBeCloseTo(220, 0); // squeezed to the width OCR measured, so a search highlights the right words
    expect((await readText(pdf, 1)).map(i => i.str).join(' ')).toBe('Ya tiene texto');
    pdf.loadingTask.destroy();
    // invisible: text rendering mode 3
    const saved = await PDFDocument.load(out);
    const content = saved.context.enumerateIndirectObjects().map(([, obj]) => obj).filter(obj => obj instanceof PDFRawStream && !obj.dict.get(PDFName.of('Type')))
      .map(obj => { try { return new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()); } catch { return ''; } }).join('\n');
    expect(content).toMatch(/3 Tr[\s\S]*Tj/);
  });

  test('a PDF with no scanned pages is left as it is', async () => {
    const bytes = await makePdf({ pages: 2 });
    const ocr = vi.fn();
    expect((await addTextLayer(bytes, { ocr })).bytes).toBe(bytes);
    expect(ocr).not.toHaveBeenCalled();
  });
});

describe('compression levels', () => {
  test('each level redraws with its own size and quality, once per bytes and level', async () => {
    const bytes = await scanPdf({ width: 600, height: 400 });
    const { encode, calls } = encoder();
    for (const level of ['low', 'medium', 'high']) {
      const r = await compressAt(bytes, level, { encode });
      expect(r.smaller).toBe(true);
      expect(r.bytes.length).toBeLessThan(bytes.length);
    }
    expect(calls.map(c => [c.maxSide, c.quality])).toEqual(['low', 'medium', 'high'].map(l => [LEVELS[l].maxSide, LEVELS[l].quality]));
    await compressAt(bytes, 'medium', { encode });
    expect(calls).toHaveLength(3);
  });

  test('a text PDF does not get smaller and keeps its bytes', async () => {
    const bytes = await makePdf({ pages: 2 });
    const r = await compressAt(bytes, 'high');
    expect(r).toEqual({ bytes, smaller: false });
  });

  test('government upload compresses only until the file is under the size, and never encrypts', async () => {
    const bytes = await scanPdf({ width: 600, height: 400 });
    const { encode, calls } = encoder();
    const limit = (bytes.length - 1000) / 1e6;
    const r = await finishPdf(bytes, { gov: limit, password: 'no', locked: true }, { encode, ocr: async () => [] });
    expect(calls).toHaveLength(1); // the lightest level was enough
    expect(r.smaller).toBe(true);
    expect(r.over).toBe(false);
    expect(r.bytes.length).toBeLessThanOrEqual(limit * 1e6);
    await expect(PDFDocument.load(r.bytes)).resolves.toBeTruthy();
    expect(new TextDecoder('latin1').decode(r.bytes)).not.toContain('/Encrypt');
  });

  test('government upload says when even the strongest level is over the size', async () => {
    const r = await finishPdf(await makePdf({ pages: 1 }), { gov: 0.0001 }, { ocr: async () => [] });
    expect(r.over).toBe(true);
  });
});

describe('text formats', () => {
  test('lines of each page, top to bottom, with their size', async () => {
    const pages = await readPagesText(await textPdf());
    expect(pages[0].map(l => l.text)).toEqual(['Contrato de alquiler', 'Primera cláusula', 'El arrendador cede el trastero número 4', 'por un año desde la firma.', 'El precio es de 80 € al mes.']);
    expect(pages[0][0].size).toBeCloseTo(22, 0);
  });

  test('a scanned page gives the text OCR reads', async () => {
    const ocr = async () => [{ str: 'Leído', x: 60, y: 700, w: 40, h: 11, size: 11 }, { str: 'por OCR', x: 105, y: 700, w: 50, h: 11, size: 11 }];
    const r = await exportFile({ bytes: await scanPdf(), name: 'Escaneo' }, { format: 'txt' }, { ocr });
    expect(await r.blob.text()).toBe('Leído por OCR\n');
    expect(r.empty).toBe(false);
  });

  test('Text: paragraphs joined, a blank line between them and a form feed between pages', async () => {
    const r = await exportFile({ bytes: await textPdf(), name: 'Contrato' }, { format: 'txt' });
    expect(r.filename).toBe('Contrato.txt');
    expect(r.blob.type).toMatch(/^text\/plain/);
    expect(await r.blob.text()).toBe('Contrato de alquiler\n\nPrimera cláusula\n\nEl arrendador cede el trastero número 4 por un año desde la firma.\n\nEl precio es de 80 € al mes.\n\n\f\nFirmado en Madrid <hoy> & "ya".\n');
  });

  test('Markdown: headings with # and ##, pages split by a rule', async () => {
    const r = await exportFile({ bytes: await textPdf(), name: 'Contrato' }, { format: 'md' });
    expect(r.filename).toBe('Contrato.md');
    expect(await r.blob.text()).toBe('# Contrato de alquiler\n\n## Primera cláusula\n\nEl arrendador cede el trastero número 4 por un año desde la firma.\n\nEl precio es de 80 € al mes.\n\n---\n\nFirmado en Madrid \\<hoy\\> & "ya".\n');
  });

  test('HTML: a page of its own with the headings and escaped text', async () => {
    const r = await exportFile({ bytes: await textPdf(), name: 'Contrato' }, { format: 'html' });
    const html = await r.blob.text();
    expect(r.filename).toBe('Contrato.html');
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<title>Contrato</title>');
    expect(html).toContain('<h1>Contrato de alquiler</h1>\n<h2>Primera cláusula</h2>\n<p>El arrendador cede el trastero número 4 por un año desde la firma.</p>');
    expect(html).toContain('<hr>\n<p>Firmado en Madrid &lt;hoy&gt; &amp; &quot;ya&quot;.</p>');
  });

  test('Word: a .docx with Heading styles, paragraphs and a page break per PDF page', async () => {
    const r = await exportFile({ bytes: await textPdf(), name: 'Contrato' }, { format: 'docx' });
    expect(r.filename).toBe('Contrato.docx');
    expect(r.blob.type).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/styles.xml']);
    const doc = strFromU8(files['word/document.xml']);
    const paragraphs = [...doc.matchAll(/<w:p>(.*?)<\/w:p>/g)].map(m => [m[1].match(/w:pStyle w:val="(\w+)"/)?.[1] ?? (m[1].includes('w:type="page"') ? 'break' : 'p'), m[1].match(/<w:t[^>]*>(.*?)<\/w:t>/)?.[1] ?? '']);
    expect(paragraphs).toEqual([
      ['Heading1', 'Contrato de alquiler'],
      ['Heading2', 'Primera cláusula'],
      ['p', 'El arrendador cede el trastero número 4 por un año desde la firma.'],
      ['p', 'El precio es de 80 € al mes.'],
      ['break', ''],
      ['p', 'Firmado en Madrid &lt;hoy&gt; &amp; &quot;ya&quot;.'],
    ]);
    expect(strFromU8(files['word/styles.xml'])).toContain('w:styleId="Heading1"');
    expect(strFromU8(files['docProps/core.xml'])).toContain('<dc:title>Contrato</dc:title>');
  });

  test('a scan OCR cannot read is empty', async () => {
    const r = await exportFile({ bytes: await scanPdf(), name: 'Escaneo' }, { format: 'md' }, { ocr: async () => [] });
    expect(r.empty).toBe(true);
  });
});

/* Every .xml, .rels, .opf and .xhtml part of a zip parses as XML. */
function expectWellFormed(files) {
  for (const [name, bytes] of Object.entries(files)) {
    if (!/\.(xml|rels|opf|xhtml)$/.test(name)) continue;
    const doc = new DOMParser().parseFromString(strFromU8(bytes), 'application/xml');
    expect(doc.getElementsByTagName('parsererror'), name).toHaveLength(0);
  }
}

/* A page with a title and a two-column table, and a second page with one line. */
async function tablePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([595, 842]);
  p1.drawText('Factura 12', { x: 72, y: 760, size: 18, font });
  [['Concepto', 'Importe'], ['Alquiler trastero 4', '80,00 €'], ['Seguro', '5,00 €']].forEach(([a, b], i) => {
    p1.drawText(a, { x: 72, y: 700 - i * 18, size: 11, font });
    p1.drawText(b, { x: 360, y: 700 - i * 18, size: 11, font });
  });
  doc.addPage([595, 842]).drawText('Gracias & hasta pronto <3', { x: 72, y: 760, size: 11, font });
  return new Uint8Array(await doc.save());
}

describe('Excel, PowerPoint and EPUB', () => {
  test('Excel: one sheet per page, one row per line, a table in its columns, valid XML', async () => {
    const r = await exportFile({ bytes: await tablePdf(), name: 'Factura' }, { format: 'xlsx' });
    expect(r.filename).toBe('Factura.xlsx');
    expect(r.blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    expectWellFormed(files);
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']);
    expect(strFromU8(files['xl/workbook.xml'])).toContain('<sheet name="Página 1" sheetId="1" r:id="rId1"/><sheet name="Página 2" sheetId="2" r:id="rId2"/>');
    const cells = sheet => [...strFromU8(files[sheet]).matchAll(/<c r="([A-Z]+\d+)"[^>]*><is><t[^>]*>(.*?)<\/t>/g)].map(m => [m[1], m[2]]);
    expect(cells('xl/worksheets/sheet1.xml')).toEqual([
      ['A1', 'Factura 12'],
      ['A2', 'Concepto'], ['B2', 'Importe'],
      ['A3', 'Alquiler trastero 4'], ['B3', '80,00 €'],
      ['A4', 'Seguro'], ['B4', '5,00 €'],
    ]);
    expect(cells('xl/worksheets/sheet2.xml')).toEqual([['A1', 'Gracias &amp; hasta pronto &lt;3']]);
  });

  test('EPUB: the mimetype first and stored, a chapter per page, the nav and the package, all valid XML', async () => {
    const r = await exportFile({ bytes: await textPdf(), name: 'Contrato' }, { format: 'epub' });
    expect(r.filename).toBe('Contrato.epub');
    expect(r.blob.type).toBe('application/epub+zip');
    const raw = new Uint8Array(await r.blob.arrayBuffer());
    // the first entry is «mimetype», stored (method 0), with its text right after the header
    expect(strFromU8(raw.subarray(30, 38))).toBe('mimetype');
    expect(raw[8] | (raw[9] << 8)).toBe(0);
    expect(strFromU8(raw.subarray(38, 58))).toBe('application/epub+zip');
    const files = unzipSync(raw);
    expectWellFormed(files);
    expect(Object.keys(files)).toEqual(['mimetype', 'META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/page-1.xhtml', 'OEBPS/page-2.xhtml']);
    const opf = strFromU8(files['OEBPS/content.opf']);
    expect(opf).toContain('<dc:title>Contrato</dc:title>');
    expect(opf).toMatch(/<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/);
    expect(opf).toContain('<spine><itemref idref="p1"/><itemref idref="p2"/></spine>');
    expect(strFromU8(files['OEBPS/nav.xhtml'])).toContain('<a href="page-2.xhtml">Página 2</a>');
    const first = strFromU8(files['OEBPS/page-1.xhtml']);
    expect(first).toContain('<h1>Contrato de alquiler</h1>');
    expect(first).toContain('<p>El arrendador cede el trastero número 4 por un año desde la firma.</p>');
    expect(strFromU8(files['OEBPS/page-2.xhtml'])).toContain('&lt;hoy&gt; &amp; &quot;ya&quot;');
  });

  test('PowerPoint: one slide per page with its picture, the slide the size of the page, all valid XML', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const render = vi.fn(async () => [new Blob([jpeg]), new Blob([jpeg])]);
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    doc.addPage([842, 595]);
    const r = await exportFile({ bytes: new Uint8Array(await doc.save()), name: 'Diapositivas' }, { format: 'pptx' }, { render });
    expect(render).toHaveBeenCalledWith(expect.any(Uint8Array), { format: 'jpg', dpi: 150 });
    expect(r.filename).toBe('Diapositivas.pptx');
    expect(r.blob.type).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
    expectWellFormed(files);
    for (const part of ['ppt/presentation.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/media/image1.jpeg', 'ppt/media/image2.jpeg']) expect(files, part).toHaveProperty([part]);
    expect(files['ppt/media/image2.jpeg']).toEqual(jpeg);
    const pres = strFromU8(files['ppt/presentation.xml']);
    expect(pres).toContain(`<p:sldSz cx="${595 * 12700}" cy="${842 * 12700}"/>`);
    expect(pres.match(/<p:sldId /g)).toHaveLength(2);
    expect(strFromU8(files['ppt/slides/_rels/slide2.xml.rels'])).toContain('Target="../media/image2.jpeg"');
    // the landscape page keeps its proportions, centred on the portrait slide
    const ext = strFromU8(files['ppt/slides/slide2.xml']).match(/<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/).slice(1).map(Number);
    expect(ext[2]).toBe(595 * 12700);
    expect(ext[3] / ext[2]).toBeCloseTo(595 / 842, 3);
    expect(ext[1]).toBeGreaterThan(0);
    // every part has its content type
    const types = strFromU8(files['[Content_Types].xml']);
    for (const name of Object.keys(files).filter(n => n.endsWith('.xml') && !n.startsWith('['))) expect(types, name).toContain(`PartName="/${name}"`);
  });

  test('Word and Excel keep every part declared in their content types', async () => {
    for (const format of ['docx', 'xlsx']) {
      const r = await exportFile({ bytes: await tablePdf(), name: 'A' }, { format });
      const files = unzipSync(new Uint8Array(await r.blob.arrayBuffer()));
      expectWellFormed(files);
      const types = strFromU8(files['[Content_Types].xml']);
      for (const name of Object.keys(files).filter(n => n.endsWith('.xml') && !n.startsWith('['))) expect(types, `${format} ${name}`).toContain(`PartName="/${name}"`);
    }
  });
});

describe('the PDF of a choice', () => {
  test('a plain PDF is the base bytes, so a signed PDF stays signed', async () => {
    const bytes = await makePdf({ pages: 1 });
    const r = await exportFile({ bytes, name: 'Firmado', skipped: 2 }, { format: 'pdf' });
    expect(new Uint8Array(await r.blob.arrayBuffer())).toEqual(bytes);
    expect(r.filename).toBe('Firmado.pdf');
    expect(r.skipped).toBe(2);
  });

  test('locked and smaller name the file', async () => {
    const bytes = await scanPdf({ width: 600, height: 400 });
    const { encode } = encoder();
    expect((await exportFile({ bytes, name: 'A' }, { format: 'pdf', locked: true })).filename).toBe('A (bloqueado).pdf');
    const small = await exportFile({ bytes, name: 'A' }, { format: 'pdf', compress: 'medium' }, { encode });
    expect(small.filename).toBe('A (reducido).pdf');
    expect(small.smaller).toBe(true);
    expect(small.after).toBeLessThan(small.before);
  });

  test('government upload gives a plain file name', async () => {
    const r = await exportFile({ bytes: await makePdf({ pages: 1 }), name: 'Contrato alquiler (firmado) Ñandú' }, { format: 'pdf', gov: 5 }, { ocr: async () => [] });
    expect(r.filename).toBe('contrato-alquiler-firmado-nandu.pdf');
  });

  test('plainName keeps letters, digits, dots and dashes', () => {
    expect(plainName('Solicitud  de ayuda — 2026 (copia).v2')).toBe('solicitud-de-ayuda-2026-copia.v2');
    expect(plainName('¿?')).toBe('documento');
  });

  test('rewritesPdf: only the options that change the PDF', () => {
    expect(rewritesPdf({ format: 'pdf' })).toBe(false);
    expect(rewritesPdf({ format: 'png', watermark: 'X' })).toBe(false);
    for (const o of [{ pageNumbers: 'n' }, { watermark: 'X' }, { searchable: true }, { gov: 5 }, { compress: 'low' }, { password: 'a' }, { locked: true }, { split: [{}, {}] }]) {
      expect(rewritesPdf({ format: 'pdf', ...o })).toBe(true);
    }
    expect(rewritesPdf({ format: 'pdf', watermark: '  ', split: [{}] })).toBe(false);
  });
});
