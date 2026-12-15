import { test, expect } from '../fixtures/fake-api.js';

const TITLE = { es: 'Tu asistente para el papeleo · Clipito Lite', en: 'Your paperwork assistant · Clipito Lite' };
const H1 = { es: 'Tu asistente para el papeleo.', en: 'Your paperwork assistant.' };
const LEGAL = ['/legal', '/privacidad', '/cookies', '/condiciones'];
const NO_UNDERLINE = ['a.btn', '.more-link', '.lang', '.folder-tab', '.itab'];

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
    const sw = page.locator('[data-lang-switch]');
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
    await expect(page.locator('main > section.leaf')).toHaveCount(5);
    await expect(page.locator('.itab')).toHaveText(['Inicio', 'Funciones', 'Gratis', 'Preguntas']);
    await expect(page.locator('.tile')).toHaveCount(6);
    await expect(page.locator('.plan')).toHaveCount(2);
    await expect(page.locator('.faq details')).toHaveCount(8);
    await expect(page.locator('.foot-col')).toHaveCount(3);
    await expect(page.locator('video, .platforms, .priv-link, #compare')).toHaveCount(0);
    await expect(page.locator('#features .more-row a.more-link[href="/privacidad"]')).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText(/pr[oó]ximamente|\bMac\b|suscripci|plantilla|enviar a firmar/i);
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
  });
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
      () => expect(page.locator('#toast')).toBeVisible(),
    ];
    const panel = ['#ins-data', '#ins-ask', '#ins-sign', '#ins-down'];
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
      await expect(page.locator('.itab.on')).toHaveText('Preguntas');
      await expect(page.locator('#faq .faq')).toHaveCSS('opacity', '1');
      await page.locator('.tile').first().scrollIntoViewIfNeeded();
      await expect(page.locator('.tile').first()).toHaveClass(/\bin\b/);
    });
  });
});

test.describe('RF-10: botones sin subrayado', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('ningún botón se subraya con hover ni con foco', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile, 'hover y foco con ratón: el móvil no tiene hover');
    await page.goto('/');
    for (const selector of NO_UNDERLINE) {
      const all = page.locator(selector);
      const n = await all.count();
      expect(n, selector).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        const el = all.nth(i);
        const name = `${selector} #${i}`;
        // Reposo.
        expect(await content(el), `${name} reposo`).toEqual(expect.arrayContaining(['none']));
        expect((await content(el)).every((d) => d === 'none'), `${name} reposo`).toBe(true);
        // Hover.
        await el.scrollIntoViewIfNeeded();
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
      // Líneas = filas distintas de rectángulos del texto del elemento.
      const lines = (loc) => loc.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4))).size;
      });
      expect(await lines(page.locator('.hero-main h1')), 'H1').toBe(2);
      const points = page.locator('.plan li');
      const n = await points.count();
      expect(n).toBe(8);
      for (let i = 0; i < n; i++) expect(await lines(points.nth(i)), `punto ${i}: ${await points.nth(i).textContent()}`).toBe(1);
      const names = page.locator('.side-i span');
      expect(await names.count()).toBe(5);
      for (let i = 0; i < 5; i++) {
        const cut = await names.nth(i).evaluate((el) => ({ text: el.textContent, clipped: el.scrollWidth > el.clientWidth, row: el.parentElement.scrollWidth > el.parentElement.clientWidth }));
        expect(cut.text, 'sin puntos suspensivos').not.toMatch(/…|\.\.\./);
        expect(cut.clipped, cut.text).toBe(false);
        expect(cut.row, cut.text).toBe(false);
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
        const over = await page.evaluate(() => [...document.querySelectorAll('.demo, .tile, .mini, .plan, .priv, .faq')].filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1).map((el) => el.className));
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
    await mini.scrollIntoViewIfNeeded();
    await drag(page, clip, await center(mini, 'middle'), mini);
    await expect(mini.locator(':scope > svg.clip')).toHaveCount(1);
    await expect(page.locator('.pic-scan > svg.clip, .pic-scan .receipt svg.clip')).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveClass(/clip-dragging/);
    await expect(page.locator('.clip-target')).toHaveCount(0);
  });

  test('sobre una tarjeta, la caja de privacidad o una hoja también', async ({ page, isMobile }) => {
    test.skip(isMobile, 'el arrastre con ratón no aplica al móvil');
    await page.goto('/');
    const targets = ['.plan-free', '.priv', '#faq'];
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
