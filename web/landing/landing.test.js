import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyLang, langFrom, startMotion } from './landing.js';
import { STRINGS } from './strings.js';

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8');
const js = readFileSync(resolve(__dirname, 'landing.js'), 'utf8');
const netlify = readFileSync(resolve(__dirname, '../../netlify.toml'), 'utf8');
const AI_URL = 'https://github.com/meghanmartin995/clipito-lite/blob/main/docs/ai-act.md';
const REPO_URL = 'https://github.com/meghanmartin995/clipito-lite';
const FEATURES = ['order', 'fill', 'sign', 'plus', 'ask', 'download', 'certificate', 'ocr', 'own-key', 'delete'];
const TOOLS = ['acrobat', 'ilovepdf', 'docusign', 'autofirma'];
const LEGAL = ['legal', 'privacidad', 'cookies', 'condiciones'];

function load() {
  document.documentElement.removeAttribute('lang');
  document.documentElement.className = '';
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
}

function csp() {
  const line = netlify.match(/Content-Security-Policy = "([^"]+)"/)[1];
  const dirs = {};
  for (const part of line.split(';')) {
    const [name, ...src] = part.trim().split(/\s+/);
    dirs[name] = src;
  }
  return dirs;
}

describe('landing', () => {
  it('cada enlace a la app lleva a /app/ en cada idioma', () => {
    load();
    const opens = [...document.querySelectorAll('a[data-l="open"]')];
    expect(opens.length).toBeGreaterThanOrEqual(2);
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/');
    applyLang(document, 'en');
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/?lang=en');
    applyLang(document, 'es');
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/');
  });

  it('no hay Próximamente ni funciones que la app no hace', () => {
    const banned = {
      es: /pr[oó]ximamente|\bmac\b|suscripci|\bplus\b(?! y)|plantilla|enviar a firmar|\bword\b|traducci|precio/i,
      en: /coming soon|\bmac\b|subscription|templates?\b|send for sign|\bword\b|translat|pricing/i,
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(document.querySelectorAll('[data-soon]').length).toBe(0);
      const text = document.body.textContent.replace(/\s+/g, ' ');
      expect(text, lang).not.toMatch(banned[lang]);
    }
  });

  it('presenta las diez funciones con título y descripción', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const found = [...document.querySelectorAll('[data-feature]')].map((el) => el.dataset.feature);
      expect(found.sort(), lang).toEqual([...FEATURES].sort());
      for (const key of FEATURES) {
        const block = document.querySelector(`[data-feature="${key}"]`);
        expect(block.querySelector('h3').textContent.trim().length, key).toBeGreaterThan(0);
        expect(block.querySelector('p').textContent.trim().length, key).toBeGreaterThan(0);
      }
    }
  });

  it('la caja lleva la etiqueta de IA y el límite diario', () => {
    load();
    const row = document.querySelector('[data-feature="ask"]');
    const label = { es: 'IA', en: 'AI' };
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      expect(row.querySelector('.ai').textContent.trim(), lang).toBe(label[lang]);
      const desc = row.querySelector('p').textContent;
      expect(desc, lang).toMatch(/\b10\b/);
    }
    expect(STRINGS.es.fAskD).toMatch(/solo trata tu documento/i);
    expect(STRINGS.es.fAskD).toMatch(/varios pasos/i);
    expect(STRINGS.es.fAskD).toMatch(/deshacer/i);
  });

  it('compara con Acrobat, iLovePDF, DocuSign y AutoFirma', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const rows = [...document.querySelectorAll('[data-compare]')];
      expect(rows.map((r) => r.dataset.compare), lang).toEqual(TOOLS);
      const names = { acrobat: /acrobat/i, ilovepdf: /ilovepdf/i, docusign: /docusign/i, autofirma: /autofirma/i };
      for (const row of rows) {
        expect(row.querySelector('th').textContent).toMatch(names[row.dataset.compare]);
        expect(row.querySelectorAll('td').length).toBe(2);
        for (const td of row.querySelectorAll('td')) expect(td.textContent.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('el pie enlaza la política de IA, el código y solo las páginas legales que existen', () => {
    load();
    const hrefs = [...document.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(AI_URL);
    expect(hrefs).toContain(REPO_URL);
    for (const page of LEGAL) {
      const exists = existsSync(resolve(__dirname, `../${page}.html`));
      const linked = hrefs.some((h) => h === `/${page}` || h === `/${page}.html`);
      expect(linked, page).toBe(exists);
    }
  });

  it('el pie enlaza las cuatro páginas legales en cada idioma', () => {
    const routes = ['/legal', '/privacidad', '/cookies', '/condiciones'];
    const hrefs = () => [...document.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
    load();
    applyLang(document, 'en');
    expect(hrefs()).toEqual(expect.arrayContaining(routes.map((r) => `${r}?lang=en`)));
    for (const r of routes) expect(hrefs()).not.toContain(r);
    applyLang(document, 'es');
    expect(hrefs()).toEqual(expect.arrayContaining(routes));
    for (const r of routes) expect(hrefs()).not.toContain(`${r}?lang=en`);
  });

  it('con lang=en traduce cada clave y cambia el enlace de idioma', () => {
    expect(langFrom('?lang=en')).toBe('en');
    expect(langFrom('')).toBe('es');
    expect(langFrom('?lang=')).toBe('es');
    expect(langFrom('?lang=fr')).toBe('es');
    expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.es).sort());
    load();
    applyLang(document, 'en');
    expect(document.documentElement.lang).toBe('en');
    for (const el of document.querySelectorAll('[data-l]')) {
      const key = el.dataset.l;
      expect(STRINGS.en[key], key).toBeDefined();
      expect(el.textContent, key).toBe(STRINGS.en[key]);
    }
    const sw = document.querySelector('[data-lang-switch]');
    expect(sw.getAttribute('href')).toBe('/');
    applyLang(document, 'es');
    expect(document.documentElement.lang).toBe('es');
    expect(sw.getAttribute('href')).toBe('/?lang=en');
  });

  it('todas las claves del HTML tienen texto en español', () => {
    load();
    for (const el of document.querySelectorAll('[data-l]')) {
      expect(STRINGS.es[el.dataset.l], el.dataset.l).toBeDefined();
    }
  });

  it('el HTML y el CSS cumplen la CSP de netlify.toml', () => {
    const dirs = csp();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/application\/ld\+json/);
    const imports = [...js.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['./strings.js']);

    const origin = (url) => new URL(url).origin;
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    for (const src of scripts) expect(src.startsWith('/'), src).toBe(true);
    const sheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    for (const href of sheets) {
      if (href.startsWith('/')) continue;
      expect(dirs['style-src'], href).toContain(origin(href));
    }
    for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      if (m[1].startsWith('data:') || m[1].startsWith('/')) continue;
      expect(dirs['img-src'], m[1]).toContain(origin(m[1]));
    }
    for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const url = m[1];
      if (url.startsWith('data:') || url.startsWith('/') || url.startsWith('#')) continue;
      const kind = /\.(woff2?|ttf|otf)(\?|$)/.test(url) ? 'font-src' : 'img-src';
      expect(dirs[kind], url).toContain(origin(url));
    }
    for (const m of css.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)/g)) {
      if (m[1].startsWith('/')) continue;
      expect(dirs['style-src'], m[1]).toContain(origin(m[1]));
    }
    expect(html).not.toMatch(/\bfetch\(|XMLHttpRequest/);
    expect(js).not.toMatch(/\bfetch\(|XMLHttpRequest/);
  });

  it('los enlaces del pie pueden partirse en varias líneas', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rule = plain.match(/(?:^|\})\s*\.foot-links\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/display:\s*flex/);
    expect(rule).toMatch(/flex-wrap:\s*wrap/);
    expect(rule).not.toMatch(/flex-wrap:\s*nowrap|white-space:\s*nowrap/);
  });
});

describe('movimiento', () => {
  const observer = class {
    observe() {}
    unobserve() {}
  };
  const matchMedia = (reduce) => () => ({ matches: reduce });

  it('startMotion no oculta nada sin IntersectionObserver o con movimiento reducido', () => {
    load();
    const root = document.documentElement;
    expect(startMotion(document, { matchMedia: matchMedia(false) })).toBe(false);
    expect(root.classList.contains('js')).toBe(false);
    expect(startMotion(document, { IntersectionObserver: observer })).toBe(false);
    expect(root.classList.contains('js')).toBe(false);
    expect(startMotion(document, { IntersectionObserver: observer, matchMedia: matchMedia(true) })).toBe(false);
    expect(root.classList.contains('js')).toBe(false);
    expect(startMotion(document, { IntersectionObserver: observer, matchMedia: matchMedia(false) })).toBe(true);
    expect(root.classList.contains('js')).toBe(true);
    root.classList.remove('js');
  });

  it('el CSS solo oculta .rv bajo .js y tiene un bloque de movimiento reducido', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const hidden = [...plain.matchAll(/([^{}]*\.rv[^{}]*)\{[^}]*opacity:\s*0[^}]*\}/g)].map((m) => m[1].trim());
    expect(hidden.length).toBeGreaterThan(0);
    for (const sel of hidden) expect(sel, sel).toMatch(/^\.js\s/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});
