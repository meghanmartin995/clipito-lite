import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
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
