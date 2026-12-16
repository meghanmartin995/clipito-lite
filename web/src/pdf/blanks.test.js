import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { asFile } from '../test-support/fixtures.js';
import { cellsOf, findBlanks } from './blanks.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let api;
beforeEach(async () => {
  vi.resetModules();
  api = await import('./index.js');
});

const sample = name => asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name);
const blanksOf = async name => {
  const { pages } = await api.openPdf(sample(name));
  return (await Promise.all(pages.map(p => api.findPageBlanks(p)))).flat();
};
const insideOf = (b, c) => b.x >= c.x && b.x + b.w <= c.x + c.w && b.y >= c.y && b.y + b.h <= c.y + c.h;
const touches = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('findPageBlanks on the fictitious booking (table with a label column)', () => {
  const EXPECTED = [
    'Huésped principal (nombre y apellidos)', 'Documento identificativo (DNI / NIE / pasaporte)', 'Domicilio habitual y procedencia',
    'Correo electrónico', 'Teléfono', 'Número total de huéspedes adultos y menores (xA + xM = xT)', 'Entrada (dd / mm / aaaa a partir de las xx:xx h)',
    'Salida (dd / mm / aaaa antes de las xx:xx h)', 'Número de noches', 'Precio por noche (€)', 'Precio total de la estancia (€)',
    'Fecha límite para recibir el pago (dd / mm / aaaa)', 'Depósito de daños (€)',
  ];

  test('every empty value cell is a cell blank with the text of its label cell, in reading order', async () => {
    const blanks = await blanksOf('reserva-corta-ficticia.pdf');
    expect(blanks.filter(b => b.kind === 'cell').map(b => b.label)).toEqual(EXPECTED);
    expect(blanks.filter(b => b.kind !== 'cell')).toEqual([]);
  });

  test('filled cells (the host data, «6 personas») are no blanks', async () => {
    const labels = (await blanksOf('reserva-corta-ficticia.pdf')).map(b => b.label);
    for (const filled of ['Titular / explotador', 'Teléfono de contacto', 'Dirección del alojamiento', 'Capacidad máxima autorizada']) expect(labels).not.toContain(filled);
  });

  test('each blank lies inside its own cell, right of its label, and never touches the label text', async () => {
    const { pages } = await api.openPdf(sample('reserva-corta-ficticia.pdf'));
    const [blanks, cells, text] = await Promise.all([api.findPageBlanks(pages[0]), api.findPageCells(pages[0]), api.findPageText(pages[0])]);
    for (const b of blanks) {
      const own = cells.filter(c => insideOf(b, c));
      expect(own, b.label).toHaveLength(1);
      expect(b.x).toBeGreaterThan(own[0].x);
      expect(b.x + b.w).toBeLessThan(own[0].x + own[0].w);
      const label = cells.find(c => Math.abs(c.x + c.w - own[0].x) < 2 && Math.abs(c.y - own[0].y) < 2);
      expect(label, b.label).toBeTruthy();
      expect(touches(b, label)).toBe(false);
      const words = text.filter(t => t.str.trim() && touches(b, { x: t.x, y: t.y - 0.2 * t.size, w: t.w, h: t.size }));
      expect(words, b.label).toEqual([]);
    }
  });

  test('a tall cell is multiline, a one-line row is not', async () => {
    const blanks = await blanksOf('reserva-corta-ficticia.pdf');
    expect(blanks.find(b => b.label === 'Domicilio habitual y procedencia').multiline).toBe(true);
    expect(blanks.find(b => b.label === 'Teléfono').multiline).toBe(false);
  });

  test('the heading of the table is the bold title above it', async () => {
    const blanks = await blanksOf('reserva-corta-ficticia.pdf');
    expect(new Set(blanks.map(b => b.heading))).toEqual(new Set(['2. FICHA PARTICULAR DE LA RESERVA']));
  });
});

describe('findPageBlanks on the fictitious seasonal let (bordered box and titled blocks)', () => {
  test('the box gives one blank per «Label:», up to the next label or the edge of the box', async () => {
    const blanks = await blanksOf('alquiler-temporada-ficticio.pdf');
    const box = blanks.filter(b => b.kind === 'box');
    expect(box.map(b => b.label)).toEqual(['ARRENDATARIO/A: Nombre y apellidos', 'DNI/NIE/pasaporte', 'Domicilio habitual', 'Email']);
    const [name, dni, address, email] = box;
    expect(name.x + name.w).toBeLessThan(dni.x);
    expect(address.x + address.w).toBeLessThan(email.x);
    expect(name.y).toBeGreaterThan(address.y);
    expect(box.every(b => b.heading === 'REUNIDOS')).toBe(true);
  });

  test('the bold titles ending in «:» with space under them are multiline blocks', async () => {
    const blanks = await blanksOf('alquiler-temporada-ficticio.pdf');
    const blocks = blanks.filter(b => b.kind === 'block');
    expect(blocks.map(b => b.label)).toEqual([
      'Domicilio habitual de cada ARRENDATARIO y municipio de residencia',
      'Causa concreta del desplazamiento temporal y relación con la estancia en la sierra',
      'Documentos acreditativos que se adjuntan (si procede)',
    ]);
    expect(blocks.every(b => b.multiline && b.heading === 'EXPONEN')).toBe(true);
    for (let i = 1; i < blocks.length; i++) expect(blocks[i].y + blocks[i].h).toBeLessThan(blocks[i - 1].y);
  });

  test('a line ending in «:» that is not bold, or has no room under it, is no block', async () => {
    const labels = (await blanksOf('alquiler-temporada-ficticio.pdf')).map(b => b.label);
    expect(labels.some(l => /^Y de otra parte|^En virtud/.test(l))).toBe(false);
  });
});

describe('cells drawn by other tools', () => {
  test('a table drawn with pdf-lib rectangles and lines: the empty cell right of «Nombre» and the one under «Email»', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([400, 400]);
    const line = (x0, y0, x1, y1) => page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: 0.5, color: rgb(0, 0, 0) });
    // two rows of two cells, 50..350 x 300..340..380, and a lone header cell with an empty cell under it
    page.drawRectangle({ x: 50, y: 340, width: 150, height: 40, color: rgb(0.86, 0.91, 0.96) });
    [380, 340, 300].forEach(y => line(50, y, 350, y));
    [50, 200, 350].forEach(x => line(x, 300, x, 380));
    page.drawText('Nombre', { x: 55, y: 355, size: 10, font });
    page.drawText('Pepa Pérez', { x: 205, y: 315, size: 10, font });
    page.drawText('Nombre', { x: 55, y: 315, size: 10, font });
    page.drawRectangle({ x: 50, y: 160, width: 300, height: 80, borderColor: rgb(0, 0, 0), borderWidth: 0.5 });
    line(50, 200, 350, 200);
    page.drawText('Email', { x: 55, y: 215, size: 10, font });
    const { pages } = await api.openPdf(asFile(new Uint8Array(await doc.save()), 't.pdf'));
    const blanks = await api.findPageBlanks(pages[0]);
    expect(blanks.map(b => [b.kind, b.label])).toEqual([['cell', 'Nombre'], ['cell', 'Email']]);
    const [right, under] = blanks;
    expect(right.x).toBeGreaterThan(200);
    expect(right.y).toBeGreaterThan(340);
    expect(under.y + under.h).toBeLessThan(200);
  });

  test('the rules are pure: cells from lines, and blanks from text and lines', () => {
    const rules = { h: [{ y: 0, x0: 0, x1: 200 }, { y: 20, x0: 0, x1: 200 }], v: [{ x: 0, y0: 0, y1: 20 }, { x: 100, y0: 0, y1: 20 }, { x: 200, y0: 0, y1: 20 }] };
    expect(cellsOf(rules)).toEqual([{ x0: 0, y0: 0, x1: 100, y1: 20 }, { x0: 100, y0: 0, x1: 200, y1: 20 }]);
    const { blanks } = findBlanks({ items: [{ str: 'Teléfono', x: 4, y: 6, w: 40, size: 10 }], rules });
    expect(blanks).toHaveLength(1);
    expect(blanks[0]).toMatchObject({ kind: 'cell', label: 'Teléfono', multiline: false });
    expect(blanks[0].x).toBeGreaterThan(100);
    expect(blanks[0].x + blanks[0].w).toBeLessThan(200);
  });

  test('a page without drawn lines has no cell or box blanks', async () => {
    const { pages } = await api.openPdf(sample('contrato-servicios.pdf'));
    const blanks = (await Promise.all(pages.map(p => api.findPageBlanks(p)))).flat();
    expect(blanks.filter(b => b.kind !== 'block')).toEqual([]);
  });
});
