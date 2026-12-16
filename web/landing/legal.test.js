import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyLang, startClips, startFaq, startFill, startFit, startFolder, startMotion } from './landing.js';

// landing.js despierta la API al cargarse: sin red en los tests.
vi.hoisted(() => vi.stubGlobal('fetch', async () => ({ status: 200 })));

const PAGES = { legal: '/legal', privacidad: '/privacidad', cookies: '/cookies', condiciones: '/condiciones' };
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const read = (name) => readFileSync(resolve(__dirname, `../${name}.html`), 'utf8');

function load(name) {
  const doc = new DOMParser().parseFromString(read(name), 'text/html');
  document.documentElement.removeAttribute('lang');
  document.body.innerHTML = doc.body.innerHTML;
}

describe('páginas legales', () => {
  for (const [name, route] of Object.entries(PAGES)) {
    it(`${name}: muestra un solo idioma y el enlace de idioma apunta a la misma página`, () => {
      load(name);
      const es = document.querySelector('[data-lang="es"]');
      const en = document.querySelector('[data-lang="en"]');
      expect(en.hasAttribute('hidden')).toBe(true);
      applyLang(document, 'en');
      expect(document.documentElement.lang).toBe('en');
      expect(en.hidden).toBe(false);
      expect(es.hidden).toBe(true);
      expect(document.querySelector('[data-lang-switch]').getAttribute('href')).toBe('/');
      expect(document.title).toBe(`${en.querySelector('h1').textContent} · Clipito Lite`);
      applyLang(document, 'es');
      expect(es.hidden).toBe(false);
      expect(en.hidden).toBe(true);
      expect(document.querySelector('[data-lang-switch]').getAttribute('href')).toBe('/?lang=en');
      expect(read(name)).toContain(`href="/${name}.html?lang=en"`);
      expect(route).toBe(`/${name}`);
    });

    it(`${name}: enlaza la landing y las cuatro rutas, con ?lang=en en inglés`, () => {
      load(name);
      const hrefs = () => [...document.querySelectorAll('a[data-keep-lang]')].map((a) => a.getAttribute('href'));
      applyLang(document, 'es');
      for (const r of ['/', ...Object.values(PAGES)]) expect(hrefs()).toContain(r);
      applyLang(document, 'en');
      for (const r of ['/', ...Object.values(PAGES)]) expect(hrefs()).toContain(`${r}?lang=en`);
    });

    it(`${name}: carga el CSS y el JS de la landing y ningún script de terceros`, () => {
      const html = read(name);
      expect(html).toContain('href="/landing/landing.css"');
      expect(html).toContain('src="/landing/landing.js"');
      expect(html).not.toMatch(/<script[^>]+src="https?:/);
    });

    it(`${name}: no menciona funciones que el código no tiene`, () => {
      load(name);
      expect(document.body.textContent).not.toMatch(/supabase|gotenberg|enviar a firmar|send for signing|firma digital|digital signature/i);
    });
  }

  it('el aviso legal y la privacidad dicen el titular y el contacto', () => {
    const legal = read('legal');
    const privacy = read('privacidad');
    for (const value of ['Meghan Martin', 'Y6859680J', 'meghanxmartin@gmail.com']) expect(legal.split(value)).toHaveLength(3);
    for (const value of ['Meghan Martin', 'meghanxmartin@gmail.com']) expect(privacy).toContain(value);
    expect(legal.match(/\[pendiente\]/g)).toHaveLength(2); // el domicilio, en ES y EN
    expect(privacy).not.toMatch(/(Contacto|Contact|escribe a|write to):? \[pendiente\]/);
    expect(legal).toMatch(/MIT/);
  });

  it('las condiciones dicen los límites, la IA y la firma simple', () => {
    const text = read('condiciones');
    expect(text).toMatch(/En esta demo, 50 peticiones al día por persona/);
    expect(text).toMatch(/In this demo, 50 requests a day per person/);
    expect(text).toMatch(/500 al día/);
    expect(text).toMatch(/firma electrónica simple/);
    expect(text).toMatch(/etiqueta «IA»/);
  });

  it('las cookies listan el almacenamiento real y dicen que no hay cookies', () => {
    const text = read('cookies');
    for (const key of ['clipito.details', 'clipito.forget-pending', 'clipito.signing', 'clipito.client-id', 'clipito.ask-usage']) {
      expect(text).toContain(key);
    }
    expect(text).toMatch(/no pone cookies/);
  });

  for (const name of Object.keys(PAGES)) {
    it(`${name}: las clases que usa existen en landing.css`, () => {
      const used = new Set([...read(name).matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));
      for (const cls of ['top', 'legal', 'foot', 'brand', 'upd']) {
        expect(css, `.${cls}`).toMatch(new RegExp(`\\.${cls}(?![\\w-])[^{}]*\\{`));
      }
      for (const cls of used) {
        if (['wrap', 'lang'].includes(cls)) continue;
        expect(css, `${name} .${cls}`).toMatch(new RegExp(`\\.${cls}(?![\\w-])`));
      }
    });

    it(`${name}: landing.js arranca sin demo, imágenes ni clips y sin avisos`, () => {
      load(name);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const win = { matchMedia: () => ({ matches: false }), IntersectionObserver: class { observe() {} }, ResizeObserver: class { observe() {} }, location: { search: '' } };
      expect(() => {
        applyLang(document, 'es');
        startMotion(document, win);
        expect(startFolder(document, win)).toBe(false);
        expect(startFaq(document, win)).toBe(0);
        expect(startFit(document, win)).toBe(0);
        expect(startFill(document, win)).toBe(false);
        expect(startClips(document, win)).toBe(0);
      }).not.toThrow();
      expect(warn).not.toHaveBeenCalled();
      document.documentElement.classList.remove('js');
      warn.mockRestore();
    });
  }
});
