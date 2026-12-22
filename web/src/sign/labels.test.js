import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { asFile, makePdf } from '../test-support/fixtures.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let api;
let spots;
beforeEach(async () => {
  vi.resetModules();
  api = await import('../pdf/index.js');
  spots = await import('./spots.js');
});

const A4 = [595, 842];
const RULE = '______________________';
/* A one-page A4 PDF with these lines ([text, x, y from the bottom]) and what findSignSpots reads of it. */
const found = async lines => {
  const bytes = await makePdf({ pages: 1, size: A4, lines: lines.map(([text, x, y]) => ({ text, x, y, size: 11 })) });
  return api.findSignSpots((await api.openPdf(asFile(bytes, 'a.pdf'))).pages);
};
const touches = (box, l) => l.x < box.x1 && l.x1 > box.x0 && l.y0 < box.y1 && l.y1 > box.y0;

/* Each label as a document puts it, in Spanish and English: with its line under, above, on its row, or alone. */
const SITES = [
  ['Firmado:', [['Firmado:', 60, 300], [RULE, 60, 270]]],
  ['Conforme:', [['Conforme:', 60, 300], [RULE, 60, 270]]],
  ['Signature: ______________', [['Signature: ______________', 60, 300]]],
  ['Signed:', [['Signed:', 60, 300]]],
  ['Signed by the Customer', [['Signed by the Customer', 60, 300], [RULE, 60, 270]]],
  ['Signature of the Tenant', [['Signature of the Tenant', 60, 300], [RULE, 60, 270]]],
  ['Firmado por el cliente', [['Firmado por el cliente', 60, 300], [RULE, 60, 270]]],
  ['Conforme, el arrendatario', [['Conforme, el arrendatario', 60, 300], [RULE, 60, 270]]],
  ['El arrendatario', [[RULE, 60, 300], ['El arrendatario', 60, 285]]],
  ['La persona solicitante', [['La persona solicitante', 60, 330], [RULE, 60, 285]]],
  ['El cliente: ______________', [['El cliente: ______________', 60, 300]]],
  ['The Tenant', [[RULE, 60, 300], ['The Tenant', 60, 285]]],
  ['Padre, madre o tutor', [[RULE, 60, 300], ['Padre, madre o tutor', 60, 285]]],
  ["Tenant's Signature", [[RULE, 60, 300], ["Tenant's Signature", 60, 285]]],
  ['Landlord Signature', [[RULE, 60, 300], ['Landlord Signature', 60, 285]]],
];

describe('the new signature labels', () => {
  test('each new label is a site that fits its line', async () => {
    for (const [label, lines] of SITES) {
      const f = await found([['Lo que firmo está arriba.', 60, 500], ...lines]);
      const all = spots.allSpots(f);
      expect(all.map(s => s.label), label).toEqual([label]);
      const [spot] = all;
      expect(spots.chooseSpot({ spots: all, lines: f.lines }, {}).spot, label).toBe(spot);
      const rule = spots.findRule(spot, f.lines);
      for (const w of [20, 45]) {
        const nat = { w, h: spot.h / spot.s };
        const fit = spots.fitToLine(spot, f.lines, nat);
        const box = { x0: fit.x - nat.w * fit.s / 2, x1: fit.x + nat.w * fit.s / 2, y0: fit.y - nat.h * fit.s / 2, y1: fit.y + nat.h * fit.s / 2 };
        expect(box.x0, label).toBeGreaterThanOrEqual(0);
        expect(box.x1, label).toBeLessThanOrEqual(100);
        if (rule) {
          expect(nat.w * fit.s, label).toBeLessThanOrEqual(rule.x1 - rule.x + 1e-9);
          expect(Math.abs(fit.x - (rule.x + rule.x1) / 2), label).toBeLessThanOrEqual(1);
        }
        const hit = f.lines.find(l => l !== rule?.line && touches(box, l));
        expect(hit, `${label} at ${w}% over ${hit?.text}`).toBeUndefined();
      }
    }
  });

  /* The Florida Bar lease (22 Dec): «Landlord's Signature» and «Tenant’s Signature» under their lines, a Date line beside each and a
     «Real Estate Licensee» line on the page before; Firmar found no site and the signature went where the person clicked. */
  test("«Landlord's Signature» and «Tenant’s Signature» are the parties' sites; a licensee's line and a role inside a sentence are none", async () => {
    const f = await found([
      ['below will be paid the commission set forth in this paragraph by', 60, 664], ['Landlord', 395, 664], ['Tenant for procuring a', 450, 664],
      ['____________________', 60, 640], ['Real Estate Licensee', 60, 628], ['____________________', 330, 640], ['Real Estate Licensee', 330, 628],
      [RULE, 60, 420], ['____________', 330, 420], ["Landlord's Signature", 60, 408], ['Date', 330, 408],
      [RULE, 60, 360], ['____________', 330, 360], ['Tenant’s Signature', 60, 348], ['Date', 330, 348],
    ]);
    const all = spots.allSpots(f);
    expect(all.map(s => s.label)).toEqual(["Landlord's Signature", 'Tenant’s Signature']);
    const choice = spots.chooseSpot({ spots: all, lines: f.lines }, {});
    expect(choice.roles.map(r => r.role)).toEqual(['landlord', 'tenant']);
  });

  test('a role named under its line signs on that line, above it', async () => {
    const f = await found([[RULE, 60, 300], ['El arrendatario', 60, 285]]);
    const [spot] = spots.allSpots(f);
    const rule = spots.findRule(spot, f.lines);
    expect(rule.line.text).toBe(RULE);
    const fit = spots.fitToLine(spot, f.lines, { w: 20, h: 6.4 });
    expect(fit.y).toBeLessThan(rule.y0);
  });

  test('roles stacked under their lines each take the line right above them', async () => {
    const f = await found([[RULE, 60, 400], ['El arrendador', 60, 385], [RULE, 60, 330], ['El arrendatario', 60, 315]]);
    const all = spots.allSpots(f);
    expect(all.map(s => s.label)).toEqual(['El arrendador', 'El arrendatario']);
    const [a, b] = all.map(s => spots.findRule(s, f.lines).line);
    expect(a).not.toBe(b);
    expect(a.y).toBeLessThan(all[0].box.y0);
    expect(b.y).toBeLessThan(all[1].box.y0);
    expect(b.y).toBeGreaterThan(all[0].box.y1);
  });

  test('sentences and headings are no sites', async () => {
    const f = await found([
      ['Conforme a lo dispuesto en el artículo 5 de la ley.', 60, 700],
      ['Signed this ____ day of __________, 2026', 60, 670],
      ['Firmado el presente contrato en Madrid.', 60, 640],
      ['EL ARRENDATARIO', 60, 600],
      ['Nombre: ______________', 60, 585],
      ['La persona solicitante declara que el gato ha dado su consentimiento.', 60, 560],
      ['Firmado en Madrid', 60, 530],
      ['El cliente', 60, 500],
    ]);
    expect(spots.findMoreSpots(f.lines, f.spots)).toEqual([]);
  });

  test('CB-01: a role under the line of a Fdo. site is that site, not a second one', async () => {
    const f = await found([['Fdo.', 60, 330], [RULE, 60, 300], ['El arrendatario', 60, 285]]);
    expect(f.spots.map(s => s.label)).toEqual(['Fdo.']);
    expect(spots.allSpots(f).map(s => s.label)).toEqual(['Fdo.']);
  });
});

describe('the parties to ask about with the new labels', () => {
  const twoColumns = (a, b) => found([
    ['De una parte, EL ARRENDADOR: Trasteros Ordóñez, S.L., con CIF B12345674.', 40, 700],
    ['De otra parte, EL ARRENDATARIO:', 40, 670],
    ['Nombre: ______________________', 40, 650],
    [RULE, 60, 300], [RULE, 330, 300], [a, 60, 285], [b, 330, 285],
  ]);

  test('bare roles: it asks with the roles, in Spanish and English', async () => {
    for (const [a, b, want] of [['El arrendador', 'El arrendatario', ['arrendador', 'arrendatario']], ['The Landlord', 'The Tenant', ['landlord', 'tenant']], ['La persona solicitante', 'El colegio', ['persona solicitante', 'colegio']]]) {
      const f = await twoColumns(a, b);
      const all = spots.allSpots(f);
      expect(all.map(s => s.label), a).toEqual([a, b]);
      const choice = spots.chooseSpot({ spots: all, lines: f.lines }, {});
      expect(choice.spot, a).toBeUndefined();
      expect(choice.roles.map(r => r.name), a).toEqual(want);
    }
  });

  test('details in the document still decide without asking', async () => {
    const f = await twoColumns('El arrendador', 'El arrendatario');
    const all = spots.allSpots(f);
    expect(spots.chooseSpot({ spots: all, lines: f.lines }, { name: '', dni: 'B12345674' }).spot?.label).toBe('El arrendador');
  });

  test('Signed by labels ask the same way', async () => {
    const f = await found([[RULE, 60, 320], [RULE, 330, 320], ['Signed by the Company', 60, 300], ['Signed by the Customer', 330, 300]]);
    const all = spots.allSpots(f);
    expect(all).toHaveLength(2);
    expect(spots.chooseSpot({ spots: all, lines: f.lines }, {}).roles.map(r => r.name)).toEqual(['company', 'customer']);
  });
});

describe('the sample PDFs', () => {
  const ALL = ['contrato-servicios.pdf', 'formulario-domiciliacion.pdf', 'funny/alquiler-trastero-gnomos.pdf', 'funny/autorizacion-excursion-jamon.pdf', 'funny/domiciliacion-banco-siesta.pdf', 'funny/licencia-pasear-gato.pdf', 'funny/presupuesto-churreria-web.pdf'];

  test('the samples get no extra sites', async () => {
    for (const name of ALL) {
      const f = await api.findSignSpots((await api.openPdf(asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name))).pages);
      expect(spots.findMoreSpots(f.lines, f.spots), name).toEqual([]);
      expect(spots.allSpots(f), name).toEqual(f.spots);
    }
  });
});
