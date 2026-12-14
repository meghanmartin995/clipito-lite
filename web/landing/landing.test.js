import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyLang, langFrom } from './landing.js';
import { STRINGS } from './strings.js';

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const AI_URL = 'https://github.com/meghanmartin995/clipito-lite/blob/main/docs/ai-act.md';
const REPO_URL = 'https://github.com/meghanmartin995/clipito-lite';

function load() {
  document.documentElement.removeAttribute('lang');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
}

describe('landing', () => {
  it('el botón principal lleva a /app/ en cada idioma', () => {
    load();
    const open = document.querySelector('[data-l="open"]');
    expect(open.getAttribute('href')).toBe('/app/');
    applyLang(document, 'en');
    expect(open.getAttribute('href')).toBe('/app/?lang=en');
    applyLang(document, 'es');
    expect(open.getAttribute('href')).toBe('/app/');
  });

  it('las funciones no disponibles solo aparecen en Próximamente', () => {
    const banned = {
      es: /enviar a firmar|firma digital|fotos|word|traducci/i,
      en: /send for signing|digital signature|photos|word|translation/i,
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const soon = document.querySelectorAll('[data-soon]');
      expect(soon.length).toBeLessThanOrEqual(1);
      soon.forEach((el) => el.remove());
      expect(document.body.textContent).not.toMatch(banned[lang]);
    }
  });

  it('enlaza la política de IA y el repositorio', () => {
    load();
    const hrefs = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(AI_URL);
    expect(hrefs).toContain(REPO_URL);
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
    expect(langFrom('?lang=fr')).toBe('es');
    expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.es).sort());
    load();
    applyLang(document, 'en');
    expect(document.documentElement.lang).toBe('en');
    for (const el of document.querySelectorAll('[data-l]')) {
      const key = el.dataset.l;
      expect(STRINGS.en[key], key).toBeDefined();
      if (key !== 'open') expect(el.textContent).toBe(STRINGS.en[key]);
    }
    const sw = document.querySelector('[data-lang-switch]');
    expect(sw.getAttribute('href')).toBe('/');
    applyLang(document, 'es');
    expect(document.documentElement.lang).toBe('es');
    expect(sw.getAttribute('href')).toBe('/?lang=en');
  });

  it('el HTML no usa claves sin texto ni scripts de terceros', () => {
    load();
    for (const el of document.querySelectorAll('[data-l]')) {
      expect(STRINGS.es[el.dataset.l], el.dataset.l).toBeDefined();
    }
    expect(html).not.toMatch(/<script[^>]+src="https?:/);
    const imports = [...readFileSync(resolve(__dirname, 'landing.js'), 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['./strings.js']);
  });

  it('la fila de la caja lleva la etiqueta IA y el límite diario', () => {
    load();
    const row = document.querySelector('[data-l="fAskT"]').closest('li');
    expect(row.querySelector('.ai').textContent.trim()).toBe('IA');
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      expect(row.querySelector('.ai'), lang).not.toBeNull();
      expect(row.querySelector('[data-l="fAskD"]').textContent, lang).toMatch(/\b10\b/);
    }
  });
});
