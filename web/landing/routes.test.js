import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');

describe('rutas', () => {
  it('vite declara la landing y la app como entradas', () => {
    const cfg = readFileSync(resolve(root, 'web/vite.config.js'), 'utf8');
    expect(cfg).toMatch(/rolldownOptions/);
    expect(cfg).toMatch(/landing:\s*resolve\(__dirname,\s*'index\.html'\)/);
    expect(cfg).toMatch(/app:\s*resolve\(__dirname,\s*'app\/index\.html'\)/);
  });

  it('vite declara las cuatro páginas legales como entradas', () => {
    const cfg = readFileSync(resolve(root, 'web/vite.config.js'), 'utf8');
    for (const name of ['legal', 'privacidad', 'cookies', 'condiciones']) {
      expect(cfg).toMatch(new RegExp(`${name}:\\s*resolve\\(__dirname,\\s*'${name}\\.html'\\)`));
    }
  });

  it('netlify reescribe /app y usa Node 24', () => {
    const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    const rules = [...toml.matchAll(/\[\[redirects\]\]([\s\S]*?)(?=\[\[|$)/g)].map((m) => ({
      from: m[1].match(/from\s*=\s*"([^"]+)"/)?.[1],
      to: m[1].match(/to\s*=\s*"([^"]+)"/)?.[1],
      status: Number(m[1].match(/status\s*=\s*(\d+)/)?.[1]),
    }));
    expect(rules).toContainEqual({ from: '/app', to: '/app/', status: 301 });
    expect(rules).toContainEqual({ from: '/app/*', to: '/app/index.html', status: 200 });
    expect(rules.find((r) => r.from === '/*')).toBeUndefined();
    expect(toml).toMatch(/NODE_VERSION\s*=\s*"24"/);
  });
});

describe('fuentes', () => {
  const entries = ['index.html', 'app/index.html', 'firmar/index.html', 'legal.html', 'privacidad.html', 'cookies.html', 'condiciones.html'];

  it.each(entries)('%s no cita fonts.googleapis.com ni fonts.gstatic.com', (file) => {
    const html = readFileSync(resolve(root, 'web', file), 'utf8');
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });
});
