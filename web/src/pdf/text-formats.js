/* Text, Markdown, HTML, Word, Excel and EPUB from the text of a PDF. Service: lines in, files out; no DOM and no PDF library.
   The structure is guessed from the lines: a line clearly larger than the body text is a heading, lines close together
   are one paragraph and each PDF page starts on a new page (Word) or after a rule (Markdown, HTML). */
import { zipSync, strToU8 } from 'fflate';

/* A line of a page: { text, size, x, y } with y counted from the top of the page as shown, on the baseline. */

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/* Lines of one page from text items already in display space ({ str, x, y, size } with y from the top on the baseline). */
export function linesOf(items) {
  const words = items.filter(i => i.str && i.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const w of words) {
    const line = lines.find(l => Math.abs(l.y - w.y) <= Math.max(2, Math.min(l.size, w.size) * 0.45));
    if (line) { line.items.push(w); line.size = Math.max(line.size, w.size); } else lines.push({ y: w.y, size: w.size, items: [w] });
  }
  return lines
    .map(l => {
      const parts = l.items.sort((a, b) => a.x - b.x);
      let text = '';
      let end = null;
      // a gap wider than two spaces of the text starts a new cell, as a table's columns do
      const cells = [{ x: parts[0].x, text: '' }];
      for (const p of parts) {
        const gap = end === null ? 0 : p.x - end;
        if (end !== null && gap > p.size * 1.2 && p.str.trim()) cells.push({ x: p.x, text: '' });
        if (text && !/\s$/.test(text) && !/^\s/.test(p.str) && gap > p.size * 0.1) text += ' ';
        const cell = cells.at(-1);
        if (cell.text && !/\s$/.test(cell.text) && !/^\s/.test(p.str) && gap > p.size * 0.1 && gap <= p.size * 1.2) cell.text += ' ';
        text += p.str;
        cell.text += p.str;
        end = p.x + (p.w ?? p.str.length * p.size * 0.5);
      }
      const clean = t => t.replace(/\s+/g, ' ').trim();
      return { text: clean(text), size: l.size, x: parts[0].x, y: l.y, cells: cells.map(c => ({ x: c.x, text: clean(c.text) })).filter(c => c.text) };
    })
    .filter(l => l.text)
    .sort((a, b) => a.y - b.y);
}

/* Blocks of the document: [{ kind: 'h1' | 'h2' | 'p' | 'page', text }]. pages: [[line]]. */
export function blocksOf(pages) {
  const body = median(pages.flat().flatMap(l => Array(Math.max(1, Math.round(l.text.length / 10))).fill(l.size))) || 11;
  const blocks = [];
  pages.forEach((lines, p) => {
    if (p > 0) blocks.push({ kind: 'page', text: '' });
    let para = null;
    let prev = null;
    for (const line of lines) {
      const short = line.text.length <= 90;
      const kind = short && line.size >= body * 1.45 ? 'h1' : short && line.size >= body * 1.15 ? 'h2' : 'p';
      const near = prev && line.y - prev.y <= Math.max(prev.size, line.size) * 1.75 && Math.abs(line.size - prev.size) < body * 0.15;
      if (kind === 'p' && para && near) {
        para.text = /[A-Za-zÀ-ÿ]-$/.test(para.text) ? para.text.slice(0, -1) + line.text : `${para.text} ${line.text}`;
      } else if (kind !== 'p' && para && para.kind === kind && near) {
        para.text += ` ${line.text}`;
      } else {
        para = { kind, text: line.text };
        blocks.push(para);
      }
      prev = line;
    }
  });
  return blocks;
}

const hasText = blocks => blocks.some(b => b.kind !== 'page' && b.text);

/* Plain text: paragraphs separated by a blank line, pages by a form feed. */
export function toText(blocks) {
  const out = [];
  for (const b of blocks) out.push(b.kind === 'page' ? '\f' : b.text);
  return `${out.join('\n\n').replace(/\n\n\f\n\n/g, '\n\n\f\n')}\n`;
}

const mdEscape = text => text.replace(/([\\`*_[\]<>#|])/g, '\\$1').replace(/^(\d+)\. /, '$1\\. ').replace(/^([-+]) /, '\\$1 ');

export function toMarkdown(blocks, title = '') {
  const out = [];
  if (title && !blocks.some(b => b.kind === 'h1')) out.push(`# ${mdEscape(title)}`);
  for (const b of blocks) {
    if (b.kind === 'page') out.push('---');
    else out.push(`${b.kind === 'h1' ? '# ' : b.kind === 'h2' ? '## ' : ''}${mdEscape(b.text)}`);
  }
  return `${out.join('\n\n')}\n`;
}

const xml = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  // characters XML 1.0 does not allow
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');

export function toHtml(blocks, { title = '', lang = 'es' } = {}) {
  const body = blocks.map(b => (b.kind === 'page' ? '<hr>' : `<${b.kind}>${xml(b.text)}</${b.kind}>`)).join('\n');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(title)}</title>
<style>body{max-width:42rem;margin:2rem auto;padding:0 1rem;font:16px/1.55 system-ui,sans-serif;color:#1c1b22}h1{font-size:1.6rem}h2{font-size:1.2rem}hr{border:0;border-top:1px solid #ddd;margin:2rem 0}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

/* Word (.docx): the paragraphs and headings as Word styles (Título 1 and 2), a page break for each PDF page.
   No images, tables, columns, fonts or positions: the text and its order. */
export function toDocx(blocks, { title = '', lang = 'es-ES' } = {}) {
  const run = text => `<w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const paragraphs = blocks.map(b => {
    if (b.kind === 'page') return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    const style = b.kind === 'h1' ? 'Heading1' : b.kind === 'h2' ? 'Heading2' : null;
    return `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${run(b.text)}</w:p>`;
  });
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${paragraphs.join('') || '<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1701" w:bottom="1417" w:left="1701" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="${lang}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style></w:styles>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title></cp:coreProperties>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}

/* Columns of a page: the left edges of its cells, merged when closer than 8 points. */
function columnsOf(lines) {
  const xs = lines.flatMap(l => (l.cells?.length > 1 ? l.cells.map(c => c.x) : [])).sort((a, b) => a - b);
  const cols = [];
  for (const x of xs) if (!cols.length || x - cols.at(-1) > 8) cols.push(x);
  return cols;
}
const colName = i => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/* Excel (.xlsx): one sheet per page and one row per line; a line whose words sit in columns (a table) fills one cell per column.
   Everything is text: no numbers, formulas or formats are guessed. */
export function toXlsx(pages, { title = '' } = {}) {
  const sheets = (pages.length ? pages : [[]]).map(lines => {
    const cols = columnsOf(lines);
    const rows = lines.map((line, r) => {
      const cells = line.cells?.length > 1 ? line.cells : [{ x: line.x, text: line.text }];
      const used = new Set();
      const out = [];
      for (const cell of cells) {
        let c = cells.length > 1 && cols.length ? cols.reduce((best, x, i) => (Math.abs(x - cell.x) < Math.abs(cols[best] - cell.x) ? i : best), 0) : 0;
        while (used.has(c)) c++;
        used.add(c);
        out.push([c, cell.text]);
      }
      out.sort((a, b) => a[0] - b[0]);
      return `<row r="${r + 1}">${out.map(([c, text]) => `<c r="${colName(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`).join('')}</row>`;
    });
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`;
  });
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((_, i) => `<sheet name="Página ${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title></cp:coreProperties>`,
  };
  sheets.forEach((sheet, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheet; });
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}

/* EPUB 3: one XHTML chapter per page with its headings and paragraphs, a table of contents (nav) and the package file.
   The mimetype goes first and uncompressed, as the format asks. */
export function toEpub(pages, { title = '', lang = 'es', id = `urn:uuid:${globalThis.crypto?.randomUUID?.() ?? '00000000-0000-4000-8000-000000000000'}`, modified = new Date() } = {}) {
  const chapters = (pages.length ? pages : [[]]).map(lines => blocksOf([lines]));
  const label = i => `${lang === 'en' ? 'Page' : 'Página'} ${i + 1}`;
  const page = (blocks, i) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${xml(label(i))}</title></head>
<body><section id="p${i + 1}" epub:type="chapter">
${blocks.map(b => `<${b.kind}>${xml(b.text)}</${b.kind}>`).join('\n')}
</section></body>
</html>
`;
  const stamp = modified.toISOString().replace(/\.\d+Z$/, 'Z');
  const files = {
    'META-INF/container.xml': `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    'OEBPS/content.opf': `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">${xml(id)}</dc:identifier><dc:title>${xml(title || 'Documento')}</dc:title><dc:language>${lang}</dc:language><meta property="dcterms:modified">${stamp}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((_, i) => `<item id="p${i + 1}" href="page-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((_, i) => `<itemref idref="p${i + 1}"/>`).join('')}</spine></package>`,
    'OEBPS/nav.xhtml': `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${xml(title || 'Documento')}</title></head>
<body><nav epub:type="toc" id="toc"><ol>${chapters.map((_, i) => `<li><a href="page-${i + 1}.xhtml">${xml(label(i))}</a></li>`).join('')}</ol></nav></body>
</html>
`,
  };
  chapters.forEach((blocks, i) => { files[`OEBPS/page-${i + 1}.xhtml`] = page(blocks, i); });
  return zipSync({ mimetype: [strToU8('application/epub+zip'), { level: 0 }], ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])) }, { level: 6 });
}

export const TEXT_FORMATS = {
  txt: { type: 'text/plain;charset=utf-8', make: blocks => new TextEncoder().encode(toText(blocks)) },
  md: { type: 'text/markdown;charset=utf-8', make: (blocks, o) => new TextEncoder().encode(toMarkdown(blocks, o.title)) },
  html: { type: 'text/html;charset=utf-8', make: (blocks, o) => new TextEncoder().encode(toHtml(blocks, o)) },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', make: (blocks, o) => toDocx(blocks, o) },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', make: (blocks, o, pages) => toXlsx(pages, o) },
  epub: { type: 'application/epub+zip', make: (blocks, o, pages) => toEpub(pages, o) },
};

/* The file of a text format: { bytes, type, empty }. empty: no text was found (a scan OCR could not read). */
export function textFile(format, pages, opts = {}) {
  const blocks = blocksOf(pages);
  const { type, make } = TEXT_FORMATS[format];
  return { bytes: make(blocks, opts, pages), type, empty: !hasText(blocks) };
}
