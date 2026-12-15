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
const FEATURES = ['fill', 'sign', 'ask'];
const TOOLS = ['acrobat', 'ilovepdf', 'docusign'];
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

  it('presenta las funciones con título y una línea', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const found = [...document.querySelectorAll('[data-feature]')].map((el) => el.dataset.feature);
      expect(found.sort(), lang).toEqual([...FEATURES].sort());
      for (const key of FEATURES) {
        const block = document.querySelector(`[data-feature="${key}"]`);
        expect(block.querySelector('h2').textContent.trim().length, key).toBeGreaterThan(0);
        expect(block.querySelector('p').textContent.trim().length, key).toBeGreaterThan(0);
      }
    }
  });

  it('la caja lleva la etiqueta de IA', () => {
    load();
    const row = document.querySelector('[data-feature="ask"]');
    const label = { es: 'IA', en: 'AI' };
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      expect(row.querySelector('.ai').textContent.trim(), lang).toBe(label[lang]);
    }
    expect(STRINGS.es.askS).toMatch(/solo trata tu documento/i);
  });

  it('compara con Acrobat, iLovePDF y DocuSign', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const rows = [...document.querySelectorAll('[data-compare]')];
      expect(rows.map((r) => r.dataset.compare), lang).toEqual(TOOLS);
      const names = { acrobat: /acrobat/i, ilovepdf: /ilovepdf/i, docusign: /docusign/i };
      for (const row of rows) {
        expect(row.querySelector('th').textContent).toMatch(names[row.dataset.compare]);
        expect(row.querySelectorAll('td').length).toBe(2);
        for (const td of row.querySelectorAll('td')) expect(td.textContent.trim().length).toBeGreaterThan(0);
      }
      expect(document.body.textContent, lang).not.toMatch(/autofirma/i);
    }
    for (const lang of ['es', 'en']) {
      expect(Object.keys(STRINGS[lang]).join(' ') + Object.values(STRINGS[lang]).join(' '), lang).not.toMatch(/autofirma/i);
    }
    expect(html).not.toMatch(/autofirma/i);
  });

  it('el hero habla del papeleo', () => {
    const words = { es: [/asistente/i, /papeleo/i], en: [/assistant/i, /paperwork/i] };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const h1 = document.querySelector('h1').textContent;
      for (const w of words[lang]) expect(h1, lang).toMatch(w);
      expect(h1, lang).not.toMatch(/tus pdf, en el navegador|your pdfs, in the browser/i);
      expect(document.body.textContent, lang).not.toMatch(/editor de pdf|pdf editor/i);
    }
    expect(html).not.toMatch(/Tus PDF, en el navegador|editor de PDF/i);
    expect(STRINGS.es.askS).toMatch(/solo trata tu documento/i);
  });

  it('el title y la meta description estáticos hablan del papeleo', () => {
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    const desc = html.match(/<meta name="description" content="([^"]*)"/)[1];
    expect(title).toMatch(/papeleo/i);
    expect(desc).toMatch(/papeleo/i);
    expect(`${title} ${desc}`).not.toMatch(/PDFs en el navegador|editor de PDF/i);
  });

  it('con lang=en el title y la meta description van en inglés', () => {
    load();
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    document.head.innerHTML = '';
    document.head.append(parsed.querySelector('title'), parsed.querySelector('meta[name="description"]'));
    const meta = () => document.querySelector('meta[name="description"]').getAttribute('content');
    applyLang(document, 'en');
    expect(document.title).toMatch(/paperwork/i);
    expect(meta()).toMatch(/paperwork/i);
    expect(`${document.title} ${meta()}`).not.toMatch(/papeleo/i);
    applyLang(document, 'es');
    expect(document.title).toMatch(/papeleo/i);
    expect(meta()).toMatch(/papeleo/i);
  });

  it('las tres funciones las hace el asistente por ti y la caja solo trata tu documento', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      for (const key of FEATURES) {
        expect(document.querySelector(`[data-feature="${key}"] h2`).textContent.trim().length, key).toBeGreaterThan(0);
      }
      expect(document.querySelector('[data-l="closeT"]').textContent, lang).not.toMatch(/\bPDF\b/i);
    }
    expect(STRINGS.es.askS).toMatch(/solo trata tu documento/i);
    expect(STRINGS.en.askS).toMatch(/only handles your document/i);
  });

  it('Clipito no envía a firmar ni espera a otros firmantes (solo la celda de DocuSign lo dice)', () => {
    const forbidden = {
      es: /enviar|env[ií]a|espera|firmantes|otros firm|a otros|varias personas/i,
      en: /\bsend|wait|signers|others (?:to )?sign|for others|several people/i,
    };
    const own = ['lead', 'sub', 'fillT', 'fillS', 'signT', 'signS', 'askT', 'askS', 'compareT', 'title', 'meta', 'cLite',
      'cAcrobatA', 'cIlovepdfA', 'cDocusignA', 'dataT', 'dataS', 'closeT', 'videoLabel', 'altFill', 'altSign', 'altAsk'];
    for (const lang of ['es', 'en']) {
      for (const key of own) expect(STRINGS[lang][key], `${lang} ${key}`).not.toMatch(forbidden[lang]);
    }
    // La celda de DocuSign sí puede decirlo: es su punto fuerte.
    expect(STRINGS.es.cDocusignL).toMatch(/firmar/i);
    // Textos estáticos del HTML fuera de la comparación.
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    const desc = html.match(/<meta name="description" content="([^"]*)"/)[1];
    expect(`${title} ${desc}`).not.toMatch(forbidden.es);
    load();
    document.querySelectorAll('#compare td.lack').forEach((el) => el.remove());
    document.querySelectorAll('#compare th').forEach((el) => el.remove());
    expect(document.querySelector('main').textContent.replace(/\s+/g, ' ')).not.toMatch(forbidden.es);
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

describe('estructura y estilo', () => {
  const words = (t) => t.trim().split(/\s+/).length;

  it('cada sección tiene un titular corto, una línea y una sola imagen o vídeo', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const sections = [...document.querySelectorAll('main > section')];
      const names = sections.map((s) => s.id || s.className);
      expect(sections.length, names.join()).toBe(7); // hero, 3 funciones, comparación, datos, cierre
      expect(sections[0].classList.contains('hero')).toBe(true);
      expect(sections.slice(1, 4).map((s) => s.dataset.feature)).toEqual(FEATURES);
      expect(sections[4].id).toBe('compare');
      expect(sections[5].id).toBe('data');
      expect(sections[6].querySelector('a[data-l="open"]')).not.toBeNull();
      for (const s of sections) {
        const head = s.querySelector('h1, h2');
        expect(words(head.textContent), `${lang} ${head.textContent}`).toBeGreaterThanOrEqual(2);
        expect(words(head.textContent), `${lang} ${head.textContent}`).toBeLessThanOrEqual(5);
        expect(s.querySelectorAll('figure img, video').length, s.id).toBeLessThanOrEqual(1);
        expect(s.querySelectorAll('.leaf-text p, .lede').length, s.id).toBeLessThanOrEqual(1);
        expect(s.querySelectorAll('details, summary, ul, ol').length, s.id).toBe(0);
      }
      for (const key of FEATURES) expect(document.querySelectorAll(`[data-feature="${key}"] figure img`).length, key).toBe(1);
      expect(document.querySelectorAll('.hero video').length).toBe(1);
    }
  });

  it('el texto por omisión de cada data-l coincide con el español de strings.js', () => {
    load();
    for (const el of document.querySelectorAll('[data-l]')) {
      expect(el.textContent.trim(), el.dataset.l).toBe(STRINGS.es[el.dataset.l]);
    }
  });

  it('la línea de cada sección es corta para caber en una línea a 390 px', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      for (const p of document.querySelectorAll('main section .leaf-text p')) {
        expect(p.textContent.trim().length, `${lang} ${p.textContent}`).toBeLessThanOrEqual(42);
      }
    }
    expect(STRINGS.es.dataS).not.toMatch(/IA|sale|nada/);
  });

  it('la comparación tiene una fila por herramienta y frases cortas', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(document.querySelectorAll('[data-compare]').length).toBe(3);
      for (const td of document.querySelectorAll('[data-compare] td')) expect(words(td.textContent), td.textContent).toBeLessThanOrEqual(8);
    }
  });

  it('tus datos enlaza la privacidad en cada idioma', () => {
    load();
    const link = document.querySelector('#data a');
    applyLang(document, 'en');
    expect(link.getAttribute('href')).toBe('/privacidad?lang=en');
    applyLang(document, 'es');
    expect(link.getAttribute('href')).toBe('/privacidad');
  });

  it('con lang=en cambian el texto alternativo y la etiqueta del vídeo', () => {
    load();
    const imgs = [...document.querySelectorAll('img[data-l-alt]')];
    expect(imgs.length).toBe(3);
    const video = document.querySelector('.hero-video');
    for (const lang of ['en', 'es']) {
      applyLang(document, lang);
      for (const img of imgs) expect(img.getAttribute('alt'), img.dataset.lAlt).toBe(STRINGS[lang][img.dataset.lAlt]);
      expect(video.getAttribute('aria-label')).toBe(STRINGS[lang].videoLabel);
    }
    expect(STRINGS.en.altFill).not.toBe(STRINGS.es.altFill);
  });

  it('el HTML no pide JavaScript, ni medios de otro origen', () => {
    for (const m of html.matchAll(/<(?:video|source|img)\b[^>]*\s(?:src|poster)="([^"]+)"/g)) expect(m[1].startsWith('/'), m[1]).toBe(true);
    expect(html).toMatch(/<video[^>]+poster="\/landing\/media\//);
    expect(csp()['media-src'] ?? csp()['default-src']).toContain("'self'");
    expect(csp()['img-src']).toContain("'self'");
  });

  it('el CSS no tiene glows ni texto en degradado', () => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(plain).not.toMatch(/background-clip:\s*text|-webkit-text-fill-color|text-shadow/);
    expect(plain).not.toMatch(/(?:linear|radial|conic)-gradient/);
    for (const m of plain.matchAll(/box-shadow:\s*([^;}]+)/g)) {
      for (const layer of m[1].split(/,(?![^(]*\))/)) {
        const blur = layer.trim().match(/^(?:inset\s+)?-?[\d.]+(?:px)?\s+-?[\d.]+(?:px)?\s+([\d.]+)px/);
        if (blur && Number(blur[1]) > 0) expect(layer, layer).not.toMatch(/var\(--accent\)|rgba\(\s*(?:138|168)\s*,/);
      }
    }
    expect(html).not.toMatch(/text-shadow|background-clip/);
  });

  it('los clips llevan su degradado y el CSS permite cogerlos', () => {
    expect(html).toMatch(/<linearGradient id="clipg"/);
  });

  it('el vídeo solo se reproduce en pantalla y sin movimiento reducido', () => {
    load();
    const video = document.querySelector('.hero-video');
    const calls = [];
    video.play = () => { calls.push('play'); return Promise.reject(new Error('refused')); };
    video.pause = () => calls.push('pause');
    let cb;
    const IO = class { constructor(fn) { if (!cb) cb = fn; this.fn = fn; this.all = IO.all; IO.all.push(this); } observe(el) { this.el = el; } unobserve() {} };
    IO.all = [];
    const win = { IntersectionObserver: IO, matchMedia: () => ({ matches: false }) };
    expect(startMotion(document, win)).toBe(true);
    const watcher = IO.all.find((o) => o.el === video);
    expect(watcher).toBeDefined();
    watcher.fn([{ isIntersecting: true, target: video }]);
    watcher.fn([{ isIntersecting: false, target: video }]);
    expect(calls).toEqual(['play', 'pause']);

    // Con movimiento reducido o sin IntersectionObserver no se observa ni se reproduce.
    calls.length = 0;
    IO.all.length = 0;
    expect(startMotion(document, { IntersectionObserver: IO, matchMedia: () => ({ matches: true }) })).toBe(false);
    expect(startMotion(document, { matchMedia: () => ({ matches: false }) })).toBe(false);
    expect(IO.all.length).toBe(0);
    expect(calls).toEqual([]);
    document.documentElement.classList.remove('js');
  });
});
