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
let findDateSites;
let chooseDateSite;
let dateItems;
beforeEach(async () => {
  vi.resetModules();
  api = await import('../pdf/index.js');
  ({ chooseSpot, findRule, fitToLine, findDateSites, chooseDateSite, dateItems } = await import('./spots.js'));
});

const open = async name => (await api.openPdf(asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name))).pages;

describe('the sample contract', () => {
  test('without details the site is the professional\'s', async () => {
    // the client receives the contract: the role words pick "Fdo. El cliente"
    const found = await api.findSignSpots(await open('contrato-servicios.pdf'));
    expect(chooseSpot(found, {}).spot.label).toBe('Fdo. El cliente');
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
    expect(checked).toBe(10);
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
const TWO_PARTIES = { 'contrato-servicios.pdf': 'Fdo. El cliente', 'funny/presupuesto-churreria-web.pdf': 'Fdo. El cliente', 'funny/alquiler-trastero-gnomos.pdf': 'Fdo. El arrendatario' };
const ONE_SITE = { 'formulario-domiciliacion.pdf': 'Firma del titular:', 'funny/autorizacion-excursion-jamon.pdf': 'Firma del padre, madre o tutor:', 'funny/domiciliacion-banco-siesta.pdf': 'Firma del deudor:', 'funny/licencia-pasear-gato.pdf': 'Firma de la persona solicitante:' };
const found = async name => api.findSignSpots(await open(name));

describe('the recipient\'s side', () => {
  test('each sample signs on the recipient\'s side without details', async () => {
    for (const [name, label] of Object.entries(TWO_PARTIES)) {
      const f = await found(name);
      expect(f.spots, name).toHaveLength(2);
      expect(chooseSpot(f, {}).spot?.label, name).toBe(label);
    }
    for (const [name, label] of Object.entries(ONE_SITE)) {
      const f = await found(name);
      expect(f.spots.map(s => s.label), name).toEqual([label]);
      expect(chooseSpot(f, {}).spot?.label, name).toBe(label);
    }
  });

  test('after filling, the two-party samples still sign on the recipient\'s side', async () => {
    const details = { name: 'Ana García López', dni: '00000000T' };
    for (const name of Object.keys(TWO_PARTIES)) {
      const f = await found(name);
      // what Rellenar por mí leaves: the name and the DNI over the blanks of the party that has them
      const added = f.lines.filter(l => /^(Nombre|DNI\/NIE):\s*_{3,}/.test(l.text))
        .map(l => ({ ...l, x: l.x + 10, x1: l.x + 25, text: /^Nombre/.test(l.text) ? details.name : details.dni, added: true }));
      expect(added, name).toHaveLength(2);
      expect(chooseSpot({ spots: f.spots, lines: [...f.lines, ...added] }, details).spot?.label, name).toBe(TWO_PARTIES[name]);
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
          // the scale is rounded to two decimals, so the width may pass the line by a few hundredths of a percent
          expect(nat.w * fit.s, where).toBeLessThanOrEqual(rule.x1 - rule.x + 0.1);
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

const EM = 2.15; // % of the page width of one em of added text, as items.js draws it
const TODAY = new Date(2026, 11, 15);
const blanksOf = l => [...l.text.matchAll(/_+/g)].map(m => l.x + (l.x1 - l.x) * (m.index + m[0].length / 2) / l.text.length);

describe('the date in its blank', () => {
  test('the date goes to the day and month blanks of the contracts', async () => {
    for (const name of Object.keys(TWO_PARTIES)) {
      const f = await found(name);
      const line = f.lines.find(l => /\ba _+ de _+ de 2026/.test(l.text));
      const [dayX, monthX] = blanksOf(line);
      const spot = chooseSpot(f, {}).spot;
      for (const ask of [{ page: 0 }, {}, { spot }]) {
        const site = chooseDateSite(findDateSites(f.lines), ask);
        expect(site.page, name).toBe(line.page);
        const items = dateItems(site, TODAY);
        expect(items.map(i => i.text), name).toEqual(['15', 'diciembre']);
        expect(Math.abs(items[0].x - dayX), name).toBeLessThanOrEqual(2);
        expect(Math.abs(items[1].x - monthX), name).toBeLessThanOrEqual(2);
        expect(items.every(i => i.y >= line.y0 - 1 && i.y <= line.y1), name).toBe(true);
      }
    }
  });

  test('the date goes to the Fecha blank of the forms', async () => {
    const trip = await found('funny/autorizacion-excursion-jamon.pdf');
    const line = trip.lines.find(l => /^Fecha:\s*_+\s*\/\s*_+\s*\/ 2027/.test(l.text));
    const [dayX, monthX] = blanksOf(line);
    const items = dateItems(chooseDateSite(findDateSites(trip.lines), {}), TODAY);
    expect(items.map(i => i.text)).toEqual(['15', '12']);
    expect(Math.abs(items[0].x - dayX)).toBeLessThanOrEqual(2);
    expect(Math.abs(items[1].x - monthX)).toBeLessThanOrEqual(2);

    const wide = 2.15 * Math.max(8, '15 de diciembre de 2026'.length * 0.55);
    for (const [name, text] of [['formulario-domiciliacion.pdf', /^Fecha:$/], ['funny/domiciliacion-banco-siesta.pdf', /fecha:$/i], ['funny/licencia-pasear-gato.pdf', /fecha:$/i]]) {
      const f = await found(name);
      const label = f.lines.find(l => text.test(l.text));
      expect(label, name).toBeDefined();
      const [item, ...rest] = dateItems(chooseDateSite(findDateSites(f.lines), {}), TODAY, '15 de diciembre de 2026');
      expect(rest, name).toEqual([]);
      expect(item.t, name).toBe('date');
      const box = { x0: item.x - wide / 2, x1: item.x + wide / 2, y0: item.y - 1, y1: item.y + 1 };
      expect(box.x0, name).toBeGreaterThanOrEqual(label.x1);
      expect(box.x1, name).toBeLessThanOrEqual(99);
      expect(Math.abs(item.y - label.y), name).toBeLessThanOrEqual(1);
      const hit = f.lines.find(l => l.page === label.page && l !== label && touches(box, l));
      expect(hit, `${name} over ${hit?.text}`).toBeUndefined();
    }
  });

  test('every sample has a date blank', async () => {
    for (const name of ALL) expect(findDateSites((await found(name)).lines).length, name).toBeGreaterThan(0);
  });
});
