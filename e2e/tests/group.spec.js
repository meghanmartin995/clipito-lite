import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { openApp, openPdf } from '../fixtures/app.js';

/* #138: several placed elements chosen together, with a box or Shift + click on a desktop and with a long press on the iPhone. */

const DESKTOP = ['chromium', 'webkit'];
const placed = page => page.locator('#pages .pl');
const chosen = page => page.locator('#pages .pl.sel');

/* A point of the first page, as fractions of its size, in page coordinates. */
async function at(page, fx, fy) {
  const box = await page.locator('#pages .sheet').first().boundingBox();
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

/* Three dates at the left of the first page, one under the other, with nothing selected. */
async function threeDates(page) {
  for (const fy of [0.3, 0.45, 0.6]) {
    await page.getByRole('button', { name: 'Añadir a la página' }).click();
    await page.getByRole('menuitem', { name: 'Fecha' }).click();
    const sheet = page.locator('#pages .sheet').first();
    const box = await sheet.boundingBox();
    await sheet.click({ position: { x: box.width * 0.3, y: box.height * fy } });
  }
  await expect(placed(page)).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(chosen(page)).toHaveCount(0);
}

const positions = page => placed(page).evaluateAll(els => els.map(el => [parseFloat(el.style.left), parseFloat(el.style.top)]));

test.describe('desktop', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!DESKTOP.includes(testInfo.project.name), 'The box and Shift + click need a mouse and a keyboard: desktop Chromium and WebKit');
  });

  test('a box over two dates chooses both; Delete removes them and one undo brings both back', async ({ page }) => {
    await openApp(page);
    await openPdf(page, CONTRACT);
    await threeDates(page);

    const from = await at(page, 0.04, 0.25);
    const to = await at(page, 0.5, 0.5);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await expect(page.locator('.marquee')).toBeVisible();
    await page.mouse.up();
    await expect(page.locator('.marquee')).toHaveCount(0);
    await expect(chosen(page)).toHaveCount(2);
    await expect(placed(page)).toHaveCount(3); // the click that ends the box adds no text

    await page.keyboard.press('Delete');
    await expect(placed(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(placed(page)).toHaveCount(3);
  });

  test('Shift + click adds the third, dragging one moves the three and Escape clears them', async ({ page }) => {
    await openApp(page);
    await openPdf(page, CONTRACT);
    await threeDates(page);

    const items = placed(page);
    await items.nth(0).click();
    await items.nth(1).click({ modifiers: ['Shift'] });
    await items.nth(2).click({ modifiers: ['Shift'] });
    await expect(chosen(page)).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Quitar' })).toHaveCount(0); // a group shows no remove button on each element

    const before = await positions(page);
    const box = await items.nth(1).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 6 });
    await page.mouse.up();
    const after = await positions(page);
    const dx = after[0][0] - before[0][0];
    const dy = after[0][1] - before[0][1];
    expect(dx).toBeGreaterThan(1);
    expect(dy).toBeGreaterThan(0.5);
    for (let i = 1; i < 3; i++) {
      expect(after[i][0] - before[i][0]).toBeCloseTo(dx, 1);
      expect(after[i][1] - before[i][1]).toBeCloseTo(dy, 1);
    }
    await expect(chosen(page)).toHaveCount(3);

    await page.keyboard.press('Escape');
    await expect(chosen(page)).toHaveCount(0);
  });

  test('one element chosen alone keeps its remove button and Delete removes only it', async ({ page }) => {
    await openApp(page);
    await openPdf(page, CONTRACT);
    await threeDates(page);

    await placed(page).nth(1).click();
    await expect(chosen(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Quitar' })).toBeVisible();
    await page.keyboard.press('Delete');
    await expect(placed(page)).toHaveCount(2);
  });
});

test.describe('iPhone', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'iphone', 'The long press is tried on the iPhone');
  });

  /* A finger on the element: the pointer events Safari sends, held for ms. */
  const press = (locator, ms) => locator.evaluate(async (el, hold) => {
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    el.dispatchEvent(new PointerEvent('pointerdown', init));
    await new Promise(done => setTimeout(done, hold));
    window.dispatchEvent(new PointerEvent('pointerup', init));
  }, ms);

  test('a long press starts choosing, a tap adds another and «Borrar (2)» removes both', async ({ page }) => {
    await openApp(page);
    await openPdf(page, CONTRACT);
    await threeDates(page);

    await press(placed(page).nth(0), 700);
    await expect(chosen(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Borrar (1)' })).toBeVisible();
    await press(placed(page).nth(2), 50);
    await expect(chosen(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Borrar (2)' }).click();
    await expect(placed(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Borrar \(/ })).toHaveCount(0);
  });

  test('a short tap is the usual selection, without the bar', async ({ page }) => {
    await openApp(page);
    await openPdf(page, CONTRACT);
    await threeDates(page);

    await press(placed(page).nth(1), 50);
    await expect(chosen(page)).toHaveCount(1);
    await expect(page.getByRole('button', { name: /^Borrar \(/ })).toHaveCount(0);
  });
});
