// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { copyPdfjsAssets } from './copy-ocr-assets.mjs';

const modules = resolve(__dirname, '../node_modules');
let out;
afterEach(() => { if (out) rmSync(out, { recursive: true, force: true }); });

describe('copy-ocr-assets', () => {
  test('copies the pdf.js cmaps and standard fonts to public/pdfjs/', () => {
    out = mkdtempSync(join(tmpdir(), 'clipito-public-'));
    expect(copyPdfjsAssets(modules, out)).toEqual([]);
    const cmaps = readdirSync(join(out, 'pdfjs', 'cmaps'));
    expect(cmaps.filter(f => f.endsWith('.bcmap')).length).toBeGreaterThan(100);
    expect(cmaps).toContain('UniJIS-UCS2-H.bcmap');
    expect(existsSync(join(out, 'pdfjs', 'standard_fonts', 'FoxitSerif.pfb'))).toBe(true);
    expect(existsSync(join(out, 'pdfjs', 'standard_fonts', 'LiberationSans-Regular.ttf'))).toBe(true);
  });

  test('names what is missing', () => {
    out = mkdtempSync(join(tmpdir(), 'clipito-public-'));
    expect(copyPdfjsAssets(join(out, 'no-modules'), out)).toEqual([
      join(out, 'no-modules', 'pdfjs-dist', 'cmaps'),
      join(out, 'no-modules', 'pdfjs-dist', 'standard_fonts'),
    ]);
  });
});
