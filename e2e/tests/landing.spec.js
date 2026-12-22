import { test, expect } from '../fixtures/fake-api.js';

const TITLE = { es: 'Tu asistente para el papeleo · Clipito Lite', en: 'Your paperwork assistant · Clipito Lite' };
const H1 = { es: 'Tu asistente para el papeleo.', en: 'Your paperwork assistant.' };
const LEGAL = ['/legal', '/privacidad', '/cookies', '/condiciones'];
const NO_UNDERLINE = ['a.btn', '.lang', '.folder-tab', '.itab', 'footer a'];
const FAQ = { es: 'Preguntas frecuentes', en: 'FAQ' };
const PROJECT = { es: 'Proyecto', en: 'Project' };

/* Inter and Caveat come from the page's own origin. Wait for the fonts the page asked for and return the faces that loaded. */
async function loadedFaces(page) {
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/["']/g, '')} ${f.weight}`));
}
/* The text only gets its final split once Inter is in: wait for the faces the layout uses before measuring lines. */
async function interReady(page) {
  await expect.poll(() => loadedFaces(page), { message: 'Inter 400 y 600 cargadas' }).toEqual(expect.arrayContaining(['Inter 400', 'Inter 600']));
}

const underline = (loc) => loc.evaluate((el) => getComputedStyle(el).textDecorationLine);
const content = (loc) => loc.evaluate((el) => [el, ...el.querySelectorAll('*')].map((n) => getComputedStyle(n).textDecorationLine));

test.describe('la landing', () => {
  test('carga en español con el mensaje del papeleo y enlaza a la app', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1.es);
    await expect(page).toHaveTitle(TITLE.es);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /papeleo/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    for (const link of await page.locator('a[data-open]').all()) await expect(link).toHaveAttribute('href', '/app/');
    await page.locator('#overview a.btn').click();
    await expect(page).toHaveURL(/\/app\/$/);
  });

  test('con ?lang=en está en inglés y los enlaces llevan el idioma', async ({ page }) => {
    await page.goto('/?lang=en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1.en);
    await expect(page).toHaveTitle(TITLE.en);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /paperwork/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    // El único enlace de idioma está en el pie; la cabecera de la carpeta no tiene selector.
    await expect(page.locator('[data-lang-switch]')).toHaveCount(1);
    await expect(page.locator('footer [data-lang-switch]')).toHaveCount(1);
    await expect(page.locator('.folder-top .lang, .folder-actions')).toHaveCount(0);
    const sw = page.locator('footer [data-lang-switch]');
    await expect(sw).toHaveText('Español');
    await expect(sw).toHaveAttribute('href', '/');
    for (const route of LEGAL) await expect(page.locator(`footer a[href="${route}?lang=en"]`)).toHaveCount(1);
    await expect(page.locator('main')).not.toContainText(/envía|papeleo|Abrir la app/);
    await sw.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1.es);
    await page.goto('/?lang=en');
    await page.locator('#overview a.btn').click();
    await expect(page).toHaveURL(/\/app\/\?lang=en$/);
  });

  test('tiene las hojas, imágenes, tarjetas, preguntas y pie de la tabla, y nada de lo que se quitó', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('main > section.leaf')).toHaveCount(6);
    await expect(page.locator('.itab')).toHaveText(['Inicio', 'Funciones', 'Gratis', FAQ.es, PROJECT.es]);
    await expect(page.locator('#faq h2')).toHaveText(FAQ.es);
    await expect(page.locator('.tile')).toHaveCount(6);
    await expect(page.locator('.plan')).toHaveCount(2);
    await expect(page.locator('.faq details')).toHaveCount(9);
    await expect(page.locator('.foot-col')).toHaveCount(3);
    await expect(page.locator('video, .platforms, .priv-link, #compare')).toHaveCount(0);
    // Sin sección de tus datos: ni caja, ni tarjetas, ni botón píldora; la privacidad queda como enlace del pie.
    await expect(page.locator('.priv, .pv, .more-row, .more-link')).toHaveCount(0);
    await expect(page.locator('footer a[href="/privacidad"]')).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText(/pr[oó]ximamente|\bMac\b|suscripci|plantilla|recordatorio|varios firmantes/i);
    // Enviar a firmar sí está: la imagen, el paso de la demo y la pregunta.
    await expect(page.locator('.tile figcaption b').nth(2)).toHaveText('Envíalo a firmar');
    await expect(page.getByRole('tab').nth(3)).toContainText('Envía');
    await expect(page.locator('.faq summary').nth(3)).toHaveText('¿Quien firma necesita Clipito o una cuenta?');
    for (const route of LEGAL) await expect(page.locator(`footer a[href="${route}"]`)).toHaveCount(1);
    // Cada hoja se ve con movimiento reducido (el de la configuración): nada oculto.
    for (const el of await page.locator('.rv').all()) await expect(el).toHaveCSS('opacity', '1');
    await expect(page.locator('.leaf-hero')).toBeVisible();
  });

  test('las preguntas se abren y se cierran', async ({ page }) => {
    await page.goto('/');
    const first = page.locator('.faq details').first();
    await first.locator('summary').scrollIntoViewIfNeeded();
    await expect(first).not.toHaveAttribute('open', '');
    await first.locator('summary').click();
    await expect(first).toHaveAttribute('open', '');
    await expect(first.locator('.ans')).toBeVisible();
    await first.locator('summary').click();
    await expect(first).not.toHaveAttribute('open', '');
  });

  test('la demo es una imagen con etiqueta y sus pasos son pestañas', async ({ page }) => {
    await page.goto('/');
    const demo = page.getByRole('img', { name: /rellena un contrato/ });
    await expect(demo).toBeVisible();
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(4);
    await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true'); // movimiento reducido: el final
    await page.goto('/?lang=en');
    await expect(page.getByRole('img', { name: /fills in a contract/ })).toBeVisible();
    await expect(page.getByRole('tab').first()).toContainText('Fill');
    await expect(page.locator('.itab').nth(3)).toHaveText(FAQ.en);
    await expect(page.locator('.itab').last()).toHaveText(PROJECT.en);
    await expect(page.locator('#faq h2')).toHaveText(FAQ.en);
    await expect(page.locator('.lede-l')).toHaveText('Fills in and signs your documents for you.');
    await expect(page.locator('.tile figcaption b').nth(2)).toHaveText('Send it for signature');
  });

  test('el hero tiene un solo subtítulo, el de rellenar y firmar', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.lede-l')).toHaveCount(1);
    await expect(page.locator('.lede-l')).toHaveText('Rellena y firma tus documentos por ti.');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(H1.es);
  });

  for (const lang of ['', '?lang=en']) {
    test(`las tarjetas Gratis y Con tu clave de IA dicen 50 y 100 al día${lang ? ' (en)' : ''}`, async ({ page }) => {
      await page.goto(`/${lang}`);
      const [free, key] = [page.locator('.plan-free'), page.locator('.plan-pro')];
      await expect(free.locator('.alt')).toHaveCount(1);
      await expect(key.locator('.alt')).toHaveCount(1);
      const per = lang ? /50 requests a day to the AI box in this demo/ : /50 peticiones al día a la caja de IA en esta demo/;
      const hundred = lang ? /100 requests a day/ : /100 peticiones al día/;
      await expect(free).toContainText(per);
      await expect(key).toContainText(hundred);
      await expect(key).toContainText(lang ? /\$0\.001/ : /0,001 \$/);
      await expect(key.locator('.plan-name')).toHaveText(lang ? 'With your AI key' : 'Con tu clave de IA');
    });
  }
});

test.describe('fuentes del propio origen', () => {
  for (const path of ['/', '/?lang=en', '/privacidad']) {
    test(`${path} carga Inter y Caveat del mismo origen y ninguna petición a Google Fonts`, async ({ page, baseURL }) => {
      const urls = [];
      page.on('request', (request) => urls.push(request.url()));
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // Pide las cuatro fuentes aunque la página no pinte Caveat hasta que se ve la imagen: así se comprueba que están y llegan de aquí.
      await page.evaluate(() => Promise.all(['400 16px Inter', '500 16px Inter', '600 16px Inter', '400 16px Caveat'].map((f) => document.fonts.load(f, 'Aa'))));
      const faces = await loadedFaces(page);
      expect(faces).toEqual(expect.arrayContaining(['Inter 400', 'Inter 500', 'Inter 600', 'Caveat 400']));
      expect(urls.filter((u) => /fonts\.googleapis\.com|fonts\.gstatic\.com/.test(u))).toEqual([]);
      const fontFiles = urls.filter((u) => /\.woff2(\?|$)/.test(u));
      expect(fontFiles.length).toBeGreaterThanOrEqual(4);
      for (const u of fontFiles) expect(new URL(u).origin, u).toBe(new URL(baseURL).origin);
      for (const name of ['inter-latin-400', 'inter-latin-500', 'inter-latin-600', 'caveat-latin-400']) expect(fontFiles.some((u) => u.includes(name)), name).toBe(true);
      await expect(page.locator('link[href*="fonts.g"]')).toHaveCount(0);
    });
  }
});

test.describe('las pestañas de pasos de la demo', () => {
  test('con movimiento reducido, cada pestaña muestra el final de su paso', async ({ page }) => {
    await page.goto('/');
    const tabs = page.getByRole('tab');
    await expect(page.locator('#cursor')).toBeHidden();
    const expected = [
      () => expect(page.locator('#f-name')).toHaveText('Ana Pérez Gil'),
      () => expect(page.locator('#aska')).toBeVisible(),
      () => expect(page.locator('#sigbadge')).toBeVisible(),
      async () => {
        await expect(page.locator('#toast')).toBeVisible();
        await expect(page.locator('#tb-send-l')).toHaveText('Firmado por Laura');
        await expect(page.locator('#rec')).toBeVisible();
        await expect(page.locator('#sheet')).toBeHidden();
      },
    ];
    const panel = ['#ins-data', '#ins-ask', '#ins-sign', '#ins-status'];
    for (let i = 0; i < 4; i++) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(panel[i])).toBeVisible();
      await expected[i]();
      await expect(page.locator('#cursor')).toBeHidden();
    }
  });

  test.describe('con movimiento normal', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('las pestañas de pasos cambian la demo', async ({ page }) => {
      await page.goto('/');
      const tabs = page.getByRole('tab');
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#cursor')).toHaveClass(/\bon\b/);
      // La demo avanza sola: tras los datos, el paso de pedir.
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'false');
      // Una pestaña pulsada salta a su paso con lo anterior ya hecho.
      await tabs.nth(2).click();
      await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'false');
      await expect(page.locator('#f-name')).toHaveText('Ana Pérez Gil');
      await expect(page.locator('#sigbadge')).toBeVisible({ timeout: 12_000 });
      await tabs.nth(3).click();
      await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
      // El cuarto paso: la ventana Enviar, la espera, la firma que vuelve con su registro y el aviso Descargado.
      await expect(page.locator('#sheet')).toBeVisible({ timeout: 12_000 });
      await expect(page.locator('#tb-send-l')).toHaveText('Esperando a Laura', { timeout: 12_000 });
      await expect(page.locator('#rec')).toBeVisible({ timeout: 12_000 });
      await expect(page.locator('#toast')).toBeVisible({ timeout: 12_000 });
      await tabs.first().click();
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#toast')).not.toHaveClass(/\bshow\b/);
    });

    test('si la demo sale de pantalla se para y al volver sigue', async ({ page }) => {
      await page.goto('/');
      const tabs = page.getByRole('tab');
      await tabs.nth(1).click();
      await page.locator('#faq').scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      const parked = await page.locator('#ins-ask').evaluate((el) => el.className);
      await page.waitForTimeout(4000);
      expect(await page.locator('#ins-ask').evaluate((el) => el.className)).toBe(parked);
      await page.locator('#overview').scrollIntoViewIfNeeded();
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#askt')).not.toHaveText('');
    });

    test('las hojas, la pestaña de índice y las imágenes responden al scroll', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveClass(/\bjs\b/);
      await expect(page.locator('.itab.on')).toHaveText('Inicio');
      await page.locator('#faq').scrollIntoViewIfNeeded();
      await page.locator('#faq .faq').scrollIntoViewIfNeeded();
      await expect(page.locator('#faq')).toHaveClass(/\bin\b/);
      await expect(page.locator('.itab.on')).toHaveText(FAQ.es);
      await expect(page.locator('#faq .faq')).toHaveCSS('opacity', '1');
      await page.locator('.tile').first().scrollIntoViewIfNeeded();
      await expect(page.locator('.tile').first()).toHaveClass(/\bin\b/);
    });
  });
});

test.describe('la pestaña Proyecto', () => {
  const REPO = 'https://github.com/meghanmartin995/clipito-lite';

  test('se abre con el teclado, lleva a #project y enseña un enlace por fila', async ({ page, isMobile }) => {
    await page.goto('/');
    const tab = page.locator('.itab[data-sheet="project"]');
    await expect(tab).toHaveText(PROJECT.es);
    if (isMobile) await tab.click();
    else { await tab.focus(); await page.keyboard.press('Enter'); }
    await expect(page).toHaveURL(/#project$/);
    await expect(page.locator('.itab.on')).toHaveText(PROJECT.es);
    await expect(tab).toHaveAttribute('aria-current', 'true');
    const sheet = page.locator('#project');
    await expect(sheet.locator('h2')).toHaveText(PROJECT.es);
    await expect(sheet.locator('.proj-lede')).toHaveText('Proyecto final del bootcamp de AI Engineering.');
    const links = sheet.locator('.proj a');
    await expect(links).toHaveCount(10);
    await expect(sheet.locator('.proj-t')).toHaveText(['App', 'Vídeo de la demo', 'Presentación', 'Código (GitHub)', 'PRD', 'Guion de la demo', 'Evals y model card', 'Uso de la IA', 'Prueba de carga', 'Tareas (delivery workflow)']);
    for (const a of await links.all()) {
      await expect(a).toBeVisible();
      const href = await a.getAttribute('href');
      if (href.startsWith('https://lite.clipito.app/')) await expect(a).not.toHaveAttribute('target', /.+/);
      else { await expect(a).toHaveAttribute('target', '_blank'); await expect(a).toHaveAttribute('rel', 'noopener'); }
    }
    await expect(links.nth(4)).toHaveAttribute('href', `${REPO}/blob/main/PRD.es.md`);
  });

  test('con #project en la dirección abre en su hoja, también en inglés', async ({ page }) => {
    await page.goto('/?lang=en#project');
    await expect(page.locator('.itab.on')).toHaveText(PROJECT.en);
    await expect(page.locator('#project h2')).toHaveText(PROJECT.en);
    await expect(page.locator('#project .proj-lede')).toHaveText('Final project of the AI Engineering bootcamp.');
    await expect(page.locator('#project .proj a').nth(0)).toHaveAttribute('href', 'https://lite.clipito.app/app/?lang=en');
    await expect(page.locator('#project .proj a').nth(4)).toHaveAttribute('href', `${REPO}/blob/main/PRD.md`);
  });
});

test.describe('RF-10: botones sin subrayado', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('ningún botón se subraya con hover ni con foco', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile, 'hover y foco con ratón: el móvil no tiene hover');
    // Recorre unos 25 botones y enlaces con hover, pulsado y foco: en WebKit del runner de CI cada uno tarda alrededor de 1,5 s,
    // así que el tope de 30 s se queda corto. Mismas comprobaciones, más tiempo solo en WebKit.
    test.slow(browserName === 'webkit', 'WebKit en CI tarda ~1,5 s por elemento');
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    for (const selector of NO_UNDERLINE) {
      const all = page.locator(selector);
      const n = await all.count();
      expect(n, selector).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const el = all.nth(i);
        const name = `${selector} #${i}`;
        // Reposo.
        const rest = await content(el);
        expect(rest, `${name} reposo`).toEqual(expect.arrayContaining(['none']));
        expect(rest.every((d) => d === 'none'), `${name} reposo`).toBe(true);
        // Hover. Se lleva a la vista sin esperar a que esté quieto (hover ya espera); en WebKit de CI esa espera doble agotaba el tiempo.
        await el.evaluate((n) => n.scrollIntoView({ block: 'center' }));
        await el.hover();
        expect(await underline(el), `${name} hover`).toBe('none');
        // Pulsado, sin soltar sobre él.
        await page.mouse.down();
        expect(await underline(el), `${name} active`).toBe('none');
        await page.mouse.move(2, 2);
        await page.mouse.up();
        // Foco con el ratón y con el teclado.
        await el.focus();
        expect(await underline(el), `${name} focus`).toBe('none');
        await page.mouse.move(2, 2);
        // Safari no pasa el foco a los enlaces con Tab (hace falta Opción+Tab): allí solo se prueba el foco con el ratón.
        if (browserName !== 'webkit') {
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Tab');
          expect(await el.evaluate((n) => n === document.activeElement), `${name} focus-visible`).toBe(true);
          expect(await underline(el), `${name} focus-visible`).toBe('none');
        }
        await el.blur();
      }
    }
  });

  test('visitado tampoco se subraya (la regla de :visited)', async ({ page }) => {
    await page.goto('/');
    // El navegador no deja leer :visited desde la página: se comprueba que no hay regla que lo subraye.
    const risky = await page.evaluate((selectors) => {
      const out = [];
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch { continue; }
        const walk = (list) => {
          for (const rule of list) {
            if (rule.cssRules && !rule.selectorText) { walk(rule.cssRules); continue; }
            const line = rule.style?.textDecorationLine || rule.style?.textDecoration;
            if (!line || line === 'none') continue;
            for (const part of rule.selectorText.split(',')) {
              const base = part.replace(/:(hover|focus-visible|focus-within|focus|visited|active|link|any-link)/g, '');
              if (selectors.some((s) => document.querySelector(s)?.closest(base) || [...document.querySelectorAll(s)].some((n) => n.closest(base)))) out.push(part.trim());
            }
          }
        };
        walk(rules);
      }
      return out;
    }, NO_UNDERLINE);
    expect(risky).toEqual([]);
  });

  test('el hover de .btn aclara el fondo y adelanta la flecha; el selector y las pestañas cambian de color', async ({ page, isMobile }) => {
    test.skip(isMobile, 'sin hover en el móvil');
    await page.goto('/');
    const btn = page.locator('#overview a.btn');
    const arrow = btn.locator('svg');
    const bg = await btn.evaluate((el) => getComputedStyle(el).backgroundColor);
    const tx = await arrow.evaluate((el) => getComputedStyle(el).transform);
    await btn.hover();
    await expect.poll(() => btn.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(bg);
    await expect.poll(() => arrow.evaluate((el) => getComputedStyle(el).transform)).not.toBe(tx);
    const lang = page.locator('[data-lang-switch]');
    const color = await lang.evaluate((el) => getComputedStyle(el).color);
    await lang.hover();
    await expect.poll(() => lang.evaluate((el) => getComputedStyle(el).color)).not.toBe(color);
    const tab = page.locator('.itab:not(.on)').first();
    const tcolor = await tab.evaluate((el) => getComputedStyle(el).color);
    await tab.hover();
    await expect.poll(() => tab.evaluate((el) => getComputedStyle(el).color)).not.toBe(tcolor);
  });
});

test.describe('RF-12: reparto del texto a 1440 px', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const lang of ['', '?lang=en']) {
    test(`el H1 ocupa dos líneas, cada punto de las tarjetas una y los nombres de la barra lateral no se cortan${lang ? ' (en)' : ''}`, async ({ page, isMobile }) => {
      test.skip(isMobile, 'el reparto a 1440 px no aplica al móvil');
      await page.goto(`/${lang}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      // Con Inter cargada, como en el producto: sin ella el reparto depende de la fuente de reserva de cada sistema.
      await interReady(page);
      // Líneas = filas distintas de rectángulos del texto del elemento.
      const lines = (loc) => loc.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4))).size;
      });
      expect(await lines(page.locator('.hero-main h1')), 'H1').toBe(2);
      expect(await lines(page.locator('.lede-l')), 'subtítulo').toBe(1);
      for (const [i, alt] of (await page.locator('.plan .alt').all()).entries()) expect(await lines(alt), `línea .alt ${i}: ${await alt.textContent()}`).toBe(1);
      expect(await page.locator('.plan .alt').count()).toBe(2);
      const points = page.locator('.plan li');
      const n = await points.count();
      expect(n).toBe(9);
      for (let i = 0; i < n; i++) expect(await lines(points.nth(i)), `punto ${i}: ${await points.nth(i).textContent()}`).toBe(1);
      const names = page.locator('.side-i span');
      expect(await names.count()).toBe(5);
      for (let i = 0; i < 5; i++) {
        const cut = await names.nth(i).evaluate((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth, row: el.parentElement.scrollWidth > el.parentElement.clientWidth }));
        expect(cut.text, 'sin puntos suspensivos').not.toMatch(/…|\.\.\./);
        expect(cut.clipped, cut.text).toBe(false);
        expect(cut.row, cut.text).toBe(false);
      }
      // La pestaña «Preguntas frecuentes» cabe entera en su pestaña vertical.
      for (const tab of await page.locator('.itab').all()) {
        const fit = await tab.evaluate((el) => { const a = el.getBoundingClientRect(); const b = el.querySelector('span').getBoundingClientRect(); return { top: b.top - a.top, bottom: a.bottom - b.bottom, left: b.left - a.left, right: a.right - b.right }; });
        for (const side of Object.keys(fit)) expect(fit[side], `${await tab.textContent()} ${side}`).toBeGreaterThanOrEqual(-1);
      }
      // La línea de cada paso bajo la demo no acaba en una palabra sola.
      const steps = page.locator('.step > span:last-child');
      for (let i = 0; i < await steps.count(); i++) {
        const last = await steps.nth(i).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          const bottom = Math.max(...rects.map((r) => r.bottom));
          const lastLine = rects.filter((r) => Math.abs(r.bottom - bottom) < 2);
          const right = Math.max(...lastLine.map((r) => r.right));
          const left = Math.min(...rects.map((r) => r.left));
          return { lines: new Set(rects.map((r) => Math.round(r.bottom))).size, width: right - left, full: el.getBoundingClientRect().width, words: el.textContent.trim().split(/\s+/).length };
        });
        if (last.lines > 1) expect(last.width, `paso ${i}: última línea`).toBeGreaterThan(last.full * 0.25);
      }
    });
  }
});

/* Escenario 3b: un texto nunca se ve sin su papel. Cada frame, durante el respaldo `show-anyway` (2,5 s) y después,
   ningún `.a` ni `.rv` visible puede estar dentro de un contenedor oculto. */
test.describe('un texto nunca se ve sin su fondo mientras entra', () => {
  test.use({ reducedMotion: 'no-preference' });
  for (const path of ['/', '/?lang=en']) {
    test(`${path}: ningún .a ni .rv es visible con su contenedor oculto, tampoco en el respaldo`, async ({ page }) => {
      await page.addInitScript(() => {
        window.__loose = new Set();
        window.__frames = 0;
        const sample = () => {
          window.__frames++;
          for (const el of document.querySelectorAll('.ms .a, .rv')) {
            const parent = el.parentElement;
            if (getComputedStyle(el).visibility === 'visible' && parent && getComputedStyle(parent).visibility === 'hidden') {
              window.__loose.add(`${el.className} @${Math.round(performance.now())}ms`);
            }
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForTimeout(4200);
      // a slow CI runner draws fewer frames in the same time: it keeps sampling until 60 frames were seen
      await expect.poll(() => page.evaluate(() => window.__frames), { timeout: 20000 }).toBeGreaterThan(60);
      expect(await page.evaluate(() => [...window.__loose].slice(0, 10))).toEqual([]);
    });
  }
});

test.describe('sin scroll horizontal', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const motion of ['reduce', 'no-preference']) {
    for (const lang of ['', '?lang=en']) {
      test(`a 390 px (${motion}${lang ? ', en' : ''})`, async ({ page }) => {
        await page.emulateMedia({ reducedMotion: motion });
        await page.goto(`/${lang}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        // Recorre la página para que todo entre en pantalla.
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        for (let y = 0; y < height; y += 600) { await page.evaluate((top) => window.scrollTo(0, top), y); await page.waitForTimeout(40); }
        const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, inner: window.innerWidth }));
        expect(m.doc).toBeLessThanOrEqual(m.inner);
        expect(m.body).toBeLessThanOrEqual(m.inner);
        // La demo y las imágenes caben en su contenedor.
        const over = await page.evaluate(() => [...document.querySelectorAll('.demo, .tile, .mini, .plan, .faq')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).map((el) => el.className));
        expect(over).toEqual([]);
      });
    }
  }
});

test.describe('clips arrastrables', () => {
  test.use({ viewport: { width: 1440, height: 4800 } });

  const center = async (loc, where = 'top') => {
    const b = await loc.boundingBox();
    return { x: b.x + b.width / 2, y: where === 'top' ? b.y + 12 : b.y + b.height / 2 };
  };
  /* The wire is thin: look for a point of the clip that the pointer really hits. */
  const grab = (clip) => clip.evaluate((el) => {
    const b = el.getBoundingClientRect();
    for (let fy = 0.5; fy <= 0.95; fy += 0.05) {
      for (let fx = 0.05; fx <= 0.95; fx += 0.03) {
        const x = b.left + b.width * fx;
        const y = b.top + b.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit === el || el.contains(hit)) return { x, y };
      }
    }
    return null;
  });
  /* `marked` is the destination that has to light up before the clip is let go (the marker follows the pointer on the next frame); null means no destination. */
  async function drag(page, clip, to, marked = null) {
    const from = await grab(clip);
    expect(from, 'un punto del clip que se pueda coger').not.toBeNull();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 12, { steps: 3 });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    if (marked) await expect(marked).toHaveClass(/\bclip-target\b/);
    else { await page.waitForTimeout(150); await expect(page.locator('.clip-target')).toHaveCount(0); }
    await page.mouse.up();
    // The clip glides to its place (or home) and then changes its class: wait for it to land.
    await expect(page.locator('html')).not.toHaveClass(/clip-dragging/);
    await expect(page.locator('svg.flying')).toHaveCount(0, { timeout: 5000 });
  }

  test('un clip arrastrado sobre una imagen se engancha a ella', async ({ page, isMobile }) => {
    test.skip(isMobile, 'el arrastre con ratón no aplica al móvil');
    await page.goto('/');
    const clip = page.locator('svg.c-tile');
    const mini = page.locator('.mini.pic-fill');
    // La ventana mide 4800 px: la imagen ya se ve. Se centra sin esperar a «stable», que en WebKit de CI a veces no llegaba en 10 s.
    await mini.evaluate((n) => n.scrollIntoView({ block: 'center' }));
    await expect(mini).toBeInViewport();
    await drag(page, clip, await center(mini, 'middle'), mini);
    await expect(mini.locator(':scope > svg.clip')).toHaveCount(1);
    await expect(page.locator('.pic-open .merge > svg.clip')).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveClass(/clip-dragging/);
    await expect(page.locator('.clip-target')).toHaveCount(0);
  });

  test('sobre una tarjeta o una hoja también', async ({ page, isMobile }) => {
    test.skip(isMobile, 'el arrastre con ratón no aplica al móvil');
    await page.goto('/');
    const targets = ['.plan-free', '#faq'];
    for (const sel of targets) {
      const host = page.locator(sel);
      await host.scrollIntoViewIfNeeded();
      const clip = page.locator('svg.clip').first();
      await drag(page, clip, await center(host, 'middle'), host);
      await expect.poll(() => host.evaluate((el) => [...el.children].some((c) => c.matches('svg.clip'))), { message: sel }).toBe(true);
    }
  });

  test('sobre la demo no se engancha: vuelve a su sitio', async ({ page, isMobile }) => {
    test.skip(isMobile, 'el arrastre con ratón no aplica al móvil');
    await page.goto('/');
    const clip = page.locator('svg.c-tile');
    const home = await clip.evaluate((el) => el.parentElement.className);
    const demo = page.locator('#demo');
    await drag(page, clip, await center(demo, 'middle'));
    await expect(demo.locator('svg.clip')).toHaveCount(0);
    await expect(page.locator('.leaf-hero > svg.clip, .leaf-hero .wrap > svg.clip')).toHaveCount(0);
    await expect(page.locator('svg.c-tile')).toHaveCount(1);
    expect(await page.locator('svg.c-tile').evaluate((el) => el.parentElement.className)).toBe(home);
    await expect(page.locator('html')).not.toHaveClass(/clip-dragging/);
  });

  test('soltado fuera de todo vuelve a su sitio y un clic lo hace temblar', async ({ page, isMobile }) => {
    test.skip(isMobile, 'el arrastre con ratón no aplica al móvil');
    await page.goto('/');
    const clip = page.locator('svg.c-close');
    await clip.scrollIntoViewIfNeeded();
    const home = await clip.evaluate((el) => el.parentElement.className);
    await drag(page, clip, { x: 4, y: 4 });
    await expect(page.locator('svg.c-close')).toHaveCount(1);
    expect(await page.locator('svg.c-close').evaluate((el) => el.parentElement.className)).toBe(home);
    // Un clic no lo mueve de su sitio.
    const b = await clip.boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(300);
    await expect(page.locator('svg.c-close')).toHaveCount(1);
    expect(await page.locator('svg.c-close').evaluate((el) => el.parentElement.className)).toBe(home);
    await expect(page.locator('svg.clip[aria-hidden="true"]')).toHaveCount(3);
  });
});
