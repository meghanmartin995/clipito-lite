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
beforeEach(async () => {
  vi.resetModules();
  api = await import('../pdf/index.js');
  ({ chooseSpot } = await import('./spots.js'));
});

const open = async name => (await api.openPdf(asFile(new Uint8Array(readFileSync(`../docs/samples/${name}`)), name))).pages;

describe('the sample contract', () => {
  test('without details the site is the professional\'s', async () => {
    const found = await api.findSignSpots(await open('contrato-servicios.pdf'));
    expect(chooseSpot(found, {}).spot.label).toBe('Fdo. El profesional');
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
