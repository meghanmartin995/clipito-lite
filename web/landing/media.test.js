import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

/* The landing draws its demo and its pictures in HTML: no video, no screenshots, no recording script. */
describe('la landing no usa vídeo ni capturas', () => {
  it('no hay carpeta de medios ni script de grabación', () => {
    expect(existsSync(resolve(__dirname, 'media'))).toBe(false);
    expect(existsSync(resolve(__dirname, 'scripts'))).toBe(false);
    expect(readdirSync(__dirname).filter((f) => /\.(mp4|webm|jpg|jpeg|webp)$/.test(f))).toEqual([]);
  });

  it('el único fichero de imagen de la landing es el logo', () => {
    expect(readdirSync(__dirname).filter((f) => /\.(png|svg|gif|avif)$/.test(f))).toEqual(['logo.png']);
  });

  it('el HTML y el CSS no apuntan a medios que ya no existen', () => {
    expect(html).not.toMatch(/<video|<source|poster=|\/landing\/media\/|\.webm|shot-(?:fill|sign|ask)|hero-poster/);
    // El único .mp4 es el enlace al vídeo de la demo publicado en /demo/, en la hoja Proyecto.
    expect([...html.matchAll(/[^"]*\.mp4/g)].map((m) => m[0])).toEqual(['https://lite.clipito.app/demo/clipito-demo.mp4']);
    expect(css).not.toMatch(/\/landing\/media\/|\.mp4|\.webm|shot-(?:fill|sign|ask)|hero-poster|\.hero-video|\.shot\b/);
    // Las imágenes del HTML son el logo; todo lo demás se dibuja con elementos.
    const srcs = [...html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    expect(srcs.length).toBeGreaterThan(0);
    for (const src of srcs) expect(src).toBe('/landing/logo.png');
  });

  // playwright-core sigue en devDependencies: lo usa src/pdf/render.browser.test.js, no la landing.
  it('package.json ya no declara record:landing', () => {
    expect(pkg.scripts['record:landing']).toBeUndefined();
    expect(Object.values(pkg.scripts).join(' ')).not.toMatch(/record\.mjs|landing\/scripts/);
  });

  it('nada de la landing usa playwright-core', () => {
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(resolve(dir, e.name)) : [resolve(dir, e.name)]));
    const files = [...walk(resolve(root, 'landing')), resolve(root, 'index.html')];
    for (const file of files.filter((f) => /\.(js|mjs|cjs|html)$/.test(f) && !f.endsWith('media.test.js'))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/playwright-core/);
    }
  });
});
