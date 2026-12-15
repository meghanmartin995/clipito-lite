import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { removeInventory } from './compat-inventory.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

const here = join(process.cwd(), 'src/pdf');
const dir = join(here, '__fixtures__');
const bytesOf = name => new Uint8Array(readFileSync(join(dir, name)));
const OPENABLE = readdirSync(dir).filter(name => name.endsWith('.pdf') && !['roto.pdf', 'con-contrasena.pdf'].includes(name));

let restore;
afterEach(() => { restore?.(); restore = null; });

describe('pdf.js without the native APIs', () => {
  test('reads and builds the operator list of the fixtures without the native APIs', async () => {
    expect(OPENABLE.length).toBeGreaterThan(3);
    restore = removeInventory();
    vi.resetModules();
    const { loadPdf, readText, readFields } = await import('./reader.js');
    for (const name of OPENABLE) {
      const { pdf, pageCount } = await loadPdf(bytesOf(name), {});
      let text = '';
      for (let n = 0; n < pageCount; n++) {
        text += (await readText(pdf, n)).map(item => item.str).join('');
        const { fnArray } = await (await pdf.getPage(n + 1)).getOperatorList();
        expect(fnArray.length, `${name} page ${n + 1} draws something`).toBeGreaterThan(0);
      }
      await readFields(pdf);
      console.log(name, pageCount, JSON.stringify(text.slice(0,80)));
    }
  }, 60000);

  test('the worker entry imports compat before pdf.js', () => {
    const source = readFileSync(join(here, 'pdf.worker.js'), 'utf8');
    const imports = [...source.matchAll(/^\s*(?:import|export)\b[^\n]*?['"]([^'"]+)['"]/gm)].map(m => m[1]);
    expect(imports.indexOf('./compat.js')).toBeGreaterThanOrEqual(0);
    expect(imports.indexOf('pdfjs-dist/build/pdf.worker.mjs')).toBeGreaterThan(imports.indexOf('./compat.js'));
  });

  test('the page entry imports compat before pdf.js', () => {
    const source = readFileSync(join(here, 'reader.js'), 'utf8');
    const imports = [...source.matchAll(/^import\b[^\n]*?['"]([^'"]+)['"]/gm)].map(m => m[1]);
    expect(imports.indexOf('./compat.js')).toBe(0);
    expect(imports.indexOf('pdfjs-dist')).toBeGreaterThan(0);
  });
});
