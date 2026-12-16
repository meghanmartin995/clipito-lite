import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { asFile } from '../test-support/fixtures.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let api;
let service;
beforeAll(async () => {
  api = await import('../pdf/index.js');
  service = await import('./service.js');
});

const ALL = ['contrato-servicios.pdf', 'formulario-domiciliacion.pdf', 'funny/alquiler-trastero-gnomos.pdf', 'funny/autorizacion-excursion-jamon.pdf', 'funny/domiciliacion-banco-siesta.pdf', 'funny/licencia-pasear-gato.pdf', 'funny/presupuesto-churreria-web.pdf'];
const DETAILS = { name: 'Ana García López', dni: '12345678Z', address: 'Calle Mayor 1, Madrid', email: 'ana@example.com', phone: '600123123', iban: 'ES9121000418450200051332' };
const DAY = new Date(2026, 11, 15);

/* What Rellenar por mí reads of each page of a sample: { page, items, spots }. */
async function read(name) {
  const { pages } = await api.openPdf(asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name.split('/').pop()));
  const fields = await api.findFormFields(pages[0].src);
  const out = [];
  for (const page of pages) {
    const items = await api.findPageText(page);
    const { w, h } = api.pageGeometry(page);
    out.push({ page, items, spots: service.findSpots({ fields: fields.filter(f => f.n === page.n), text: items, size: { w, h }, measure: api.textWidth }) });
  }
  return out;
}
const datesOf = pages => pages.flatMap(p => service.fillSpots(p.spots, DETAILS, [], DAY).filter(f => f.key === 'date'));

describe('the date in the sample PDFs', () => {
  test('Rellenar por mí dates every sample', async () => {
    const want = {
      'contrato-servicios.pdf': ['15', 'diciembre'], 'funny/alquiler-trastero-gnomos.pdf': ['15', 'diciembre'], 'funny/presupuesto-churreria-web.pdf': ['15', 'diciembre'],
      'funny/autorizacion-excursion-jamon.pdf': ['15', '12'],
      'formulario-domiciliacion.pdf': ['15/12/2026'], 'funny/domiciliacion-banco-siesta.pdf': ['15/12/2026'], 'funny/licencia-pasear-gato.pdf': ['15/12/2026'],
    };
    for (const name of ALL) expect(datesOf(await read(name)).map(f => f.value), name).toEqual(want[name]);
  });

  test('the day and the month sit on their blanks, measured with the font of the page', async () => {
    for (const name of ['contrato-servicios.pdf', 'funny/alquiler-trastero-gnomos.pdf', 'funny/presupuesto-churreria-web.pdf', 'funny/autorizacion-excursion-jamon.pdf']) {
      const pages = await read(name);
      const { items } = pages.find(p => p.spots.some(s => s.key === 'date'));
      const line = items.find(it => /_{3,}\s*(de|\/)\s*_{3,}/.test(it.str));
      const blanks = [...line.str.matchAll(/_{3,}/g)].map(m => line.x + api.textWidth(line.str.slice(0, m.index), line.size));
      const spots = pages.flatMap(p => p.spots).filter(s => s.key === 'date');
      spots.forEach((s, i) => {
        expect(Math.abs(s.x - blanks[i]), `${name} ${s.part}`).toBeLessThanOrEqual(1);
        expect(s.base, name).toBe(line.y);
      });
    }
  });

  test('the day and the month of the demo documents sit on the baseline of their underscores, not under them (#190)', async () => {
    for (const name of ['demo/01-contrato-alquiler-habitacion.pdf', 'demo/02-autorizacion-excursion.pdf', 'demo/03-presupuesto-mural.pdf']) {
      const pages = await read(name);
      const { items } = pages.find(p => p.spots.some(s => s.key === 'date'));
      const line = items.find(it => /_{3,}\s*(de|\/)\s*_{3,}/.test(it.str));
      const spots = pages.flatMap(p => p.spots).filter(s => s.key === 'date');
      expect(spots.map(s => s.part), name).toEqual(['day', 'month']);
      for (const s of spots) {
        expect(Math.abs(s.base - line.y), `${name} ${s.part}`).toBeLessThanOrEqual(0.5);
        // the box the value is drawn in: from just under the baseline up to one size above it, so the value sits on the line
        expect(s.y, name).toBeCloseTo(line.y - 0.2 * s.size, 1);
        expect(s.y + s.h, name).toBeCloseTo(line.y + s.size, 1);
        const fitted = service.fitFill({ ...s, value: service.dateValue(s, DAY) }, api.textWidth);
        expect(service.linesBox(fitted).y, name).toBeCloseTo(s.y, 1);
      }
    }
  });

  test('a date field gets the date and no blank of the page goes over a field', async () => {
    for (const name of ['formulario-domiciliacion.pdf', 'funny/domiciliacion-banco-siesta.pdf', 'funny/licencia-pasear-gato.pdf']) {
      const [{ spots }] = await read(name);
      expect(spots.find(s => s.key === 'date'), name).toMatchObject({ kind: 'field', name: 'fecha' });
      expect(spots.filter(s => s.kind === 'gap'), name).toEqual([]);
    }
  });

  test('the school trip prints 2026 in its date blank, and the rest of its text is as before', async () => {
    const [{ items }] = await read('funny/autorizacion-excursion-jamon.pdf');
    const text = items.map(it => it.str).join('\n');
    expect(text).toContain('Fecha: ____ / ____ / 2026');
    expect(text).not.toContain('/ 2027');
    expect(text).toContain('Fecha: viernes 22 de enero de 2027.');
    expect(text).toContain('Firma del padre, madre o tutor:');
  });

  test('the six details still fill as before, and no box of the cat licence is ticked', async () => {
    const want = {
      'contrato-servicios.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'], 'formulario-domiciliacion.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'],
      'funny/alquiler-trastero-gnomos.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'], 'funny/autorizacion-excursion-jamon.pdf': ['name', 'dni', 'address', 'email', 'phone'],
      'funny/domiciliacion-banco-siesta.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'], 'funny/licencia-pasear-gato.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'],
      'funny/presupuesto-churreria-web.pdf': ['name', 'dni', 'address', 'email', 'phone', 'iban'],
    };
    for (const name of ALL) {
      const pages = await read(name);
      const fills = pages.flatMap(p => service.fillSpots(p.spots, DETAILS, [], DAY));
      expect(fills.filter(f => f.key !== 'date').map(f => f.key), name).toEqual(want[name]);
      expect(fills.every(f => f.value), name).toBe(true);
      expect(fills.some(f => f.key === 'check'), name).toBe(false);
    }
  });
});

describe('a 146-character address in the samples with underscore blanks', () => {
  const LONG = 'Calle de la Reina Mercedes de las Nieves y del Valle de los Gnomos Encantados número 123, bloque 4, escalera B, piso 5º puerta C, 47008 Valladolid';

  test('fits whole, at 5 pt or more, and its lines cover no other text of the page', async () => {
    expect(LONG).toHaveLength(146);
    for (const name of ['funny/alquiler-trastero-gnomos.pdf', 'funny/autorizacion-excursion-jamon.pdf', 'funny/presupuesto-churreria-web.pdf']) {
      const [{ items, spots }] = await read(name);
      const spot = spots.find(s => s.key === 'address');
      const fitted = service.fitFill({ ...spot, value: LONG }, api.textWidth);
      expect(fitted.cut, name).toBe(false);
      expect(fitted.size, name).toBeGreaterThanOrEqual(service.MIN_FILL_SIZE);
      expect(fitted.lines.join(' '), name).toBe(LONG);
      const others = items.filter(it => it.str.trim() && Math.abs(it.y - spot.base) > 0.5 * spot.size).map(service.itemBox);
      fitted.lines.forEach((line, i) => {
        const y = spot.base + fitted.lift - i * service.LINE_GAP * fitted.size;
        const box = { x: spot.x + 1, y: y - 0.2 * fitted.size, w: api.textWidth(line, fitted.size), h: 1.2 * fitted.size };
        expect(box.w, `${name} line ${i}`).toBeLessThanOrEqual(spot.w);
        for (const o of others) {
          const hit = box.x < o.x + o.w && o.x < box.x + box.w && box.y < o.y + o.h && o.y < box.y + box.h;
          expect(hit, `${name} line ${i}`).toBe(false);
        }
      });
    }
  });
});

describe('the values of «label ____» blanks', () => {
  const BLANKS = ['demo/01-contrato-alquiler-habitacion.pdf', 'demo/02-autorizacion-excursion.pdf', 'demo/03-presupuesto-mural.pdf', 'contrato-servicios.pdf', 'funny/alquiler-trastero-gnomos.pdf'];

  test('sit on the line of their label, over the underscores, not below it', async () => {
    let checked = 0;
    for (const name of BLANKS) {
      for (const { items, spots } of await read(name)) {
        for (const s of spots.filter(s => s.kind === 'gap' && s.key !== 'check' && s.key !== 'date')) {
          const label = items.filter(it => /_{2,}/.test(it.str) && it.x < s.x + 1 && it.x + it.w > s.x)
            .sort((a, b) => Math.abs(a.y - s.base) - Math.abs(b.y - s.base))[0];
          if (!label) continue;
          const mid = s.y + s.h / 2;
          expect(Math.abs(mid - label.y), `${name} ${s.key}`).toBeLessThanOrEqual(0.5 * s.size);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });
});
