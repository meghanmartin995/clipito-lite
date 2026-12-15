// @vitest-environment node
import { describe, expect, test, vi, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { MIN_CONFIDENCE, MIN_SHARPNESS, isBlurry, measureSharpness, toPageItems } from './service.js';
import { findSpots } from '../fill/service.js';

// In Node the worker reads the language data from node_modules (copied to one folder) instead of the app origin.
vi.mock('tesseract.js', async () => {
  const actual = await vi.importActual('tesseract.js');
  const { mkdtempSync, copyFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const langPath = mkdtempSync(join(tmpdir(), 'ocr-lang-'));
  for (const l of ['spa', 'eng']) copyFileSync(new URL(`../../node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, import.meta.url), join(langPath, `${l}.traineddata.gz`));
  const createWorker = (langs, mode) => actual.createWorker(langs, mode, { langPath, gzip: true, cachePath: langPath });
  return { ...actual, createWorker };
});

const fixture = name => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url));
const gray = buf => {
  const { data, width, height } = PNG.sync.read(buf);
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  return { data: out, width, height };
};

let recognizeWords;
beforeAll(async () => {
  globalThis.location = { origin: 'http://localhost' };
  ({ recognizeWords } = await import('./recognizer.js'));
});
afterAll(async () => { delete globalThis.location; });

describe('ocr con las fixtures reales', () => {
  test('la foto nítida pasa los dos umbrales', async () => {
    const buf = fixture('formulario-nitido.png');
    const sharpness = measureSharpness(gray(buf));
    const { words, confidence } = await recognizeWords(buf);
    console.log('nitido', { sharpness, confidence, words: words.length });
    expect(sharpness).toBeGreaterThan(MIN_SHARPNESS);
    expect(confidence).toBeGreaterThan(MIN_CONFIDENCE);
    expect(isBlurry({ sharpness, confidence })).toBe(false);
  }, 120000);

  test('la foto borrosa es borrosa', async () => {
    const buf = fixture('formulario-borroso.png');
    const sharpness = measureSharpness(gray(buf));
    let confidence;
    if (sharpness >= MIN_SHARPNESS) ({ confidence } = await recognizeWords(buf));
    console.log('borroso', { sharpness, confidence });
    expect(isBlurry({ sharpness, confidence })).toBe(true);
  }, 120000);

  test('la foto nítida da las etiquetas y findSpots de fill encuentra nombre, DNI/NIE, domicilio, correo y teléfono', async () => {
    const buf = fixture('formulario-nitido.png');
    const { width, height } = gray(buf);
    const scale = 170 / 72;
    const { words } = await recognizeWords(buf);
    const items = toPageItems(words, { scale, rot: 0, w: width / scale, h: height / scale });
    const text = items.map(i => i.str).join(' ').toLowerCase();
    expect(text).toMatch(/gato/);
    for (const label of ['nombre y apellidos', 'dni/nie', 'domicilio', 'correo', 'teléfono']) expect(text, label).toContain(label.split(' ')[0]);
    expect(items.every(i => i.x >= 0 && i.y >= 0 && i.y <= height / scale)).toBe(true);
    const spots = findSpots({ fields: [], text: items, size: { w: width / scale, h: height / scale } });
    // same blanks that Rellenar por mí finds on the original PDF (its text layer); «IBAN para la tasa» is the person's IBAN, and «Fecha:» takes today's date
    expect([...new Set(spots.map(s => s.key))].sort()).toEqual(['address', 'date', 'dni', 'email', 'iban', 'name', 'phone'].sort());
    // «Nombre del gato» is not a detail the person has: no spot sits on its line, so it stays empty
    const cat = items.find(i => /gato/i.test(i.str));
    expect(cat).toBeTruthy();
    expect(spots.some(s => Math.abs(s.y + s.h - cat.y) < 6 && s.x >= cat.x)).toBe(false);
  }, 120000);

  test('con la foto nítida el nombre va a «Nombre y apellidos» y no a «Nombre del gato»', async () => {
    const buf = fixture('formulario-nitido.png');
    const { width, height } = gray(buf);
    const scale = 170 / 72;
    const { words } = await recognizeWords(buf);
    const items = toPageItems(words, { scale, rot: 0, w: width / scale, h: height / scale });
    const label = items.find(i => /nombre y apellidos/i.test(i.str));
    const cat = items.find(i => /nombre del gato/i.test(i.str));
    expect(label, 'etiqueta en un solo elemento').toBeTruthy();
    expect(cat).toBeTruthy();
    const spots = findSpots({ fields: [], text: items, size: { w: width / scale, h: height / scale } });
    const names = spots.filter(s => s.key === 'name');
    expect(names).toHaveLength(1);
    // the blank sits on the label's line and right of its end, as in the PDF (base 683.5, x 156.8); none sits on the cat's line
    expect(Math.abs(names[0].base - 683.5)).toBeLessThan(3);
    expect(Math.abs(names[0].x - 156.8)).toBeLessThan(3);
    expect(spots.some(s => Math.abs(s.y + s.h - cat.y) < 6)).toBe(false);
  }, 120000);
});
