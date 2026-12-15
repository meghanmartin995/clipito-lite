import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = join(import.meta.dirname, '..', '..');
const read = p => readFileSync(join(root, p), 'utf8');

function sources(dir) {
  return readdirSync(dir).flatMap(f => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.js$/.test(f) && !/\.test\.js$/.test(f) ? [p] : [];
  });
}

describe('licencia y avisos de terceros', () => {
  test('el paquete web declara MIT', () => {
    expect(JSON.parse(read('web/package.json')).license).toBe('MIT');
  });

  test('heic-to (LGPL-3.0) solo se importa en diferido, para que sea un módulo aparte', () => {
    const files = sources(join(root, 'web', 'src'));
    for (const f of files) {
      const code = readFileSync(f, 'utf8');
      expect(code, f).not.toMatch(/^\s*import[^;\n]*from\s+['"]heic-to/m);
    }
    expect(read('web/src/ocr/photo.js')).toMatch(/await import\('heic-to\/csp'\)/);
  });

  test('THIRD_PARTY_NOTICES.md nombra los casos con licencia especial', () => {
    const t = read('THIRD_PARTY_NOTICES.md');
    for (const s of ['heic-to', 'LGPL-3.0', 'node-forge', 'BSD-3-Clause', 'lightningcss', 'MPL-2.0', 'Inter', 'Allura', 'Tesseract', 'pdf.js', 'qwen2.5:1.5b']) {
      expect(t, s).toContain(s);
    }
  });
});
