import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, openApp, openPdf } from '../fixtures/app.js';

async function ask(page, request) {
  await askBox(page).fill(request);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/* The boxes of the header pieces on screen: Archivos, the file name (while it shows), the steps bar and each action button
   that shows. None of them may cross another. */
async function expectNoOverlap(page) {
  const header = page.locator('#doc .topbar');
  const bar = page.locator('.agent');
  await expect(bar).toBeVisible();
  const boxes = [
    ['Archivos', await header.getByRole('button', { name: 'Archivos' }).boundingBox()],
    ['steps bar', await bar.boundingBox()],
  ];
  const name = header.locator('#fname');
  if (await name.isVisible()) boxes.push(['file name', await name.boundingBox()]); // on a phone the steps bar takes its place
  const buttons = await header.locator('.right button:visible').all();
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) boxes.push([`button ${await button.getAttribute('id')}`, await button.boundingBox()]);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, boxA] = boxes[i];
      const [b, boxB] = boxes[j];
      expect(overlap(boxA, boxB), `${a} ${JSON.stringify(boxA)} crosses ${b} ${JSON.stringify(boxB)}`).toBe(false);
    }
  }
}

test('while a request runs, the steps bar crosses nothing in the document header', async ({ page, api }) => {
  test.setTimeout(60_000); // the finished bar of the first request stays about 8 s before it goes
  await openApp(page);
  await openPdf(page, CONTRACT);
  const question = page.locator('.convo-ask', { hasText: '¿Firmas' });
  const bar = page.locator('.agent');

  // the first time the signature window comes first; closing the side question stops that request
  api.replyAsk(actions({ name: 'sign', input: {} }));
  await ask(page, 'Fírmalo');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Tu nombre').fill('Laura Martín Ruiz');
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(question).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await page.mouse.move(5, 400);
  await expect(bar).toHaveCount(0, { timeout: 15_000 });

  // with the signature saved, the request waits on the side question with «Paso 1 de 3 · Firmando» in the bar
  api.replyAsk(actions(
    { name: 'sign', input: {} },
    { name: 'rotate_pages', input: { pages: [1], degrees: 90 } },
    { name: 'delete_pages', input: { pages: [2] } },
  ));
  await ask(page, 'Fírmalo, gira la primera página y borra la segunda');
  await expect(question).toHaveCount(1);
  await expect(bar).toContainText('Paso 1 de 3');
  await expectNoOverlap(page);

  // the finished bar, with the three steps done and Deshacer todo, stays on its row too
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
  await expect(bar).toContainText('Deshacer todo');
  await expectNoOverlap(page);

  // once the bar goes, the file name is back
  await page.mouse.move(5, 400);
  await expect(bar).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('#fname')).toBeVisible();
});
