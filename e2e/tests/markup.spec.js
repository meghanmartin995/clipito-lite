import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { downloadPdf, openApp, openPdf } from '../fixtures/app.js';
import * as pdfjs from '../../web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';

/* Dibujar, Resaltar, Tapar and Tachar in the + menu: a drag on the page draws the mark, the row stays on until Esc,
   and the download draws each one as it is seen. Tachar removes the text under it: that page is downloaded as a picture. */

const SHOTS = process.env.MARKUP_SHOTS; // a folder: the screenshots of the tools, for a review
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/markup-${name}.png` }) : null);
const sheet = (page, n = 0) => page.locator('#pages .sheet').nth(n);
const placing = page => page.evaluate(() => document.body.classList.contains('placing'));

async function pick(page, name) {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
  await expect.poll(() => placing(page)).toBe(true);
}

/* A drag with the mouse through points given in fractions of the page n. */
async function drag(page, points, n = 0) {
  // the part of the page the drag goes through in the middle of the window
  const mid = (Math.min(...points.map(p => p[1])) + Math.max(...points.map(p => p[1]))) / 2;
  await sheet(page, n).evaluate((el, y) => { const r = el.getBoundingClientRect(); const s = [...function* up(e) { for (; e; e = e.parentElement) yield e; }(el)].find(e => e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) || document.scrollingElement; s.scrollTop += r.top + r.height * y - innerHeight / 2; }, mid);
  const box = await sheet(page, n).boundingBox();
  const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
  await page.mouse.move(...at(points[0]));
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(...at(p), { steps: 6 });
  await page.mouse.up();
}

/* The page's content streams as text and its graphics states, read with pdf-lib. */
function contentOf(doc, n) {
  const page = doc.getPage(n);
  const c = page.node.lookup(PDFName.of('Contents'));
  const streams = c instanceof PDFArray ? c.asArray().map(r => doc.context.lookup(r)) : [c];
  const text = streams.map(s => (s instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(s).decode()) : '')).join('\n');
  const gs = page.node.Resources()?.lookup(PDFName.of('ExtGState'));
  return { text, states: gs ? gs.entries().map(([, v]) => String(doc.context.lookup(v))).join(' ') : '' };
}
async function textOf(bytes, n) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, isEvalSupported: false }).promise;
  const { items } = await (await doc.getPage(n + 1)).getTextContent();
  return items.map(i => i.str).join(' ');
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test.describe('with a mouse', () => {
  test.skip(({ isMobile }) => isMobile, 'a phone draws with the finger (below)');

  test('draws, highlights, whites out and redacts; the download has each one and no text under Tachar', async ({ page }) => {
    // Dibujar: a free line; the row stays on for another, and a click without a drag ends it
    await pick(page, 'Dibujar');
    await expect(page.locator('.toast').filter({ hasText: 'Dibujar · Esc para terminar' })).toBeVisible();
    await drag(page, [[0.15, 0.82], [0.25, 0.78], [0.35, 0.86], [0.45, 0.8]]);
    await expect(page.locator('#pages .pl-ink')).toHaveCount(1);
    await expect(page.locator('#pages .pl-ink > svg path')).toHaveAttribute('d', /^M[\d.]+ [\d.]+Q/);
    expect(await placing(page)).toBe(true);
    await drag(page, [[0.55, 0.82], [0.7, 0.88]]);
    await expect(page.locator('#pages .pl-ink')).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+z'); // each line is its own Deshacer step
    await expect(page.locator('#pages .pl-ink')).toHaveCount(1);
    await shot(page, 'draw');
    await page.keyboard.press('Escape');
    await expect.poll(() => placing(page)).toBe(false);

    // Resaltar over a line of the text
    const line = page.locator('#pages .sheet').first().locator('.pdftext span[data-item]').filter({ hasText: /\w{4,}/ }).first();
    const lb = await line.boundingBox();
    const sb = await sheet(page).boundingBox();
    const fx = x => (x - sb.x) / sb.width, fy = y => (y - sb.y) / sb.height;
    await pick(page, 'Resaltar');
    await drag(page, [[fx(lb.x), fy(lb.y + lb.height / 2)], [fx(lb.x + lb.width), fy(lb.y + lb.height / 2)]]);
    await expect(page.locator('#pages .pl-hl')).toHaveCount(1);
    expect(await page.locator('#pages .pl-hl').evaluate(el => getComputedStyle(el).mixBlendMode)).toBe('multiply');
    await shot(page, 'highlight');

    // Tapar: another row ends the one that is on
    await pick(page, 'Tapar');
    await drag(page, [[0.6, 0.6], [0.85, 0.66]]);
    await expect(page.locator('#pages .pl-white')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // a mark is an element like the others: chosen, moved and removed
    const white = page.locator('#pages .pl-white');
    const before = await white.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 - 40, before.y + before.height / 2 + 20, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await white.boundingBox()).x)).toBe(Math.round(before.x - 40));
    await expect(white).toHaveClass(/\bsel\b/);

    // Tachar on page 2: the tooltip says what happens, and the text under it goes on download
    await page.getByRole('button', { name: 'Añadir a la página' }).click();
    await expect(page.getByRole('menuitem', { name: 'Tachar', exact: true })).toHaveAttribute('title', 'El texto debajo se elimina al descargar');
    await shot(page, 'menu');
    await page.keyboard.press('Escape');
    const words = await sheet(page, 1).locator('.pdftext span[data-item]').filter({ hasText: /\w{4,}/ }).first().textContent();
    await pick(page, 'Tachar');
    await drag(page, [[0.05, 0.05], [0.95, 0.5]], 1);
    await expect(page.locator('#pages .pl-redact')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await shot(page, 'redact');

    const { bytes, pdf } = await downloadPdf(page);
    // page 1: the line, the highlighter (multiplied, translucent) and the white box, drawn as vectors over the text that is still there
    const one = contentOf(pdf, 0);
    expect(one.text).toMatch(/\b1 J\b/); // the pen's round caps
    expect(one.text).toMatch(/ [vc]\n/); // its curves
    expect(one.text).toMatch(/\b1 1 1 rg\b/); // Tapar
    expect(one.states).toMatch(/\/BM \/Multiply/);
    expect(await textOf(bytes, 0)).toMatch(/\w{4,}/);
    // page 2: a picture only, with no text to copy
    expect(await textOf(bytes, 1)).toBe('');
    expect(await textOf(bytes, 1)).not.toContain(words.trim());
    const res = pdf.getPage(1).node.Resources();
    expect(res.lookup(PDFName.of('XObject')).keys()).toHaveLength(1);
    expect(res.lookup(PDFName.of('Font')).keys()).toHaveLength(0);
    // the rest of the document keeps its text
    expect(await textOf(bytes, 2)).toMatch(/\w{4,}/);
  });

  test('a mark is copied with ⌘D and stays with the document in Archivos', async ({ page }) => {
    await pick(page, 'Tapar');
    await drag(page, [[0.2, 0.2], [0.4, 0.3]]);
    await page.keyboard.press('Escape');
    await pick(page, 'Dibujar');
    await drag(page, [[0.2, 0.5], [0.3, 0.55], [0.4, 0.5]]);
    await page.keyboard.press('Escape');
    await page.locator('#pages .pl-white').click();
    await page.keyboard.press('ControlOrMeta+d');
    await expect(page.locator('#pages .pl-white')).toHaveCount(2);
    const d = await page.locator('#pages .pl-ink > svg path').getAttribute('d');
    await page.waitForTimeout(1200); // the save waits a moment after the last change
    await page.reload();
    await page.locator('.fcard').first().click();
    await expect(page.locator('#pages .pl-white')).toHaveCount(2);
    await expect(page.locator('#pages .pl-ink > svg path')).toHaveAttribute('d', d);
  });
});

test.describe('with a finger', () => {
  test.skip(({ isMobile }) => !isMobile, 'touch drawing is tried on the phone');

  test('the finger draws instead of scrolling while Dibujar is on, and Listo ends it', async ({ page }) => {
    await pick(page, 'Dibujar');
    await expect(page.locator('.toast').filter({ hasText: 'Dibuja con el dedo' })).toBeVisible();
    expect(await sheet(page).locator('.content').evaluate(el => getComputedStyle(el).touchAction)).toBe('none');
    // a touch stroke, as the browser sends it: pointer events of a finger
    await page.evaluate(() => {
      const c = document.querySelector('#pages .sheet .content');
      const r = c.getBoundingClientRect();
      const ev = (type, x, y) => new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: r.left + r.width * x, clientY: r.top + r.height * y });
      c.dispatchEvent(ev('pointerdown', 0.2, 0.3));
      for (let i = 1; i <= 10; i++) c.dispatchEvent(ev('pointermove', 0.2 + i * 0.03, 0.3 + (i % 2) * 0.02));
      c.dispatchEvent(ev('pointerup', 0.5, 0.3));
    });
    await expect(page.locator('#pages .pl-ink')).toHaveCount(1);
    await shot(page, 'touch');
    await page.locator('.toast').getByRole('button', { name: 'Listo' }).click();
    await expect.poll(() => placing(page)).toBe(false);
  });
});
