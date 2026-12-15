import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { BASELINE_TOLERANCE, MIN_CONFIDENCE, MIN_SHARPNESS, fitPage, isBlurry, isPhoto, jpegOrientation, measureSharpness, toPageItems } from './service.js';

describe('isPhoto', () => {
  test('reconoce las extensiones y los tipos de imagen', () => {
    for (const name of ['a.jpg', 'a.JPEG', 'a.png', 'a.heic', 'a.webp']) expect(isPhoto({ name })).toBe(true);
    expect(isPhoto({ name: 'x', type: 'image/gif' })).toBe(true);
    expect(isPhoto({ name: 'a.pdf', type: 'application/pdf' })).toBe(false);
  });
});

describe('fitPage', () => {
  test('una imagen vertical cabe en 595 x 842 con su proporción', () => {
    const { w, h } = fitPage(1000, 2000);
    expect(h).toBeCloseTo(842);
    expect(w / h).toBeCloseTo(0.5);
  });
  test('una imagen apaisada cabe en 842 x 595', () => {
    const { w, h } = fitPage(4000, 1000);
    expect(w).toBeCloseTo(842);
    expect(w / h).toBeCloseTo(4);
    const r = fitPage(1600, 1200);
    expect(r.w).toBeLessThanOrEqual(842);
    expect(r.h).toBeLessThanOrEqual(595);
  });
  test('un tamaño no positivo falla', () => {
    expect(() => fitPage(0, 10)).toThrow();
  });
});

function jpegWithOrientation(value, little = true) {
  const tiff = little
    ? [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0]
    : [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const len = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 255, ...body, 0xff, 0xd9]);
}

describe('jpegOrientation', () => {
  test('lee la orientación EXIF en little y big endian', () => {
    expect(jpegOrientation(jpegWithOrientation(6))).toBe(6);
    expect(jpegOrientation(jpegWithOrientation(3, false))).toBe(3);
  });
  test('1 sin EXIF o sin ser JPEG', () => {
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
    expect(jpegOrientation(new Uint8Array([1, 2, 3, 4, 5]))).toBe(1);
    expect(jpegOrientation(new Uint8Array(0))).toBe(1);
  });
  test('un valor fuera de 1..8 da 1', () => {
    expect(jpegOrientation(jpegWithOrientation(9))).toBe(1);
  });
});

function board(size, cell, smooth) {
  const data = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    data[y * size + x] = smooth ? Math.round((x / size) * 255) : (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 255 : 0;
  }
  return { data, width: size, height: size };
}

describe('measureSharpness', () => {
  test('un tablero nítido supera el umbral y uno uniforme o suave, no', () => {
    expect(measureSharpness(board(64, 2, false))).toBeGreaterThan(MIN_SHARPNESS);
    expect(measureSharpness({ data: new Uint8Array(64 * 64).fill(128), width: 64, height: 64 })).toBe(0);
    expect(measureSharpness(board(64, 2, true))).toBeLessThan(MIN_SHARPNESS);
  });
  test('una imagen minúscula da 0', () => {
    expect(measureSharpness({ data: new Uint8Array(4), width: 2, height: 2 })).toBe(0);
  });
});

describe('isBlurry', () => {
  test('borrosa por nitidez, por confianza, y nítida con ambas bien', () => {
    expect(isBlurry({ sharpness: MIN_SHARPNESS - 1 })).toBe(true);
    expect(isBlurry({ sharpness: 500, confidence: MIN_CONFIDENCE - 1 })).toBe(true);
    expect(isBlurry({ sharpness: 500, confidence: 90 })).toBe(false);
  });
  test('sin palabras la confianza no cuenta', () => {
    expect(isBlurry({ sharpness: 500, confidence: undefined })).toBe(false);
  });
  test('los umbrales de partida son 100 y 60', () => {
    expect([MIN_SHARPNESS, MIN_CONFIDENCE]).toEqual([100, 60]);
  });
});

describe('toPageItems con giro 0 y 90', () => {
  const word = { text: 'Hola', bbox: { x0: 100, y0: 200, x1: 200, y1: 240 }, baselineY: 230, lineHeight: 40 };
  test('giro 0: puntos, origen abajo a la izquierda, y en la línea base', () => {
    const [it] = toPageItems([word], { scale: 2, rot: 0, w: 300, h: 400 });
    expect(it).toMatchObject({ str: 'Hola', x: 50, y: 400 - 115, w: 50, h: 20, size: 20 });
  });
  test('giro 90: deshace el giro de la página', () => {
    // canvas shows the page turned: its height is the unrotated width (300) and its width the unrotated height (400)
    const [it] = toPageItems([word], { scale: 2, rot: 90, w: 300, h: 400 });
    const vy = 300 - 115;
    expect(it.x).toBeCloseTo(300 - vy);
    expect(it.y).toBeCloseTo(50);
  });
  test('descarta palabras vacías y quita espacios', () => {
    const items = toPageItems([{ ...word, text: '  ' }, { ...word, text: ' ok ' }], { scale: 1, rot: 0, w: 300, h: 400 });
    expect(items.map(i => i.str)).toEqual(['ok']);
  });
  test('sin baselineY usa el borde inferior de la caja', () => {
    const [it] = toPageItems([{ text: 'a', bbox: { x0: 0, y0: 10, x1: 10, y1: 30 } }], { scale: 1, rot: 0, w: 100, h: 100 });
    expect(it.y).toBe(70);
  });
});

describe('toPageItems con palabras de una línea desfasadas', () => {
  const opts = { scale: 1, rot: 0, w: 600, h: 800 };
  const w = (text, x0, x1, base, extra = {}) => ({ text, bbox: { x0, y0: base - 12, x1, y1: base + 3 }, baselineY: base, lineHeight: 16, line: 1, ...extra });
  const label = [w('Nombre', 60, 110, 100), w('y', 116, 124, 106), w('apellidos:', 130, 190, 100)];
  test('une las palabras de «Nombre y apellidos:» con la «y» 6 px más abajo en un solo elemento', () => {
    const items = toPageItems(label, opts);
    expect(items).toHaveLength(1);
    expect(items[0].str).toBe('Nombre y apellidos:');
    expect(items[0].x).toBe(60);
    expect(items[0].w).toBe(130);
  });
  test('su línea base es la mediana de las de sus palabras', () => {
    expect(toPageItems(label, opts)[0].y).toBe(800 - 100);
  });
  test('una palabra lejana de la misma línea da otro elemento', () => {
    const items = toPageItems([...label, w('IBAN', 400, 440, 100)], opts);
    expect(items.map(i => i.str)).toEqual(['Nombre y apellidos:', 'IBAN']);
  });
  test('una palabra con la línea base desfasada más de BASELINE_TOLERANCE alturas da otro elemento', () => {
    const off = w('y', 116, 124, 100 + BASELINE_TOLERANCE * 16 + 1);
    const items = toPageItems([label[0], off, label[2]], opts);
    expect(items.map(i => i.str).sort()).toEqual(['Nombre', 'apellidos:', 'y'].sort());
  });
  test('otra línea no se junta', () => {
    const items = toPageItems([...label, w('Nombre', 60, 110, 140, { line: 2 })], opts);
    expect(items).toHaveLength(2);
  });
});

describe('dependencias', () => {
  test('package.json no tiene heic2any', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty('heic2any');
  });
});
