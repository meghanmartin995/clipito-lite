import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../fixtures/fake-api.js';
import { DETAILS, answerInChat, detailAsk, openApp, pressMain, drawSignature } from '../fixtures/app.js';

/* A phone photo of a printed form lying on a table: perspective, the shadow of the phone, grain, JPEG (made by fixtures/make-form-photo.mjs). */
const PHOTO = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'formulario-foto.jpg');
const SAVED = {
  name: DETAILS.Nombre, dni: DETAILS['DNI / NIE'], address: DETAILS.Domicilio, email: DETAILS.Correo, phone: DETAILS.Teléfono, iban: DETAILS.IBAN,
};
const FORM_ORDER = ['name', 'dni', 'address', 'email', 'phone', 'date'];

test.describe('phone photo of a paper form', () => {
  // The text is read in the browser with Tesseract: Chromium and the iPhone (WebKit) are enough to show it, and it keeps the job short.
  test.beforeEach(({}, testInfo) => {
    test.skip(!['chromium', 'iphone'].includes(testInfo.project.name), 'OCR runs in Chromium and on the iPhone');
    test.setTimeout(120_000);
  });

  test('a phone photo of a paper form is read, filled with one press and signed beside «Firma:»', async ({ page }) => {
    // The second time: the details are already saved in this browser; the box shows them («Voy a usar») and one Usar fills.
    await page.addInitScript(saved => { if (!localStorage.getItem('clipito.details')) localStorage.setItem('clipito.details', saved); }, JSON.stringify(SAVED));
    const sent = [];
    page.on('request', request => { if (request.method() !== 'GET') sent.push(request.url()); });
    await openApp(page);
    await page.locator('#fileIn').setInputFiles(PHOTO);

    await expect(page.locator('#rail').getByLabel(/^Página \d+$/)).toHaveCount(1);
    await expect(page.locator('#fname')).toHaveText('formulario-foto');
    await expect(page.getByText('Texto leído. Ya se puede rellenar.')).toBeVisible({ timeout: 90_000 });

    await pressMain(page, 'Rellenar por mí', () => expect(detailAsk(page)).toContainText('Voy a usar:', { timeout: 2000 }));
    await expect(page.locator('#pages .fillspot[data-k="name"]')).toHaveCount(0); // nothing before Usar
    await answerInChat(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const spots = page.locator('#pages .fillspot');
    for (const [key, value] of Object.entries(SAVED).filter(([key]) => key !== 'iban')) {
      await expect(spots.filter({ hasText: value }), key).toHaveCount(1);
      await expect(page.locator(`#pages .fillspot[data-k="${key}"]`)).toHaveText(value);
    }
    const today = await page.evaluate(() => { const d = new Date(); return [d.getDate(), d.getMonth() + 1].map(n => String(n).padStart(2, '0')).join('/') + `/${d.getFullYear()}`; });
    await expect(page.locator('#pages .fillspot[data-k="date"]')).toHaveText(today);
    await expect(page.locator('#pages .fillspot.missing')).toHaveCount(0);

    // Each value sits on its own line of the form, in the order of the paper, to the right of its label.
    const boxes = [];
    for (const key of FORM_ORDER) boxes.push(await page.locator(`#pages .fillspot[data-k="${key}"]`).boundingBox());
    const sheet = await page.locator('#pages .sheet').first().boundingBox();
    boxes.forEach((box, i) => {
      expect(box.x, FORM_ORDER[i]).toBeGreaterThan(sheet.x + sheet.width * 0.2);
      expect(box.x + box.width, FORM_ORDER[i]).toBeLessThan(sheet.x + sheet.width);
      if (i) expect(box.y, `${FORM_ORDER[i]} below ${FORM_ORDER[i - 1]}`).toBeGreaterThan(boxes[i - 1].y + boxes[i - 1].height / 2);
    });
    await expect(page.getByRole('button', { name: 'Firmar por mí' })).toBeVisible();

    // «Firma:» was read with the same OCR: Firmar por mí signs to its right, below the date, without asking for a click
    const dialog = page.getByRole('dialog');
    await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
    await drawSignature(page);
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    const sig = page.locator('#pages .pl-sig');
    await expect(sig).toHaveCount(1);
    await expect(page.locator('body')).not.toHaveClass(/placing/);
    await expect(page.getByText(/(Haz clic|Toca) donde va tu firma/)).toHaveCount(0);
    // measured together, after signing: the page may have scrolled
    const placedBoxes = () => Promise.all([sig, page.locator('#pages .fillspot[data-k="date"]'), page.locator('#pages .sheet').first()].map(l => l.boundingBox()));
    await expect.poll(async () => { const [s, d, p] = await placedBoxes(); return s.x - (d.x - p.width * 0.05); }).toBeGreaterThan(0);
    const [signed, date, shown] = await placedBoxes();
    expect(signed.y).toBeGreaterThan(date.y + date.height / 2);
    expect(signed.x + signed.width).toBeLessThan(shown.x + shown.width);
    expect(sent).toEqual([]); // the photo and what was read from it never leave the browser
  });
});
