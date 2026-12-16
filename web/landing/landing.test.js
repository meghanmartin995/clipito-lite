import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyLang, langFrom, startFaq, startFill, startFit, startFolder, startMotion, startWake } from './landing.js';
import { STRINGS } from './strings.js';
import { isApiAwake, resetApiWake } from '../src/api-wake.js';

// landing.js despierta la API al cargarse: aquí /healthz lo contesta un fetch falso, sin red.
const healthz = vi.hoisted(() => {
  const fake = vi.fn(async () => ({ status: 200 }));
  vi.stubGlobal('fetch', fake);
  return fake;
});

const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8');
const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8');
const plainCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
const netlify = readFileSync(resolve(__dirname, '../../netlify.toml'), 'utf8');
const AI_URL = 'https://github.com/meghanmartin995/clipito-lite/blob/main/docs/ai-act.md';
const REPO_URL = 'https://github.com/meghanmartin995/clipito-lite';
const LEGAL = ['/legal', '/privacidad', '/cookies', '/condiciones'];
const SHEETS = ['overview', 'features', 'free', 'faq', 'project'];
const TILES = ['pic-fill', 'pic-place', 'pic-sign', 'pic-ask', 'pic-cert', 'pic-open'];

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
    // Hojas: cinco con pestaña de índice más el cierre; la pestaña de cada hoja apunta a ella.
    const leaves = [...document.querySelectorAll('main > section.leaf')];
    expect(leaves.map((s) => s.id).filter(Boolean)).toEqual(SHEETS);
    expect(leaves.length).toBe(SHEETS.length + 1);
    expect(leaves.at(-1).classList.contains('leaf-close')).toBe(true);
    const tabs = [...document.querySelectorAll('.itabs .itab')];
    expect(tabs.map((t) => t.dataset.sheet)).toEqual(SHEETS);
    for (const tab of tabs) expect(tab.getAttribute('href')).toBe(`#${tab.dataset.sheet}`);
    // Carpeta: pestaña con el logo y el nombre, y ningún selector de idioma en la cabecera.
    const tab = document.querySelector('.folder-top .folder-tab');
    expect(tab.querySelector('img')).not.toBeNull();
    expect(tab.textContent.trim()).toBe('Clipito Lite');
    expect(document.querySelectorAll('.folder-top [data-lang-switch], .folder-top .lang, .folder-actions').length).toBe(0);
    // Hero: un H1, la demo con sus cuatro pasos, un CTA a la app y un solo subtítulo.
    expect(document.querySelectorAll('h1').length).toBe(1);
    expect(document.querySelectorAll('#overview .hero-grid .lede .lede-l').length).toBe(1);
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
    // Sin sección de tus datos.
    expect(document.querySelectorAll('.priv, .priv3, .pv, .more-row, .more-link').length).toBe(0);
    // Tarjetas: Gratis y Con tu clave, cada una con su botón a la app.
    const plans = [...document.querySelectorAll('#free .plans .plan')];
    expect(plans.map((p) => p.classList.contains('plan-free') ? 'free' : p.classList.contains('plan-pro') ? 'key' : '?')).toEqual(['free', 'key']);
    for (const plan of plans) expect(plan.querySelector('a.btn[data-open]')).not.toBeNull();
    expect(document.querySelector('.plan-free a.btn').classList.contains('btn-ghost')).toBe(true);
    // Preguntas plegables: las ocho de siempre más la de quien firma.
    expect(document.querySelectorAll('#faq .faq details').length).toBe(9);
    for (const d of document.querySelectorAll('#faq details')) expect(d.querySelector('summary + .ans')).not.toBeNull();
    // Pie: marca más tres columnas, y una sola línea de base sin datos de empresa, con el enlace de idioma.
    expect(document.querySelectorAll('footer .foot-brand').length).toBe(1);
    expect(document.querySelectorAll('footer .foot-col').length).toBe(3);
    expect(document.querySelector('footer .foot-base span').textContent.trim()).toBe('© 2026 Clipito Lite');
    expect(document.querySelectorAll('footer .foot-base [data-lang-switch].lang').length).toBe(1);
    expect(document.querySelectorAll('[data-lang-switch]').length).toBe(1);
    // Lo que se quita.
    for (const gone of ['.platforms', '.priv-row', '.priv-link', '.plan-plus', 'video', 'figure.shot', '#compare', '[data-compare]', '[data-soon]', 'script:not([src])', '[data-spaces]']) {
      expect(document.querySelectorAll(gone).length, gone).toBe(0);
    }
    expect(html).not.toMatch(/application\/ld\+json|hreflang|og:image|<video|<source|\.webm|\/landing\/media\//);
    // El único .mp4 es el enlace al vídeo de la demo en la hoja Proyecto, nunca un vídeo incrustado.
    expect([...html.matchAll(/[^"]*\.mp4/g)].map((m) => m[0])).toEqual(['https://lite.clipito.app/demo/clipito-demo.mp4']);
  });

  it('tres clips, uno en cada sitio de la fuente, decorativos', () => {
    load();
    const clips = [...document.querySelectorAll('svg.clip')];
    expect(clips.map((c) => [...c.classList].find((n) => n.startsWith('c-')))).toEqual(['c-tile', 'c-plan', 'c-close']);
    expect(clips[0].parentElement.matches('.pic-open .merge')).toBe(true);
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
      es: /pr[oó]ximamente|\bmac\b|suscripci|\bplus\b|plantilla|otros firmantes|esperar a (?:los )?firmantes|descarga(?:r)? (?:la|una|nuestra) app|\bespacios?\b|precios?\b|planes? de pago|de pago\b|premium|\bpro\b/i,
      en: /coming soon|\bmac\b|subscription|\bplus\b|templates?\b|other signers|wait(?:ing)? for signers|download (?:the|our) app|\bspaces?\b|pricing|\bprices?\b|paid plans?|premium|\bpro\b/i,
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(readable(), lang).not.toMatch(banned[lang]);
      // Las únicas cifras de dinero de las tarjetas son 0 € y el coste por petición con tu clave (menos de 0,001 $).
      const plans = document.querySelector('.plans').textContent;
      expect([...plans.matchAll(/(?:(\d[\d.,]*)\s*(?:€|\$|eur|usd)|[€$]\s*(\d[\d.,]*))/gi)].map((m) => m[1] ?? m[2]), lang).toEqual(['0', lang === 'es' ? '0,001' : '0.001']);
    }
    // Cada clave de texto, sin pasar por el DOM.
    for (const lang of ['es', 'en']) {
      for (const [key, value] of Object.entries(STRINGS[lang])) expect(value, `${lang} ${key}`).not.toMatch(/pr[oó]ximamente|coming soon|\bmac\b/i);
    }
  });

  it('lo que la landing dice de enviar a firmar coincide con su especificación en cada idioma', () => {
    // Lo que no se promete: recordatorios, que Clipito abra WhatsApp o mande correos, varios firmantes, cuentas, plantillas.
    const forbidden = {
      es: /recordatorio|recuerd|abre WhatsApp|abrir WhatsApp|manda(?:mos|rá)? (?:un |el )?correo|env[ií]a(?:mos|rá)? (?:un |el )?correo|a la vez|varios firmantes|varias personas|firmantes|cuentas|crea(?:s|mos)? una cuenta|plantilla|validez (?:legal )?(?:cualificada|reforzada)/i,
      en: /reminder|remind |opens? WhatsApp|sends? (?:an |the )?email|at the same time|several signers|multiple signers|several people|signers|accounts|create an account|template|qualified signature/i,
    };
    const must = {
      es: { image: /enlace[^.]*m[oó]vil/i, q: /firma\b.*necesita Clipito o una cuenta/i, a: [/Enviar/, /enlace/, /WhatsApp/, /correo/, /no lo env[ií]a por ti/, /m[oó]vil/, /sin cuenta/, /registro de firma/, /huella/], store: /cifrado[^.]*7 días[^.]*30 días/ },
      en: { image: /link[^.]*phone/i, q: /signing need Clipito or an account/i, a: [/Send/, /link/, /WhatsApp/, /email/, /does not send it for you/, /phone/, /no account/, /signature record/, /fingerprint/], store: /encrypted[^.]*7 days[^.]*30 days/ },
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const text = readable();
      expect(text, lang).not.toMatch(forbidden[lang]);
      for (const [key, value] of Object.entries(STRINGS[lang])) expect(value, `${lang} ${key}`).not.toMatch(forbidden[lang]);
      const S = STRINGS[lang];
      // La imagen «Envíalo a firmar» de la rejilla: dos líneas de firma, la segunda con la bandera y su tinta que llega después.
      const tile = document.querySelector('.pic-sign').closest('.tile');
      expect(tile.querySelector('figcaption b').textContent.trim(), lang).toBe(S.tSendT);
      expect(tile.querySelector('figcaption').textContent, lang).toMatch(must[lang].image);
      expect(tile.querySelectorAll('.pp-send .pp-sigline').length, lang).toBe(2);
      expect(tile.querySelectorAll('.pp-send .pp-sigline.later .ink-later').length, lang).toBe(1);
      // La lengüeta «Firma aquí» ya no está en Envíalo a firmar: es de Firma en su sitio, sobre la línea sin firmar.
      expect(tile.querySelector('.flag'), lang).toBeNull();
      const place = document.querySelector('.pic-place').closest('.tile');
      expect(place.querySelector('figcaption b').textContent.trim(), lang).toBe(S.tPlaceT);
      expect(place.querySelector('.pp-send .flag').textContent.trim(), lang).toBe(S.pSignFlag);
      expect(place.querySelectorAll('.pp-sigline .ink').length, lang).toBe(1);
      // El cuarto paso de la demo es Enviar, con su ventana, el estado de espera y el registro.
      const step = document.querySelector('.steps .step[data-i="3"]');
      expect(step.querySelector('b').textContent, lang).toBe(S.stepSendT);
      expect(document.querySelector('#tb-send-l').textContent, lang).toBe(S.dBtnSend);
      expect(document.querySelector('#sheet .sheet-h').textContent, lang).toBe(S.dSendH);
      expect(document.querySelector('#sheet-copy').textContent, lang).toBe(S.dSendCopy);
      expect(document.querySelector('#ins-status [data-l="dTlWait"]').textContent, lang).toMatch(/Laura/);
      expect(document.querySelector('#ins-status [data-l="dRecH"]').textContent, lang).toBe(S.dRecH);
      expect(document.querySelectorAll('#ins-status .tl li').length, lang).toBe(2); // solo esperando y firmado
      expect(document.querySelector('#ins-down'), lang).toBeNull();
      // La pregunta de quien firma y las respuestas sobre dónde se guarda y cuándo se sube.
      const q9 = [...document.querySelectorAll('#faq details')].find((d) => d.querySelector('[data-l="q9"]'));
      expect(q9.querySelector('summary').textContent, lang).toMatch(must[lang].q);
      for (const re of must[lang].a) expect(q9.querySelector('.ans').textContent, `${lang} ${re}`).toMatch(re);
      expect(S.a2, lang).toMatch(must[lang].store);
      expect(S.a7, lang).toMatch(must[lang].store);
      expect(S.a3, lang).toMatch(lang === 'es' ? /salvo que lo envíes a firmar/ : /unless you send it for signature/);
    }
  });

  it('solo presenta las funciones reales: abrir PDF, Word o fotos, rellenar, firmar, firma digital, pedirlo, tu clave y borrar', () => {
    const must = {
      es: [/Word/i, /rellena/i, /firma/i, /FNMT/, /\.p12|certificado/i, /IA/, /una foto/i, /clave de Anthropic/i, /Olvidar/i],
      en: [/Word/i, /fill/i, /sign/i, /FNMT/, /\.p12|certificate/i, /AI/, /a photo/i, /Anthropic key/i, /Forget/i],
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

  it('la landing no tiene caja de privacidad ni botón píldora y el pie enlaza /privacidad con el idioma', () => {
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(document.querySelectorAll('.priv, .priv3, .priv-points, .pv, .more-row, .more-link').length, lang).toBe(0);
      expect(document.querySelectorAll('#features > *').length).toBeGreaterThan(0);
      // Ni sus textos ni sus claves quedan.
      for (const key of ['privA', 'privAS', 'privB', 'privBS', 'privC', 'privCS', 'dataMore']) expect(STRINGS[lang][key], `${lang} ${key}`).toBeUndefined();
      expect(readable(), lang).not.toMatch(/se quedan en tu navegador|subir solo para convertir|olvidar lo borra todo|c[oó]mo se tratan tus datos|stay in your browser|uploaded only to convert|forget erases it all|how your details are handled/i);
      // La privacidad queda como enlace del pie, con el idioma.
      const link = document.querySelector('footer a[href^="/privacidad"]');
      expect(link, lang).not.toBeNull();
      expect(link.hasAttribute('data-keep-lang'), lang).toBe(true);
      expect(link.getAttribute('href'), lang).toBe(lang === 'en' ? '/privacidad?lang=en' : '/privacidad');
    }
    // El CSS no conserva sus reglas.
    expect(plainCss).not.toMatch(/\.priv\b|\.priv-points|\.priv3|\.pv\b|\.more-row|\.more-link/);
    // La hoja de funciones acaba en la rejilla de imágenes, sin hueco extra de la caja quitada.
    load();
    expect(document.querySelector('#features .wrap').lastElementChild.matches('.tiles')).toBe(true);
  });

  it('las tarjetas Gratis y Con tu clave de IA dicen sus límites (50 y 100) en cada idioma', () => {
    const per = { es: /50 peticiones al d[ií]a a la caja de IA en esta demo/, en: /50 requests a day to the AI box on this demo/ };
    const hundred = { es: /100 peticiones al d[ií]a/, en: /100 requests a day/ };
    const cost = { es: /0,001 \$/, en: /\$0\.001/ };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const S = STRINGS[lang];
      const free = document.querySelector('.plan-free');
      const key = document.querySelector('.plan-pro');
      // Una línea .alt bajo el precio en cada tarjeta, con su clave.
      expect(free.querySelectorAll('.alt').length, lang).toBe(1);
      expect(free.querySelector('.alt').dataset.l, lang).toBe('freeAlt');
      expect(key.querySelectorAll('.alt').length, lang).toBe(1);
      expect(key.querySelector('.alt').dataset.l, lang).toBe('keyAlt');
      expect(free.querySelector('.alt').textContent, lang).toBe(S.freeAlt);
      expect(key.querySelector('.alt').textContent, lang).toBe(S.keyAlt);
      // Gratis: todo es gratis y la caja de IA incluye 50 peticiones al día en esta demo.
      expect(free.querySelector('.plan-name').textContent, lang).toBe(S.freeName);
      expect(free.textContent, lang).toMatch(per[lang]);
      expect(free.textContent, lang).toMatch(lang === 'es' ? /gratis/i : /free/i);
      // Con tu clave de IA: la clave de Anthropic, se paga a Anthropic, coste por petición, solo en el navegador y 100 al día.
      expect(key.querySelector('.plan-name').textContent, lang).toBe(lang === 'es' ? 'Con tu clave de IA' : 'With your AI key');
      const kt = key.textContent;
      expect(kt, lang).toMatch(/Anthropic/);
      expect(kt, lang).toMatch(lang === 'es' ? /Pagas a Anthropic/ : /pay Anthropic/);
      expect(kt, lang).toMatch(cost[lang]);
      expect(kt, lang).toMatch(lang === 'es' ? /solo en tu navegador/ : /only in your browser/);
      expect(kt, lang).toMatch(hundred[lang]);
      // Cada punto de la lista dice una cosa y no repite la línea .alt; sin jerga.
      const points = [...document.querySelectorAll('.plan li')].map((li) => li.textContent.trim());
      expect(new Set(points).size, lang).toBe(points.length);
      for (const text of [S.freeAlt, S.keyAlt, ...points]) expect(text, lang).not.toMatch(/\bAPI\b|token|claude|sonnet|haiku|opus/i);
      // Los números son los del código: 50 por persona y 100 con clave, y la caja no dice otros límites por tarjeta.
      expect([...document.querySelector('.plans').textContent.matchAll(/(\d+) (?:peticiones|requests)/g)].map((m) => m[1]), lang).toEqual(['50', '100']);
    }
  });

  it('la hoja de preguntas y su pestaña se titulan Preguntas frecuentes y FAQ', () => {
    const want = { es: 'Preguntas frecuentes', en: 'FAQ' };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      expect(STRINGS[lang].faqT, lang).toBe(want[lang]);
      expect(STRINGS[lang].tabFaq, lang).toBe(want[lang]);
      expect(document.querySelector('#faq h2').textContent, lang).toBe(want[lang]);
      expect(document.querySelector('.itab[data-sheet="faq"]').textContent.trim(), lang).toBe(want[lang]);
    }
    // El texto por omisión del HTML es el español.
    load();
    expect(document.querySelector('#faq h2').textContent).toBe('Preguntas frecuentes');
    expect(document.querySelector('.itab[data-sheet="faq"]').textContent.trim()).toBe('Preguntas frecuentes');
  });

  it('el hero tiene un solo subtítulo de una línea en cada idioma', () => {
    const want = { es: 'Rellena y firma tus documentos por ti.', en: 'Fills in and signs your documents for you.' };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const lines = document.querySelectorAll('#overview .hero-grid .lede .lede-l');
      expect(lines.length, lang).toBe(1);
      expect(lines[0].dataset.l, lang).toBe('lede');
      expect(lines[0].textContent, lang).toBe(want[lang]);
      expect(STRINGS[lang].ledeA, lang).toBeUndefined();
      expect(STRINGS[lang].ledeB, lang).toBeUndefined();
      // El H1 no cambia.
      expect(document.querySelector('h1').textContent, lang).toBe(lang === 'es' ? 'Tu asistente para el papeleo.' : 'Your paperwork assistant.');
    }
    // title y meta description de siempre.
    expect(STRINGS.es.title).toBe('Tu asistente para el papeleo · Clipito Lite');
    expect(STRINGS.es.meta).toBe('Clipito Lite, tu asistente para el papeleo: rellena y firma por ti.');
    expect(STRINGS.en.title).toBe('Your paperwork assistant · Clipito Lite');
    expect(STRINGS.en.meta).toBe('Clipito Lite, your paperwork assistant: it fills and signs for you.');
  });
});

describe('fuentes y entradas', () => {
  it('el HTML no enlaza Google Fonts y package.json fija @fontsource', () => {
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com|rel="preconnect"|rel="preload"/);
    const pkg = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8'));
    for (const name of ['@fontsource/inter', '@fontsource/caveat']) {
      expect(pkg.dependencies[name], name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(pkg.devDependencies?.[name], name).toBeUndefined();
    }
    // La app tampoco: sirve Allura desde el propio origen con @fontsource/allura.
    const app = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
    expect(app).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(pkg.dependencies['@fontsource/allura']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('el CSS declara Inter 400, 500 y 600 y Caveat 400 en latin y latin-ext desde @fontsource, con swap', () => {
    const faces = [...plainCss.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
    const parsed = faces.map((f) => ({
      family: f.match(/font-family:\s*'([^']+)'/)[1],
      weight: f.match(/font-weight:\s*(\d+)/)[1],
      display: f.match(/font-display:\s*(\w+)/)?.[1],
      src: f.match(/url\('([^']+)'\)/)[1],
      range: /unicode-range:/.test(f),
    }));
    const want = [['Inter', '400'], ['Inter', '500'], ['Inter', '600'], ['Caveat', '400']];
    for (const [family, weight] of want) {
      for (const subset of ['latin', 'latin-ext']) {
        const slug = family.toLowerCase();
        const face = parsed.find((p) => p.family === family && p.weight === weight && p.src === `@fontsource/${slug}/files/${slug}-${subset}-${weight}-normal.woff2`);
        expect(face, `${family} ${weight} ${subset}`).toBeDefined();
        expect(face.display, `${family} ${weight} ${subset}`).toBe('swap');
        expect(face.range, `${family} ${weight} ${subset}`).toBe(true);
      }
    }
    expect(parsed.length).toBe(want.length * 2);
    // Los ficheros existen en el paquete y ninguna fuente viene de fuera.
    for (const { src } of parsed) expect(existsSync(resolve(__dirname, '../node_modules', src)), src).toBe(true);
    expect(plainCss).not.toMatch(/url\(\s*['"]?https?:/);
    expect(css).not.toMatch(/googleapis|gstatic/);
    // La pila de reserva sigue ahí para CB-01.
    expect(plainCss).toMatch(/font:\s*15px\/1\.6 'Inter', -apple-system/);
  });

  it('el H1 reparte el texto con text-wrap balance y ancho máximo, y donde toca hay nowrap', () => {
    const rule = (sel) => [...plainCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1].split(',').map((x) => x.trim()).includes(sel)).map((m) => m[2]).join(';');
    expect(rule('.hero-main h1')).toMatch(/text-wrap:\s*balance/);
    expect(rule('.hero-main h1')).toMatch(/max-width:/);
    expect(rule('.plan li')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.plan .alt')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.side-i')).toMatch(/white-space:\s*nowrap/);
    expect(rule('.hero-side .lede .lede-l')).toMatch(/white-space:\s*nowrap/);
  });

  it('las entradas no dejan texto con opacidad intermedia', () => {
    // Ningún @keyframes de entrada (arrive, swap, show-anyway, tab-in) usa opacidad: el texto está oculto o con su opacidad final.
    for (const name of ['arrive', 'swap', 'show-anyway', 'tab-in']) {
      const body = plainCss.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?\\})\\s*\\}`))?.[1] ?? '';
      expect(body, name).not.toBe('');
      expect(body, name).not.toMatch(/opacity/);
    }
    // Las reglas de las entradas .rv, .ms .a y las hojas ocultas no usan opacidad parcial: 0 (oculto) o nada.
    const rules = [...plainCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const entering = rules.filter((r) => /(^|[\s,])(?:\.js\s+)?\.(?:rv|leaf)\b|\.ms \.a\b|\.js \.tile:not\(\.in\)/.test(r.sel) && !/@/.test(r.sel));
    expect(entering.length).toBeGreaterThan(0);
    for (const { sel, body } of entering) {
      for (const m of body.matchAll(/(?<![\w-])opacity:\s*([\d.]+)/g)) expect(['0', '1'], `${sel} opacity ${m[1]}`).toContain(m[1]);
    }
  });

  it('ninguna regla de aparición hace visible un hijo de un contenedor oculto', () => {
    const rules = [...plainCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    const keyframe = (name) => plainCss.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?\\})\\s*\\}`))?.[1] ?? '';
    // Los hijos (.rv, .ms .a) se muestran con `inherit`: nunca antes que su hoja, imagen o papel.
    expect(keyframe('show-inside')).toMatch(/visibility:\s*inherit/);
    expect(keyframe('show-inside')).not.toMatch(/visibility:\s*visible/);
    // `show-anyway` (visibility: visible) solo lo usan las hojas, que son contenedores.
    const users = (name) => rules.filter((r) => new RegExp(`animation:[^;]*\\b${name}\\b`).test(r.body)).map((r) => r.sel);
    expect(users('show-anyway')).toEqual(['.js .leaf:not(.in)']);
    expect(users('show-inside').length).toBeGreaterThan(0);
    for (const sel of users('show-inside')) expect(sel, sel).toMatch(/\.rv:not\(\.in\)|\.ms \.a/);
    // Ninguna regla de un hijo animado (.rv, .ms .a) fuerza `visibility: visible` mientras su contenedor está sin `.in`.
    for (const { sel, body } of rules) {
      if (!/:not\(\.in\)/.test(sel) || !/\.rv\b|\.ms \.a\b/.test(sel) || /@/.test(sel)) continue;
      expect(body, sel).not.toMatch(/visibility:\s*visible/);
    }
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
    // El único enlace de idioma está en el pie, no en la cabecera de la carpeta.
    expect(document.querySelectorAll('[data-lang-switch]').length).toBe(1);
    expect(document.querySelectorAll('.folder-top [data-lang-switch], .folder-actions').length).toBe(0);
    const sw = document.querySelector('footer [data-lang-switch]');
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
    const buttons = [...document.querySelectorAll('a.btn, .lang, .folder-tab, .itab, footer a')];
    // Cuatro botones (hero, dos tarjetas y cierre), la pestaña de la carpeta, cinco de índice y los enlaces del pie, con el de idioma entre ellos.
    expect(document.querySelectorAll('footer a').length).toBe(12);
    expect(buttons.length).toBe(4 + 1 + 5 + 12);
    for (const cls of ['.btn', '.lang', '.folder-tab', '.itab']) expect(buttons.some((b) => b.matches(cls)), cls).toBe(true);
    expect(buttons.some((b) => b.matches('footer .lang[data-lang-switch]'))).toBe(true);
    expect(buttons.some((b) => b.matches('.more-link'))).toBe(false);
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
      if (/^\.(?:btn|lang|folder-tab|itab)(?:[:.\s,]|$)/.test(sel)) expect(body, sel).not.toMatch(/underline|text-decoration-line:\s*(?!none)/);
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
    // Una sola hoja, la propia: las fuentes salen del mismo origen (font-src 'self'), sin Google Fonts.
    expect(sheets).toEqual(['/landing/landing.css']);
    for (const href of sheets) {
      if (href.startsWith('/')) continue;
      expect(dirs['style-src'], href).toContain(origin(href));
    }
    expect(dirs['font-src']).toContain("'self'");
    expect(readdirSync(resolve(__dirname)).filter((f) => /\.(woff2?|ttf|otf)$/.test(f))).toEqual([]);
    for (const m of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
      if (m[1].startsWith('data:') || m[1].startsWith('blob:') || m[1].startsWith('/')) continue;
      expect(dirs['img-src'], m[1]).toContain(origin(m[1]));
    }
    for (const m of plainCss.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      const url = m[1];
      // %23 es la referencia a un filtro dentro de un SVG en data:, no una URL.
      if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('/') || url.startsWith('#') || url.startsWith('%23')) continue;
      // Las fuentes de @fontsource las resuelve Vite y salen empaquetadas en el mismo origen.
      if (url.startsWith('@fontsource/')) continue;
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
    expect(dirs['font-src']).toEqual(["'self'"]);
    expect(dirs['style-src']).not.toContain('https://fonts.googleapis.com');
    expect(dirs['img-src']).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:']));
  });

  it('web/landing no importa de web/src, salvo api-wake.js para despertar la API', () => {
    const files = readdirSync(__dirname).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
    expect(files.sort()).toEqual(['demo.js', 'landing.js', 'strings.js']);
    // api-wake.js no importa nada: la landing no arrastra código de la app.
    expect(readFileSync(resolve(__dirname, '../src/api-wake.js'), 'utf8')).not.toMatch(/^\s*import\b/m);
    for (const f of files) {
      const src = readFileSync(resolve(__dirname, f), 'utf8');
      const imports = [...src.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);
      for (const spec of imports) {
        if (f === 'landing.js' && spec === '../src/api-wake.js') continue;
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
    expect(startFaq(document, win)).toBe(9);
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
    expect(startFaq(document, { matchMedia: () => ({ matches: true }) })).toBe(9);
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
    healthz.mockClear();
    vi.resetModules();
    await import('./landing.js');
    // También despertó la API, una vez y en segundo plano.
    expect(healthz).toHaveBeenCalledTimes(1);
    expect(healthz.mock.calls[0][0]).toMatch(/\/healthz$/);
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

  it('startWake pide /healthz una vez con el fetch de la ventana y marca la API despierta', async () => {
    resetApiWake();
    const fetch = vi.fn(async () => ({ status: 200 }));
    const win = { fetch };
    await expect(startWake(document, win)).resolves.toBe(true);
    await expect(startWake(document, win)).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toMatch(/\/healthz$/);
    expect(isApiAwake()).toBe(true);
  });

  it('startWake no falla sin fetch ni cuando la red falla', async () => {
    resetApiWake();
    await expect(startWake(document, {})).resolves.toBe(false);
    resetApiWake();
    await expect(startWake(document, { fetch: async () => { throw new TypeError('offline'); } })).resolves.toBe(false);
    expect(isApiAwake()).toBe(false);
  });
});

describe('la hoja Proyecto', () => {
  const G = 'https://github.com/meghanmartin995/clipito-lite';
  const LINKS = [
    ['App', 'App', 'https://lite.clipito.app/app/', 'https://lite.clipito.app/app/?lang=en'],
    ['Vídeo de la demo', 'Demo video', 'https://lite.clipito.app/demo/clipito-demo.mp4'],
    ['Presentación', 'Presentation', 'https://claude.ai/artifact/FrCbwe3WpbYLEKWHgvZT19'],
    ['Código (GitHub)', 'Code (GitHub)', G],
    ['PRD', 'PRD', `${G}/blob/main/PRD.es.md`, `${G}/blob/main/PRD.md`],
    ['Guion de la demo', 'Demo script', `${G}/blob/main/docs/demo.md`],
    ['Evals y model card', 'Evals and model card', `${G}/blob/main/docs/model-card.md`],
    ['Uso de la IA', 'AI usage', `${G}/blob/main/docs/ai-usage.md`],
    ['Prueba de carga', 'Load test', `${G}/blob/main/docs/load-test.md`],
    ['Tareas (delivery workflow)', 'Tasks (delivery workflow)', `${G}/issues?q=is%3Aissue`],
  ];

  it('tiene su pestaña al final, la línea del bootcamp y un enlace por fila en cada idioma', () => {
    const want = { es: ['Proyecto', 'Proyecto final del bootcamp de AI Engineering.'], en: ['Project', 'Final project of the AI Engineering bootcamp.'] };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const tab = [...document.querySelectorAll('.itabs .itab')].at(-1);
      expect(tab.getAttribute('href'), lang).toBe('#project');
      expect(tab.textContent.trim(), lang).toBe(want[lang][0]);
      const sheet = document.getElementById('project');
      expect(sheet.querySelector('h2').textContent, lang).toBe(want[lang][0]);
      expect(sheet.querySelector('.proj-lede').textContent, lang).toBe(want[lang][1]);
      const rows = [...sheet.querySelectorAll('.proj > li')];
      expect(rows.length, lang).toBe(LINKS.length);
      rows.forEach((row, i) => {
        const [es, en, href, hrefEn] = LINKS[i];
        const a = row.querySelectorAll('a');
        expect(a.length, es).toBe(1);
        expect(a[0].querySelector('.proj-t').textContent, es).toBe(lang === 'en' ? en : es);
        expect(a[0].querySelector('.proj-d').textContent.trim(), es).not.toBe('');
        expect(a[0].getAttribute('href'), `${lang} ${es}`).toBe(lang === 'en' && hrefEn ? hrefEn : href);
        const external = !a[0].getAttribute('href').startsWith('https://lite.clipito.app/');
        expect(a[0].getAttribute('target'), es).toBe(external ? '_blank' : null);
        expect(a[0].getAttribute('rel'), es).toBe(external ? 'noopener' : null);
      });
    }
    // Y vuelta al español: los enlaces que cambian con el idioma vuelven a los suyos.
    applyLang(document, 'es');
    expect(document.querySelector('#project a[data-href-en*="PRD"]').getAttribute('href')).toBe(`${G}/blob/main/PRD.es.md`);
  });

  it('startFolder la vigila y pone delante su pestaña', () => {
    load();
    const watchers = [];
    const IO = class { constructor(fn) { this.fn = fn; this.seen = []; watchers.push(this); } observe(el) { this.seen.push(el); } };
    startFolder(document, { IntersectionObserver: IO });
    watchers[0].fn([{ isIntersecting: true, target: document.getElementById('project') }]);
    expect([...document.querySelectorAll('.itab.on')].map((t) => t.dataset.sheet)).toEqual(['project']);
  });
});

describe('la rejilla de funciones', () => {
  it('son las seis de la app terminada, en su orden, con el sello real de la firma digital', () => {
    const want = {
      es: [['Rellena tus datos', 'Cada hueco con tu dato; te pregunta tu lado.'], ['Firma en su sitio', 'Dibujas tu firma una vez y va a su línea.'], ['Envíalo a firmar', 'Un enlace; firman en el móvil o el ordenador.'], ['Pídelo con tus palabrasIA', 'Rellena, firma, quita o pregunta, con la cita.'], ['Firma digital', 'Tu certificado FNMT; después, solo Touch ID.'], ['Abre lo que tengas', 'PDF, Word o una foto; descárgalo como quieras.']],
      en: [['Fills in your details'], ['Signs in its place'], ['Send it for signature'], ['Ask in your own wordsAI'], ['Digital signature'], ['Opens what you have']],
    };
    for (const lang of ['es', 'en']) {
      load();
      applyLang(document, lang);
      const caps = [...document.querySelectorAll('#features .tile figcaption')].map((c) => [c.querySelector('b').textContent.trim(), c.querySelector(':scope > span').textContent.trim()]);
      want[lang].forEach(([title, line], i) => {
        expect(caps[i][0], `${lang} ${i}`).toBe(title);
        if (line) expect(caps[i][1], `${lang} ${i}`).toBe(line);
      });
    }
    load();
    const cert = document.querySelector('.pic-cert');
    expect(cert.querySelector('.ink')).not.toBeNull();
    expect(cert.querySelector('.cstamp').textContent).toMatch(/^Firmado por .+ el día \d\d\/\d\d\/\d{4} con un certificado emitido por AC FNMT Usuarios$/);
    expect(cert.querySelector('.dsig, .ok')).toBeNull();
    expect(plainCss).toMatch(/\.cstamp \{[^}]*border: 0\.75px solid #111[^}]*Courier/);
    // Abre lo que tengas: los ficheros que pasan a PDF, con la foto del recibo entre ellos; sin tarjeta de escaneos aparte.
    const open = document.querySelector('.pic-open');
    expect([...open.querySelectorAll('.mfile:not(.mout) > b')].map((b) => b.textContent)).toEqual(['Alquiler.docx', 'Presupuesto.pdf', 'Recibo.jpg']);
    expect(document.querySelectorAll('.pic-scan, .receipt').length).toBe(0);
  });
});
