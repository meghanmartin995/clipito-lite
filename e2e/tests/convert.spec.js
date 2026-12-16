import { test, expect, converted, convertFails } from '../fixtures/fake-api.js';
import { CONTRACT, DOCX, FORM } from '../fixtures/samples.js';
import { downloadPdf, openApp, openPdf, readPdf, thumbnails } from '../fixtures/app.js';

const docxFile = (name, bytes = 'contenido') => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
const toast = page => page.locator('.toast');

test('opens a docx as the converted PDF', async ({ page, api }) => {
  const { pageCount } = await readPdf(FORM);
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await expect(page.locator('#pages .sheet')).toHaveCount(pageCount);

  const [call, ...others] = api.callsTo('POST', '/api/convert');
  expect(others).toEqual([]);
  expect(call.headers['x-client-id']).toBeTruthy();
  expect(call.headers['content-type']).toContain('multipart/form-data');
  expect(call.raw.toString('latin1')).toContain('filename="carta-ejemplo.docx"');

  // The document is the converted PDF, named after the original, and not the example contract.
  const { name, pdf } = await downloadPdf(page);
  expect(name).toBe('carta-ejemplo.pdf');
  expect(pdf.getPageCount()).toBe(pageCount);
});

test('does not say that something was converted when it was not', async ({ page, api }) => {
  api.replyConvert(convertFails(502, 'converter_unavailable'));
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(page.getByText('Convertido a PDF')).toHaveCount(0);
});

test('shows that it is converting while the API answers', async ({ page }) => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname === '/api/convert', async route => {
    await held;
    await route.fallback();
  });
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(page.getByRole('status').filter({ hasText: 'Convirtiendo a PDF…' })).toBeVisible();
  await expect(thumbnails(page)).toHaveCount(0);
  release();
  await expect(thumbnails(page).first()).toBeVisible();
});

test('limit reached opens nothing', async ({ page, api }) => {
  api.replyConvert(convertFails(429, 'limit_reached'));
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(toast(page)).toContainText('límite de conversiones de hoy');
  await expect(thumbnails(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  expect(api.callsTo('POST', '/api/convert')).toHaveLength(1);
});

test('converter unavailable opens nothing', async ({ page, api }) => {
  api.replyConvert(convertFails(502, 'converter_unavailable'));
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(toast(page)).toContainText('El conversor no responde');
  await expect(toast(page)).toContainText('Prueba en un minuto');
  await expect(thumbnails(page)).toHaveCount(0);
});

test('a sleeping API without a JSON body counts as converter unavailable', async ({ page, api }) => {
  api.replyConvert({ status: 503, body: 'Service Unavailable' });
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(toast(page)).toContainText('El conversor no responde');
  await expect(thumbnails(page)).toHaveCount(0);
});

test('a document the converter cannot convert opens nothing', async ({ page, api }) => {
  api.replyConvert(convertFails(422, 'conversion_failed'));
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(toast(page)).toContainText('Este archivo no se puede convertir');
  await expect(thumbnails(page)).toHaveCount(0);
});

test('a file over 20 MB is not uploaded', async ({ page, api }) => {
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(docxFile('enorme.docx', 'x'.repeat(20 * 1024 * 1024 + 1)));
  await expect(toast(page)).toContainText('pasa de 20 MB');
  await expect(thumbnails(page)).toHaveCount(0);
  expect(api.callsTo('POST', '/api/convert')).toHaveLength(0);
});

test('adds a docx to an open PDF', async ({ page, api }) => {
  const base = await readPdf(CONTRACT);
  const added = await readPdf(FORM);
  await openApp(page);
  await openPdf(page, CONTRACT);
  await page.locator('#pdfIn').setInputFiles(DOCX);
  await expect(thumbnails(page)).toHaveCount(base.pageCount + added.pageCount);
  expect(api.callsTo('POST', '/api/convert')).toHaveLength(1);
  const { pdf } = await downloadPdf(page);
  expect(pdf.getPageCount()).toBe(base.pageCount + added.pageCount);
});

test('adding a docx that fails to convert leaves the document as it was', async ({ page, api }) => {
  api.replyConvert(convertFails(502, 'converter_unavailable'));
  const base = await readPdf(CONTRACT);
  await openApp(page);
  await openPdf(page, CONTRACT);
  await page.locator('#pdfIn').setInputFiles(DOCX);
  await expect(toast(page)).toContainText('El conversor no responde');
  await expect(thumbnails(page)).toHaveCount(base.pageCount);
});

test('the PDF returned can be any converted file', async ({ page, api }) => {
  api.replyConvert(converted(CONTRACT));
  const { pageCount } = await readPdf(CONTRACT);
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(docxFile('informe.docx'));
  await expect(thumbnails(page)).toHaveCount(pageCount);
  expect((await downloadPdf(page)).name).toBe('informe.pdf');
});
