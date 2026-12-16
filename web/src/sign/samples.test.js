import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync, readdirSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { asFile } from '../test-support/fixtures.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

let api;
let chooseSpot;
let findRule;
let fitToLine;
let partyAreas;
let partyAt;
let partiesOf;
beforeEach(async () => {
  vi.resetModules();
  api = await import('../pdf/index.js');
  ({ chooseSpot, findRule, fitToLine, partyAreas, partyAt, partiesOf } = await import('./spots.js'));
});

const open = async name => (await api.openPdf(asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name))).pages;

describe('the sample contract', () => {
  test('without details it asks: cliente or profesional', async () => {
    // the client is already written in the contract and the professional has blanks; that does not decide
    const found = await api.findSignSpots(await open('contrato-servicios.pdf'));
    const choice = chooseSpot(found, {});
    expect(choice.spot).toBeUndefined();
    expect(choice.roles.map(r => r.name)).toEqual(['cliente', 'profesional']);
  });

  test('the client\'s DNI picks the client', async () => {
    const found = await api.findSignSpots(await open('contrato-servicios.pdf'));
    expect(chooseSpot(found, { name: '', dni: '12345678Z' }).spot.label).toBe('Fdo. El cliente');
  });
});

const boxOf = s => (s.align === 'start' ? { x0: s.x, x1: s.x + s.w } : { x0: s.x - s.w / 2, x1: s.x + s.w / 2 });

describe('where the signature goes in the sample PDFs', () => {
  const files = ['', 'funny/'].flatMap(dir => readdirSync(`../docs/samples/${dir}`).filter(f => f.endsWith('.pdf')).map(f => `${dir}${f}`));

  test('no signature box touches a line of text, and each fits its page and the column of its label', async () => {
    let checked = 0;
    for (const name of files) {
      const found = await api.findSignSpots(await open(name));
      for (const s of found.spots.filter(x => x.kind === 'label')) {
        checked++;
        const b = boxOf(s);
        const y0 = s.y - s.h / 2;
        const y1 = s.y + s.h / 2;
        expect(b.x0, name).toBeGreaterThanOrEqual(0);
        expect(b.x1, name).toBeLessThanOrEqual(100);
        expect(y0, name).toBeGreaterThanOrEqual(0);
        expect(y1, name).toBeLessThanOrEqual(100);
        expect(s.s).toBeGreaterThanOrEqual(0.5);
        expect(s.s).toBeLessThanOrEqual(1);
        const others = found.lines.filter(l => l.page === s.page && l.text !== s.label);
        const hit = others.find(l => l.x < b.x1 && l.x1 > b.x0 && l.y0 < y1 && l.y1 > y0);
        expect(hit, `${name}: ${s.label} over ${hit?.text}`).toBeUndefined();
        if (!s.align) expect(Math.abs(s.x - (s.box.x0 + s.box.x1) / 2), name).toBeLessThan(15);
      }
    }
    expect(checked).toBe(14);
  });

  test('the storage-unit contract puts the tenant between the label and its line, smaller than full size', async () => {
    const found = await api.findSignSpots(await open('funny/alquiler-trastero-gnomos.pdf'));
    const spot = found.spots.find(s => s.label === 'Fdo. El arrendatario');
    const rule = found.lines.find(l => l.page === spot.page && /^_{3,}$/.test(l.text) && l.y0 > spot.box.y1 && l.x < spot.x && l.x1 > spot.x);
    expect(spot.s).toBeLessThan(1);
    expect(spot.y - spot.h / 2).toBeGreaterThan(spot.box.y1);
    expect(spot.y + spot.h / 2).toBeLessThan(rule.y0);
    expect(spot.x).toBeGreaterThan(50);
  });

  test('the churreria quote puts each party between its label and its line, in its column', async () => {
    const found = await api.findSignSpots(await open('funny/presupuesto-churreria-web.pdf'));
    const [client, pro] = ['Fdo. El cliente', 'Fdo. El profesional'].map(t => found.spots.find(s => s.label === t));
    expect(client.x).toBeLessThan(50);
    expect(pro.x).toBeGreaterThan(50);
    for (const s of [client, pro]) {
      const rule = found.lines.find(l => l.page === s.page && /^_{3,}$/.test(l.text) && l.y0 > s.box.y1 && l.x < s.x && l.x1 > s.x);
      expect(s.y - s.h / 2).toBeGreaterThan(s.box.y1);
      expect(s.y + s.h / 2).toBeLessThan(rule.y0);
    }
  });
});

const ALL = ['contrato-servicios.pdf', 'formulario-domiciliacion.pdf', 'funny/alquiler-trastero-gnomos.pdf', 'funny/autorizacion-excursion-jamon.pdf', 'funny/domiciliacion-banco-siesta.pdf', 'funny/licencia-pasear-gato.pdf', 'funny/presupuesto-churreria-web.pdf'];
// the party whose blanks are still open: the other party is already written in the document
const TWO_PARTIES = { 'contrato-servicios.pdf': 'Fdo. El profesional', 'funny/presupuesto-churreria-web.pdf': 'Fdo. El profesional', 'funny/alquiler-trastero-gnomos.pdf': 'Fdo. El arrendatario' };
// the DNI written for the other party in each two-party sample
// the roles each two-party sample asks about, in reading order
const ROLES = { 'contrato-servicios.pdf': ['cliente', 'profesional'], 'funny/presupuesto-churreria-web.pdf': ['cliente', 'profesional'], 'funny/alquiler-trastero-gnomos.pdf': ['arrendadora', 'arrendatario'] };
const OTHER_DNI = { 'contrato-servicios.pdf': '12345678Z', 'funny/presupuesto-churreria-web.pdf': '87654321X', 'funny/alquiler-trastero-gnomos.pdf': '12345678Z' };
const ONE_SITE = { 'formulario-domiciliacion.pdf': 'Firma del titular:', 'funny/autorizacion-excursion-jamon.pdf': 'Firma del padre, madre o tutor:', 'funny/domiciliacion-banco-siesta.pdf': 'Firma del deudor:', 'funny/licencia-pasear-gato.pdf': 'Firma de la persona solicitante:' };
const found = async name => api.findSignSpots(await open(name));

/* What Rellenar por mí leaves: the name and the DNI over the blanks of the party that has them. */
const filledIn = (f, details) => f.lines.filter(l => /^(Nombre|DNI\/NIE):\s*_{3,}/.test(l.text))
  .map(l => ({ ...l, x: l.x + 10, x1: l.x + 25, text: /^Nombre/.test(l.text) ? details.name : details.dni, added: true }));

describe('the side of the person who signs', () => {
  test('without details, each two-party sample asks with its roles and each one-site sample signs there', async () => {
    for (const [name, roles] of Object.entries(ROLES)) {
      const f = await found(name);
      expect(f.spots, name).toHaveLength(2);
      const choice = chooseSpot(f, {});
      expect(choice.spot, name).toBeUndefined();
      expect(choice.roles.map(r => r.name), name).toEqual(roles);
    }
    for (const [name, label] of Object.entries(ONE_SITE)) {
      const f = await found(name);
      expect(f.spots.map(s => s.label), name).toEqual([label]);
      expect(chooseSpot(f, {}).spot?.label, name).toBe(label);
    }
  });

  test('after filling, the two-party samples still ask: what Rellenar por mí wrote does not decide', async () => {
    const details = { name: 'Ana García López', dni: '00000000T' };
    for (const [name, roles] of Object.entries(ROLES)) {
      const f = await found(name);
      const added = filledIn(f, details);
      expect(added, name).toHaveLength(2);
      expect(chooseSpot({ spots: f.spots, lines: [...f.lines, ...added] }, details).roles?.map(r => r.name), name).toEqual(roles);
    }
  });

  test('a DNI printed for the other party decides that party, even after its blanks were filled on this side', async () => {
    for (const name of Object.keys(TWO_PARTIES)) {
      const f = await found(name);
      const details = { name: 'Laura Martín Ruiz', dni: OTHER_DNI[name] };
      expect(f.lines.some(l => !l.added && l.text.includes(OTHER_DNI[name])), name).toBe(true);
      expect(chooseSpot({ spots: f.spots, lines: [...f.lines, ...filledIn(f, details)] }, details).spot?.label, name).not.toBe(TWO_PARTIES[name]);
    }
  });

  test('the blanks of each two-party sample are in the area of the party whose blanks are still open', async () => {
    for (const [name, label] of Object.entries(TWO_PARTIES)) {
      const f = await found(name);
      const areas = partyAreas(f);
      const open = f.spots.find(s => s.label === label);
      const role = partiesOf(f.spots).find(r => r.spots.includes(open)).role;
      const blanks = f.lines.filter(l => /^(Nombre|DNI\/NIE):\s*_{3,}/.test(l.text));
      expect(blanks.length, name).toBeGreaterThan(0);
      for (const l of blanks) expect(partyAt(areas, l), `${name}: ${l.text}`).toBe(role);
      const date = f.lines.find(l => /a _+ de _+ de/.test(l.text));
      if (date) expect(partyAt(areas, date), name).toBe('');
    }
  });

  test('the DNI of the contract\'s own text still wins over the role', async () => {
    const f = await found('contrato-servicios.pdf');
    expect(chooseSpot(f, { name: '', dni: '12345678Z' }).spot.label).toBe('Fdo. El cliente');
    const g = await found('funny/presupuesto-churreria-web.pdf');
    expect(chooseSpot(g, { name: '', dni: '87654321X' }).spot.label).toBe('Fdo. El cliente');
    expect(chooseSpot(g, { name: 'Agapito Churruca Masa', dni: '' }).spot.label).toBe('Fdo. El cliente');
  });
});

const ruleOf = (spot, lines) => lines
  .filter(l => l.page === spot.page && /^_{3,}$/.test(l.text) && l.y0 >= spot.box.y1 && l.y0 - spot.box.y1 <= 12 && l.x < spot.box.x1 && l.x1 > spot.box.x0)
  .sort((a, b) => a.y0 - b.y0)[0];
const touches = (box, l) => l.x < box.x1 && l.x1 > box.x0 && l.y0 < box.y1 && l.y1 > box.y0;
const boxOfFit = (f, nat) => ({ x0: f.x - nat.w * f.s / 2, x1: f.x + nat.w * f.s / 2, y0: f.y - nat.h * f.s / 2, y1: f.y + nat.h * f.s / 2 });

describe('the signature on its line', () => {
  test('the signature fits and is centred on its line', async () => {
    let withLine = 0;
    for (const name of ALL) {
      const f = await found(name);
      for (const spot of f.spots) {
        const rule = ruleOf(spot, f.lines);
        if (!rule) continue;
        withLine++;
        for (const w of [20, 45]) {
          const nat = { w, h: spot.h / spot.s };
          const fit = fitToLine(spot, f.lines, nat);
          const where = `${name}: ${spot.label} at ${w}%`;
          expect(fit.page, where).toBe(spot.page);
          expect(nat.w * fit.s, where).toBeLessThanOrEqual(rule.x1 - rule.x);
          expect(Math.abs(fit.x - (rule.x + rule.x1) / 2), where).toBeLessThanOrEqual(1);
          const box = boxOfFit(fit, nat);
          expect(box.y1, where).toBeGreaterThanOrEqual(rule.y0 - 0.5);
          expect(box.y1, where).toBeLessThanOrEqual(rule.y1 + nat.h * fit.s / 2 + 1e-9);
          const hit = f.lines.find(l => l.page === spot.page && l.text !== rule.text && touches(box, l) && !(l.x === rule.x && l.y0 === rule.y0));
          expect(hit, `${where} over ${hit?.text}`).toBeUndefined();
        }
      }
    }
    expect(withLine).toBe(7);
  });

  test('the same site and line, as the production code finds them, agree with the lines of the page', async () => {
    for (const name of ALL) {
      const f = await found(name);
      for (const spot of f.spots) {
        const rule = ruleOf(spot, f.lines);
        const own = findRule(spot, f.lines);
        if (rule) expect(own.line, name).toBe(rule);
        else expect(own, `${name}: ${spot.label}`).toBeNull();
      }
    }
  });

  test('without a line the signature stays in the room of its site', async () => {
    for (const name of ['formulario-domiciliacion.pdf', 'funny/domiciliacion-banco-siesta.pdf', 'funny/licencia-pasear-gato.pdf']) {
      const f = await found(name);
      const [spot] = f.spots;
      expect(ruleOf(spot, f.lines), name).toBeUndefined();
      const nat = { w: 45, h: spot.h / spot.s };
      const fit = fitToLine(spot, f.lines, nat);
      const box = boxOfFit(fit, nat);
      expect(box.x0, name).toBeGreaterThanOrEqual(spot.box.x1);
      expect(box.x1, name).toBeLessThanOrEqual(98 + 1e-9);
      expect(fit.page, name).toBe(spot.page);
      const hit = f.lines.find(l => l.page === spot.page && l.text !== spot.label && touches(box, l));
      expect(hit, `${name} over ${hit?.text}`).toBeUndefined();
    }
  });

  test('the school trip signature is centred on the line under its label', async () => {
    const f = await found('funny/autorizacion-excursion-jamon.pdf');
    const [spot] = f.spots;
    const rule = ruleOf(spot, f.lines);
    expect(rule).toBeDefined();
    for (const w of [20, 45]) {
      const fit = fitToLine(spot, f.lines, { w, h: spot.h / spot.s });
      expect(Math.abs(fit.x - (rule.x + rule.x1) / 2)).toBeLessThanOrEqual(1);
      expect(fit.x).toBeLessThan(spot.x);
    }
  });
});
