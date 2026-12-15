import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyLang, langFrom, startFaq, startFill, startFit, startFolder, startMotion } from './landing.js';
import { STRINGS } from './strings.js';

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8');
const plainCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
const netlify = readFileSync(resolve(__dirname, '../../netlify.toml'), 'utf8');
const AI_URL = 'https://github.com/meghanmartin995/clipito-lite/blob/main/docs/ai-act.md';
const REPO_URL = 'https://github.com/meghanmartin995/clipito-lite';
const LEGAL = ['/legal', '/privacidad', '/cookies', '/condiciones'];
const SHEETS = ['overview', 'features', 'free', 'faq'];
const TILES = ['pic-fill', 'pic-cert', 'pic-sign', 'pic-ask', 'pic-scan', 'pic-open'];

function load() {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.documentElement.removeAttribute('lang');
  document.documentElement.className = '';
  document.head.innerHTML = '';
  document.head.append(parsed.querySelector('title'), parsed.querySelector('meta[name="description"]'));
  document.body.innerHTML = parsed.body.innerHTML;
}

/* Everything a person can read: visible text, alternative texts and labels. */
function readable() {
  const attrs = [...document.querySelectorAll('[alt], [aria-label]')].map((el) => `${el.getAttribute('alt') ?? ''} ${el.getAttribute('aria-label') ?? ''}`);
  const meta = document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
  return [document.body.textContent, ...attrs, document.title, meta].join(' ').replace(/\s+/g, ' ');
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

describe('estructura', () => {
  it('las hojas, pestañas, imágenes, tarjetas y columnas son las de la tabla', () => {
    load();
    // Hojas: cuatro con pestaña de índice más el cierre; la pestaña de cada hoja apunta a ella.
    const leaves = [...document.querySelectorAll('main > section.leaf')];
    expect(leaves.map((s) => s.id).filter(Boolean)).toEqual(SHEETS);
    expect(leaves.length).toBe(SHEETS.length + 1);
    expect(leaves.at(-1).classList.contains('leaf-close')).toBe(true);
    const tabs = [...document.querySelectorAll('.itabs .itab')];
    expect(tabs.map((t) => t.dataset.sheet)).toEqual(SHEETS);
    for (const tab of tabs) expect(tab.getAttribute('href')).toBe(`#${tab.dataset.sheet}`);
    // Carpeta: pestaña con el logo y el nombre, y el selector de idioma.
    const tab = document.querySelector('.folder-top .folder-tab');
    expect(tab.querySelector('img')).not.toBeNull();
    expect(tab.textContent.trim()).toBe('Clipito Lite');
    expect(document.querySelector('.folder-top [data-lang-switch].lang')).not.toBeNull();
    // Hero: un H1, la demo con sus cuatro pasos, un CTA a la app y la línea «gratis».
    expect(document.querySelectorAll('h1').length).toBe(1);
    expect(document.querySelectorAll('#overview .hero-grid .lede .lede-l').length).toBe(2);
    expect(document.querySelectorAll('#overview a.btn[data-open]').length).toBe(1);
    expect(document.querySelectorAll('.steps .step').length).toBe(4);
    // Seis imágenes con pie, dibujadas en HTML.
    const tiles = [...document.querySelectorAll('#features .tiles figure.tile')];
    expect(tiles.length).toBe(6);
    for (const tile of tiles) {
      expect(tile.querySelector('.mini .ms .pp, .mini .ms .merge'), tile.className).not.toBeNull();
      expect(tile.querySelector('figcaption b'), tile.className).not.toBeNull();
    }
    expect(tiles.map((t) => TILES.find((c) => t.querySelector(`.mini.${c}`)))).toEqual(TILES);
    expect(document.querySelectorAll('.priv .pv').length).toBe(3);
    // Tarjetas: Gratis y Con tu clave, cada una con su botón a la app.
    const plans = [...document.querySelectorAll('#free .plans .plan')];
    expect(plans.map((p) => p.classList.contains('plan-free') ? 'free' : p.classList.contains('plan-pro') ? 'key' : '?')).toEqual(['free', 'key']);
    for (const plan of plans) expect(plan.querySelector('a.btn[data-open]')).not.toBeNull();
    expect(document.querySelector('.plan-free a.btn').classList.contains('btn-ghost')).toBe(true);
    // Preguntas plegables.
    expect(document.querySelectorAll('#faq .faq details').length).toBe(8);
    for (const d of document.querySelectorAll('#faq details')) expect(d.querySelector('summary + .ans')).not.toBeNull();
    // Pie: marca más tres columnas, y una sola línea de base sin datos de empresa.
    expect(document.querySelectorAll('footer .foot-brand').length).toBe(1);
    expect(document.querySelectorAll('footer .foot-col').length).toBe(3);
    expect(document.querySelector('footer .foot-base').textContent.trim()).toBe('© 2026 Clipito Lite');
    // Lo que se quita.
    for (const gone of ['.platforms', '.priv-row', '.priv-link', '.plan-plus', 'video', 'figure.shot', '#compare', '[data-compare]', '[data-soon]', 'script:not([src])', '[data-spaces]']) {
      expect(document.querySelectorAll(gone).length, gone).toBe(0);
    }
    expect(html).not.toMatch(/application\/ld\+json|hreflang|og:image|<video|\.mp4|\.webm|\/landing\/media\//);
  });

  it('tres clips, uno en cada sitio de la fuente, decorativos', () => {
    load();
    const clips = [...document.querySelectorAll('svg.clip')];
    expect(clips.map((c) => [...c.classList].find((n) => n.startsWith('c-')))).toEqual(['c-tile', 'c-plan', 'c-close']);
    expect(clips[0].closest('.pic-scan')).not.toBeNull();
    expect(clips[1].closest('.plan-pro')).not.toBeNull();
    expect(clips[2].closest('.leaf-close')).not.toBeNull();
    for (const clip of clips) expect(clip.closest('#demo')).toBeNull();
  });

  it('la demo es una imagen con etiqueta y las pestañas de pasos son role=tab con su estado', () => {
    load();
    const demo = document.getElementById('demo');
    expect(demo.getAttribute('role')).toBe('img');
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      expect(demo.getAttribute('aria-label'), lang).toBe(STRINGS[lang].demoLabel);
      expect(demo.getAttribute('aria-label').length).toBeGreaterThan(10);
    }
    expect(STRINGS.en.demoLabel).not.toBe(STRINGS.es.demoLabel);
    const list = document.querySelector('.steps');
    expect(list.getAttribute('role')).toBe('tablist');
    const steps = [...list.querySelectorAll('.step')];
    expect(steps.map((s) => s.getAttribute('role'))).toEqual(['tab', 'tab', 'tab', 'tab']);
    expect(steps.map((s) => s.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(steps.every((s) => s.tagName === 'BUTTON' && s.type === 'button')).toBe(true);
    // El documento de la demo es uno de los PDF de muestra.
    expect(demo.textContent).toMatch(/alquiler-trastero-gnomos/);
    const samples = readdirSync(resolve(__dirname, '../../docs/samples/funny'));
    expect(samples).toContain('alquiler-trastero-gnomos.pdf');
    for (const name of [...demo.querySelectorAll('.side-i')].map((i) => i.textContent.trim())) {
      expect(samples.some((f) => f.startsWith(name)), name).toBe(true);
    }
  });

  it('cada enlace a la app lleva a /app/ en cada idioma', () => {
    load();
    const opens = [...document.querySelectorAll('a[data-open]')];
    expect(opens.length).toBeGreaterThanOrEqual(5); // hero, dos tarjetas, cierre y pie
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/');
    applyLang(document, 'en');
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/?lang=en');
    applyLang(document, 'es');
    for (const open of opens) expect(open.getAttribute('href')).toBe('/app/');
  });
});

describe('contenido', () => {
  it('no menciona funciones que la app no tiene en ningún idioma', () => {
    const banned = {
      es: /pr[oó]ximamente|\bmac\b|suscripci|\bplus\b|plantilla|enviar a firmar|env[ií]a(?:r|s)? (?:a|para) firma|otros firmantes|esperar a (?:los )?firmantes|descarga(?:r)? (?:la|una|nuestra) app|\bespacios?\b|precios?\b|planes? de pago|de pago\b|premium|\bpro\b/i,
      en: /coming soon|\bmac\b|subscription|\bplus\b|templates?\b|send (?:it )?(?:for|to) sign|other signers|wait(?:ing)? for signers|download (?:the|our) app|\bspaces?\b|pricing|\bprices?\b|paid plans?|premium|\bpro\b/i,
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(readable(), lang).not.toMatch(banned[lang]);
      // Todo lo que cuesta algo es 0 €: ninguna otra cifra de dinero en las tarjetas.
      const plans = document.querySelector('.plans').textContent;
      expect([...plans.matchAll(/(?:(\d[\d.,]*)\s*(?:€|\$|eur|usd)|[€$]\s*(\d[\d.,]*))/gi)].map((m) => m[1] ?? m[2]), lang).toEqual(['0']);
    }
    // Cada clave de texto, sin pasar por el DOM.
    for (const lang of ['es', 'en']) {
      for (const [key, value] of Object.entries(STRINGS[lang])) expect(value, `${lang} ${key}`).not.toMatch(/pr[oó]ximamente|coming soon|\bmac\b/i);
    }
  });

  it('la landing no anuncia enviar a firmar ni esperar a otros firmantes', () => {
    const forbidden = {
      es: /enviar[^.]*firm|env[ií]a[^.]*firm|a otros|otros firmantes|firmantes|esperar|espera a|varias personas|solicitud de firma/i,
      en: /send[^.]*sign|sent for sign|other signers|signers|for others|others (?:to )?sign|wait(?:ing)? for|several people|signature request/i,
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(readable(), lang).not.toMatch(forbidden[lang]);
      for (const [key, value] of Object.entries(STRINGS[lang])) expect(value, `${lang} ${key}`).not.toMatch(forbidden[lang]);
    }
  });

  it('solo presenta las funciones reales: abrir y ordenar, rellenar, firmar, firma digital, pedirlo, OCR, tu clave y borrar', () => {
    const must = {
      es: [/Word/i, /rellena/i, /firma/i, /FNMT/, /\.p12|certificado/i, /IA/, /escaneos/i, /clave de Anthropic/i, /Olvidar/i],
      en: [/Word/i, /fill/i, /sign/i, /FNMT/, /\.p12|certificate/i, /AI/, /scans/i, /Anthropic key/i, /Forget/i],
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const text = readable();
      for (const re of must[lang]) expect(text, `${lang} ${re}`).toMatch(re);
    }
  });

  it('el pedir con tus palabras lleva la etiqueta de IA en la imagen y en la demo', () => {
    load();
    const label = { es: 'IA', en: 'AI' };
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      expect(document.querySelector('.pic-ask').closest('.tile').querySelector('figcaption .ai').textContent.trim(), lang).toBe(label[lang]);
      expect(document.querySelector('.pic-ask .postit .ai').textContent.trim(), lang).toBe(label[lang]);
      expect(document.querySelector('#aska .ai').textContent.trim(), lang).toBe(label[lang]);
    }
  });

  it('el H1, el title y la meta description son los del papeleo en cada idioma', () => {
    const words = { es: [/asistente/i, /papeleo/i], en: [/assistant/i, /paperwork/i] };
    // Estáticos: español.
    const title = html.match(/<title>([^<]*)<\/title>/)[1];
    const desc = html.match(/<meta name="description" content="([^"]*)"/)[1];
    expect(title).toBe(STRINGS.es.title);
    expect(desc).toBe(STRINGS.es.meta);
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const h1 = document.querySelector('h1').textContent;
      expect(h1, lang).toBe(STRINGS[lang].lead);
      for (const w of words[lang]) expect(h1, lang).toMatch(w);
      expect(document.title, lang).toBe(STRINGS[lang].title);
      expect(document.querySelector('meta[name="description"]').getAttribute('content'), lang).toBe(STRINGS[lang].meta);
      for (const w of words[lang]) expect(`${document.title} ${STRINGS[lang].meta}`, lang).toMatch(w);
      expect(readable(), lang).not.toMatch(/editor de pdf|pdf editor/i);
    }
    expect(STRINGS.en.title).not.toMatch(/papeleo/i);
    expect(STRINGS.en.meta).not.toMatch(/papeleo/i);
  });

  it('el pie enlaza las cuatro páginas legales, el código y la política de IA en cada idioma, sin datos de empresa', () => {
    load();
    const hrefs = () => [...document.querySelectorAll('footer a')].map((a) => a.getAttribute('href'));
    expect(hrefs()).toContain(AI_URL);
    expect(hrefs()).toContain(REPO_URL);
    expect(hrefs()).toEqual(expect.arrayContaining(LEGAL));
    applyLang(document, 'en');
    expect(hrefs()).toEqual(expect.arrayContaining(LEGAL.map((r) => `${r}?lang=en`)));
    for (const r of LEGAL) expect(hrefs()).not.toContain(r);
    expect(hrefs()).toContain(AI_URL); // los enlaces externos no llevan idioma
    applyLang(document, 'es');
    expect(hrefs()).toEqual(expect.arrayContaining(LEGAL));
    for (const r of LEGAL) expect(hrefs()).not.toContain(`${r}?lang=en`);
    for (const lang of ['es', 'en']) {
      applyLang(document, lang);
      const foot = document.querySelector('footer').textContent;
      expect(foot, lang).not.toMatch(/\bCIF\b|\bNIF\b|S\.L\.|domicilio social|\[pendiente\]|@\w+\.\w+/i);
    }
  });

  it('bajo las funciones hay un botón píldora a /privacidad con el idioma', () => {
    load();
    const row = document.querySelector('#features .more-row');
    expect(row).not.toBeNull();
    expect(document.querySelectorAll('.more-link').length).toBe(1);
    const link = row.querySelector('a.more-link');
    expect(link).not.toBeNull();
    expect(link.querySelector('svg')).not.toBeNull(); // la flecha
    applyLang(document, 'en');
    expect(link.getAttribute('href')).toBe('/privacidad?lang=en');
    expect(link.textContent.trim()).toBe(STRINGS.en.dataMore);
    applyLang(document, 'es');
    expect(link.getAttribute('href')).toBe('/privacidad');
    expect(link.textContent.trim()).toBe(STRINGS.es.dataMore);
    // Píldora: radio completo y sin subrayado en ningún estado.
    const pill = plainCss.match(/\.more-link\s*\{([^}]*)\}/)[1];
    expect(pill).toMatch(/border-radius:\s*999px/);
    expect(pill).toMatch(/text-decoration:\s*none/);
    expect(plainCss).toMatch(/\.more-link:visited[^{]*\{[^}]*text-decoration:\s*none/);
  });
});

describe('idioma', () => {
  it('con lang=en traduce cada clave y cambia el enlace de idioma', () => {
    expect(langFrom('?lang=en')).toBe('en');
    expect(langFrom('')).toBe('es');
    expect(langFrom('?lang=')).toBe('es');
    expect(langFrom('?lang=fr')).toBe('es');
    expect(Object.keys(STRINGS.en).sort()).toEqual(Object.keys(STRINGS.es).sort());
    load();
    applyLang(document, 'en');
    expect(document.documentElement.lang).toBe('en');
    const keys = new Set();
    for (const el of document.querySelectorAll('[data-l]')) {
      keys.add(el.dataset.l);
      expect(STRINGS.en[el.dataset.l], el.dataset.l).toBeDefined();
      expect(el.textContent, el.dataset.l).toBe(STRINGS.en[el.dataset.l]);
    }
    for (const el of document.querySelectorAll('[data-l-label]')) {
      keys.add(el.dataset.lLabel);
      expect(STRINGS.en[el.dataset.lLabel], el.dataset.lLabel).toBeDefined();
      expect(el.getAttribute('aria-label'), el.dataset.lLabel).toBe(STRINGS.en[el.dataset.lLabel]);
    }
    for (const el of document.querySelectorAll('[data-l-alt]')) {
      keys.add(el.dataset.lAlt);
      expect(el.getAttribute('alt'), el.dataset.lAlt).toBe(STRINGS.en[el.dataset.lAlt]);
    }
    expect(keys.size).toBeGreaterThan(80);
    // Las claves de interfaz que cambian con el idioma no se quedan en español.
    for (const key of ['lead', 'open', 'featT', 'closeT', 'demoLabel', 'q1', 'a1', 'tFillT', 'stepFillT']) expect(STRINGS.en[key], key).not.toBe(STRINGS.es[key]);
    const sw = document.querySelector('[data-lang-switch]');
    expect(sw.getAttribute('href')).toBe('/');
    expect(sw.textContent).toBe('Español');
    applyLang(document, 'es');
    expect(document.documentElement.lang).toBe('es');
    expect(sw.getAttribute('href')).toBe('/?lang=en');
    expect(sw.textContent).toBe('English');
  });

  it('todas las claves del HTML tienen texto en español y es el texto por omisión', () => {
    load();
    for (const el of document.querySelectorAll('[data-l]')) {
      expect(STRINGS.es[el.dataset.l], el.dataset.l).toBeDefined();
      expect(el.textContent.trim(), el.dataset.l).toBe(STRINGS.es[el.dataset.l]);
    }
    for (const el of document.querySelectorAll('[data-l-label]')) {
      expect(el.getAttribute('aria-label'), el.dataset.lLabel).toBe(STRINGS.es[el.dataset.lLabel]);
    }
  });

  it('cada clave de strings.js la usa el HTML, la demo o el JS', () => {
    const demo = readFileSync(resolve(__dirname, 'demo.js'), 'utf8');
    const used = new Set([...html.matchAll(/data-l(?:-label|-alt)?="([^"]+)"/g)].map((m) => m[1]));
    for (const key of Object.keys(STRINGS.es)) {
      if (used.has(key)) continue;
      expect(demo.includes(`'${key}'`) || demo.includes(`.${key}`) || ['title', 'meta'].includes(key), key).toBe(true);
    }
  });
});

describe('RF-10: botones y pestañas sin subrayado', () => {
  const STATES = /:(?:hover|focus-visible|focus-within|focus|visited|active|link|any-link)/g;
  const rules = [...plainCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

  it('los botones y pestañas declaran text-decoration none y ninguna regla los subraya', () => {
    load();
    // La base: todo enlace sin subrayado.
    const base = rules.find((r) => r.sel === 'a');
    expect(base.body).toMatch(/text-decoration:\s*none/);
    const buttons = [...document.querySelectorAll('a.btn, .more-link, .lang, .folder-tab, .itab')];
    expect(buttons.length).toBe(11); // cuatro botones (hero, dos tarjetas y cierre), el botón píldora, el selector, la pestaña de la carpeta y cuatro de índice
    for (const cls of ['.btn', '.more-link', '.lang', '.folder-tab', '.itab']) expect(buttons.some((b) => b.matches(cls)), cls).toBe(true);
    expect(buttons.some((b) => b.matches('a.btn[data-open]') && b.querySelector('[data-l="open"]'))).toBe(true);

    const offenders = [];
    for (const { sel, body } of rules) {
      const underline = body.match(/text-decoration(?:-line)?\s*:\s*([^;]+)/g)?.some((d) => /underline|overline|line-through/.test(d));
      if (!underline) continue;
      for (const one of sel.split(',')) {
        const stripped = one.replace(STATES, '').trim();
        if (!stripped || /::/.test(stripped)) continue;
        let hit = false;
        try { hit = buttons.some((b) => b.closest(stripped) !== null); } catch { hit = false; }
        if (hit) offenders.push(one.trim());
      }
    }
    expect(offenders).toEqual([]);
    // Y ninguna regla de estado de esos elementos pide subrayar con text-decoration-line ni border-bottom de pestaña.
    for (const { sel, body } of rules) {
      if (/^\.(?:btn|more-link|lang|folder-tab|itab)(?:[:.\s,]|$)/.test(sel)) expect(body, sel).not.toMatch(/underline|text-decoration-line:\s*(?!none)/);
    }
  });

  it('el hover es el de clipito.app: fondo más claro y flecha que avanza en .btn, color en el selector y las pestañas', () => {
    const rule = (sel) => rules.filter((r) => r.sel.split(',').map((s) => s.trim()).includes(sel)).map((r) => r.body).join(';');
    expect(rule('.btn:hover')).toMatch(/background:\s*#fff/);
    expect(rule('.btn:hover svg')).toMatch(/transform:\s*translateX\(2px\)/);
    expect(rule('.lang:hover')).toMatch(/color:\s*var\(--text\)/);
    expect(rule('.itab:hover')).toMatch(/color:/);
    for (const sel of ['.btn:hover', '.lang:hover', '.itab:hover']) {
      for (const m of rule(sel).matchAll(/text-decoration(?:-line)?\s*:\s*([^;]+)/g)) expect(m[1].trim(), sel).toBe('none');
    }
  });
});

describe('CSP y capas', () => {
  it('el HTML, el CSS y el JS cumplen la CSP de netlify.toml', () => {
    const dirs = csp();
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    const origin = (url) => new URL(url).origin;
    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    expect(scripts).toEqual(['/landing/landing.js']);
    const sheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map((m) => m[1]);
    expect(sheets.length).toBeGreaterThanOrEqual(2);
    for (const href of sheets) {
      if (href.startsWith('/')) continue;
      expect(dirs['style-src'], href).toContain(origin(href));
    }
    // Fuentes: Inter (400, 500 y 600) y Caveat desde Google Fonts, y ningún fichero de fuente propio.
    const fonts = sheets.find((h) => h.includes('fonts.googleapis.com'));
    expect(fonts).toMatch(/family=Inter:wght@400;500;600/);
    expect(fonts).toMatch(/family=Caveat/);
    expect(readdirSync(resolve(__dirname)).filter((f) => /\.(woff2?|ttf|otf)$/.test(f))).toEqual([]);
    for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      if (m[1].startsWith('data:') || m[1].startsWith('blob:') || m[1].startsWith('/')) continue;
      expect(dirs['img-src'], m[1]).toContain(origin(m[1]));
    }
    for (const m of plainCss.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const url = m[1];
      // %23 es la referencia a un filtro dentro de un SVG en data:, no una URL.
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('/') || url.startsWith('#') || url.startsWith('%23')) continue;
      const kind = /\.(woff2?|ttf|otf)(\?|$)/.test(url) ? 'font-src' : 'img-src';
      expect(dirs[kind], url).toContain(origin(url));
    }
    for (const m of plainCss.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)/g)) {
      if (m[1].startsWith('/')) continue;
      expect(dirs['style-src'], m[1]).toContain(origin(m[1]));
    }
    // Estilos en línea: la CSP los permite (style-src 'unsafe-inline') o no hay ninguno.
    if (!dirs['style-src'].includes("'unsafe-inline'")) expect(html).not.toMatch(/\sstyle="|<style/);
    for (const name of ['landing.js', 'demo.js']) {
      const js = readFileSync(resolve(__dirname, name), 'utf8');
      expect(js, name).not.toMatch(/\bfetch\(|XMLHttpRequest|\beval\(|new Function|document\.write|importScripts|\.innerHTML\s*=|insertAdjacentHTML/);
    }
    expect(html).not.toMatch(/\bfetch\(|XMLHttpRequest/);
  });

  it('la CSP de netlify.toml sigue permitiendo solo lo que la landing usa', () => {
    const dirs = csp();
    expect(dirs['script-src']).not.toContain("'unsafe-inline'");
    expect(dirs['script-src']).toContain("'self'");
    expect(dirs['font-src']).toContain('https://fonts.gstatic.com');
    expect(dirs['style-src']).toContain('https://fonts.googleapis.com');
    expect(dirs['img-src']).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:']));
  });

  it('web/landing no importa de web/src', () => {
    const files = readdirSync(__dirname).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
    expect(files.sort()).toEqual(['demo.js', 'landing.js', 'strings.js']);
    for (const f of files) {
      const src = readFileSync(resolve(__dirname, f), 'utf8');
      const imports = [...src.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);
      for (const spec of imports) {
        expect(spec, `${f} importa ${spec}`).toMatch(/^\.\/[\w-]+\.js$/);
        expect(spec).not.toMatch(/src\//);
      }
    }
    // Y la app no importa de la landing.
    const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(resolve(dir, e.name)) : [resolve(dir, e.name)]));
    for (const f of walk(resolve(__dirname, '../src')).filter((p) => /\.(js|css|html)$/.test(p))) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/landing\//);
    }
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

  it('cada hoja y cada .rv se observan y suben al verse por primera vez', () => {
    load();
    const watchers = [];
    const IO = class {
      constructor(fn) { this.fn = fn; this.seen = []; this.gone = []; watchers.push(this); }
      observe(el) { this.seen.push(el); }
      unobserve(el) { this.gone.push(el); }
    };
    expect(startMotion(document, { IntersectionObserver: IO, matchMedia: matchMedia(false) })).toBe(true);
    const [reveal, rise] = watchers;
    expect(reveal.seen.length).toBe(document.querySelectorAll('.rv').length);
    expect(rise.seen).toEqual([...document.querySelectorAll('.leaf')]);
    reveal.fn([{ isIntersecting: false, target: reveal.seen[0] }]);
    expect(reveal.seen[0].classList.contains('in')).toBe(false);
    reveal.fn([{ isIntersecting: true, target: reveal.seen[0] }]);
    expect(reveal.seen[0].classList.contains('in')).toBe(true);
    expect(reveal.gone).toEqual([reveal.seen[0]]);
    rise.fn([{ isIntersecting: true, target: rise.seen[1] }]);
    expect(rise.seen[1].classList.contains('in')).toBe(true);
    expect(rise.gone).toEqual([rise.seen[1]]);
    document.documentElement.classList.remove('js');
  });

  it('el CSS solo oculta .rv y .leaf bajo .js y tiene un bloque de movimiento reducido', () => {
    const hidden = [...plainCss.matchAll(/([^{}]*\.(?:rv|leaf)\b[^{}]*)\{[^}]*(?:opacity:\s*0|translateY)[^}]*\}/g)].map((m) => m[1].trim());
    expect(hidden.length).toBeGreaterThan(0);
    for (const sel of hidden) {
      if (/@media/.test(sel)) continue;
      expect(sel, sel).toMatch(/\.js\s|\.in\b|^\s*@/);
    }
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    const reduced = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    expect(reduced).toMatch(/animation|transition/);
  });
});

describe('arranques', () => {
  it('startFolder pone delante la pestaña de la hoja que se ve en el centro', () => {
    load();
    const watchers = [];
    const IO = class {
      constructor(fn) { this.fn = fn; this.seen = []; watchers.push(this); }
      observe(el) { this.seen.push(el); }
    };
    expect(startFolder(document, { IntersectionObserver: IO })).toBe(true);
    const on = () => [...document.querySelectorAll('.itab.on')].map((t) => t.dataset.sheet);
    expect(on()).toEqual(['overview']);
    expect(watchers[0].seen.map((s) => s.id)).toEqual(SHEETS);
    watchers[0].fn([{ isIntersecting: true, target: document.getElementById('free') }]);
    expect(on()).toEqual(['free']);
    expect(document.querySelector('.itab[data-sheet="free"]').getAttribute('aria-current')).toBe('true');
    expect(document.querySelector('.itab[data-sheet="overview"]').hasAttribute('aria-current')).toBe(false);
    watchers[0].fn([{ isIntersecting: false, target: document.getElementById('faq') }]);
    expect(on()).toEqual(['free']);
  });

  it('startFaq abre y cierra las preguntas con transición, y a la vez con movimiento reducido', () => {
    load();
    const anims = [];
    Element.prototype.animate = function animate(frames, options) { const an = { el: this, frames, options, onfinish: null }; anims.push(an); return an; };
    const win = { matchMedia: () => ({ matches: false }) };
    expect(startFaq(document, win)).toBe(8);
    const item = document.querySelector('.faq details');
    const summary = item.querySelector('summary');
    expect(item.open).toBe(false);
    summary.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(item.open).toBe(true);
    expect(anims.at(-1).options.duration).toBe(520);
    anims.at(-1).onfinish();
    summary.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(item.open).toBe(true); // se cierra al acabar la transición
    expect(anims.at(-1).options.duration).toBe(360);
    anims.at(-1).onfinish();
    expect(item.open).toBe(false);
    // Reducido: el navegador abre y cierra sin más; ningún escuchador.
    load();
    const before = anims.length;
    expect(startFaq(document, { matchMedia: () => ({ matches: true }) })).toBe(8);
    const s2 = document.querySelector('.faq details summary');
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    s2.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    expect(anims.length).toBe(before);
    delete Element.prototype.animate;
  });

  it('startFit escala cada imagen a su contenedor con --k', () => {
    load();
    const minis = [...document.querySelectorAll('.mini')];
    expect(minis.length).toBe(6);
    Object.defineProperty(minis[0], 'clientWidth', { value: 180, configurable: true });
    expect(startFit(document, {})).toBe(6);
    expect(minis[0].style.getPropertyValue('--k')).toBe('0.5');
    expect(minis[1].style.getPropertyValue('--k')).toBe('1'); // sin medida: tamaño de dibujo
    const watched = [];
    const RO = class { constructor(fn) { this.fn = fn; RO.last = this; } observe(el) { watched.push(el); } };
    startFit(document, { ResizeObserver: RO });
    expect(watched).toEqual(minis);
    Object.defineProperty(minis[2], 'clientWidth', { value: 720, configurable: true });
    RO.last.fn([{ target: minis[2] }]);
    expect(minis[2].style.getPropertyValue('--k')).toBe('2');
  });

  it('startFill vacía cada campo y lo vuelve a escribir al pasar el ratón; con movimiento reducido no toca nada', async () => {
    load();
    const box = document.querySelector('.pp-box');
    const value = box.firstChild.textContent;
    const win = { matchMedia: () => ({ matches: true }), setTimeout: (fn) => { fn(); return 0; } };
    expect(startFill(document, win)).toBe(true);
    document.querySelector('.pic-fill').closest('.tile').dispatchEvent(new MouseEvent('mouseenter'));
    expect(box.firstChild.textContent).toBe(value);
    load();
    const ok = { matchMedia: () => ({ matches: false }), setTimeout: (fn) => { fn(); return 0; } };
    const seen = [];
    const node = document.querySelector('.pp-box').firstChild;
    const full = node.textContent;
    expect(startFill(document, ok)).toBe(true);
    const tile = document.querySelector('.pic-fill').closest('.tile');
    const watch = new MutationObserver(() => seen.push(node.textContent));
    watch.observe(node, { characterData: true });
    tile.dispatchEvent(new MouseEvent('mouseenter'));
    await new Promise((r) => setTimeout(r, 50));
    watch.disconnect();
    expect(seen).toContain('');
    expect(node.textContent).toBe(full);
  });

  it('los arranques sin sus elementos no fallan y no devuelven nada', () => {
    document.body.innerHTML = '<main><p>vacío</p></main>';
    const win = { matchMedia: () => ({ matches: false }), IntersectionObserver: class { observe() {} } };
    expect(startFolder(document, win)).toBe(false);
    expect(startFaq(document, win)).toBe(0);
    expect(startFit(document, win)).toBe(0);
    expect(startFill(document, win)).toBe(false);
    expect(startMotion(document, win)).toBe(true);
    document.documentElement.classList.remove('js');
  });

  it('boot avisa por consola de lo que falla y el resto sigue', async () => {
    load();
    document.getElementById('sigpath').remove(); // la demo no puede arrancar
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.resetModules();
    await import('./landing.js');
    expect(warn.mock.calls.some((c) => c[0] === 'demo')).toBe(true);
    expect(warn.mock.calls.some((c) => c[0] !== 'demo')).toBe(false);
    expect(document.documentElement.lang).toBe('es');
    expect(document.querySelectorAll('.itab.on').length).toBe(1);
    expect(document.querySelector('.mini').style.getPropertyValue('--k')).not.toBe('');
    // Los clips se armaron después del fallo: un pointerdown con el botón principal se cancela.
    const ev = new MouseEvent('pointerdown', { button: 0, bubbles: true, cancelable: true, clientX: 1, clientY: 1 });
    document.querySelector('svg.clip').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    warn.mockRestore();
  });
});
