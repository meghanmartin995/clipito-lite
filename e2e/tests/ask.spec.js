import { test, expect, actions, answer, blocked, streamed, BLOCKED_MESSAGE } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { PDFName } from '@cantoo/pdf-lib';
import { askBox, askWhenFree, downloadPdf, answerInChat, openApp, openPdf, readPdf, sideQuestion, thumbnails, drawSignature } from '../fixtures/app.js';

/* The machine-readable AI mark of a downloaded PDF (AI Act art. 50.2): its Info entry, or null. */
const aiMark = pdf => pdf.context.lookup(pdf.context.trailerInfo.Info)?.lookup(PDFName.of('ClipitoAIAssisted'))?.decodeText() ?? null;

/* An answer of the box, as the chat shows it: once, in the thread (its card in #askOut keeps only the IA label and thumbs). */
const said = (page, text) => page.getByRole('log').locator('.convo-ans').getByText(text, { exact: true });

async function ask(page, request) {
  await askBox(page).fill(request);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
}

test.beforeEach(async ({ page }) => {
  // Keeps the texts the step bar shows, in order, because each step lasts only until the next one starts.
  await page.addInitScript(() => {
    window.__steps = [];
    new MutationObserver(() => {
      const text = document.querySelector('.agent')?.textContent;
      if (text && window.__steps.at(-1) !== text) window.__steps.push(text);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test('the box sends the request and the number of pages of the open document', async ({ page, api }) => {
  const { pageCount } = await readPdf(CONTRACT);
  api.replyAsk(answer('Es un contrato de servicios.'));
  await ask(page, '¿De qué va este documento?');

  await expect(said(page, 'Es un contrato de servicios.')).toBeVisible();
  const [call] = api.callsTo('POST', '/api/ask');
  expect(call.body.request).toBe('¿De qué va este documento?');
  expect(call.body.page_count).toBe(pageCount);
  expect(call.headers['x-client-id']).toMatch(/\S/);
});

test('the box sends the text of the PDF as pages, with the current page', async ({ page, api }) => {
  api.replyAsk(answer('Es un contrato de servicios.'));
  await ask(page, '¿De qué va este documento?');

  await expect(said(page, 'Es un contrato de servicios.')).toBeVisible();
  const [call] = api.callsTo('POST', '/api/ask');
  expect(call.body.pages.map(p => p.page)).toEqual(Array.from({ length: call.body.page_count }, (_, i) => i + 1));
  expect(call.body.pages[0].text).toContain('CONTRATO DE PRESTACIÓN DE SERVICIOS');
  expect(call.body.current_page).toBe(1);
  expect(call.body.page_text).toBeUndefined();
});

test('a request with several steps shows each step, changes the document and can be undone', async ({ page, api }) => {
  const first = page.locator('#pages .sheet').first();
  await expect(thumbnails(page)).toHaveCount(3);
  api.replyAsk(actions(
    { name: 'rotate_pages', input: { pages: [1], degrees: 90 } },
    { name: 'delete_pages', input: { pages: [3] } },
  ));
  await ask(page, 'Gira la primera página y borra la tercera');

  await expect.poll(() => page.evaluate(() => window.__steps)).toEqual(['IAPaso 1 de 2Girando páginas', 'IAPaso 2 de 2Borrando páginas', 'IAHecho✓Girar páginas✓Borrar páginasDeshacer todo']);
  await expect(thumbnails(page)).toHaveCount(2);
  await expect(first).toHaveCSS('aspect-ratio', '842 / 595');

  await page.keyboard.press('ControlOrMeta+z');
  await expect(thumbnails(page)).toHaveCount(3);
  await expect(first).toHaveCSS('aspect-ratio', '842 / 595');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842');
  await expect(thumbnails(page)).toHaveCount(3);
});

test('a PDF the box changed carries the machine-readable AI mark; one changed only by hand does not', async ({ page, api }) => {
  await thumbnails(page).first().hover();
  await page.getByRole('button', { name: 'Girar página 1' }).click();
  expect(aiMark((await downloadPdf(page)).pdf)).toBeNull();

  api.replyAsk(actions({ name: 'rotate_pages', input: { pages: [2], degrees: 90 } }));
  await ask(page, 'Gira la segunda página');
  await expect(page.locator('#pages .sheet').nth(1)).toHaveCSS('aspect-ratio', '842 / 595');
  const { bytes, pdf } = await downloadPdf(page);
  expect(aiMark(pdf)).toBe('true');
  expect(Buffer.from(bytes).toString('utf8')).toContain('<clipito:aiAssisted>true</clipito:aiAssisted>');
});

test('Undo all in the step bar undoes the whole request and redo brings it back one step at a time', async ({ page, api }) => {
  const first = page.locator('#pages .sheet').first();
  await expect(thumbnails(page)).toHaveCount(3);
  api.replyAsk(actions(
    { name: 'rotate_pages', input: { pages: [1], degrees: 90 } },
    { name: 'delete_pages', input: { pages: [3] } },
  ));
  await ask(page, 'Gira la primera página y borra la tercera');

  const bar = page.locator('.agent');
  await expect(bar.getByRole('button', { name: 'Deshacer todo' })).toBeVisible();
  await expect(bar.locator('.ai')).toHaveText('IA');
  await bar.getByRole('button', { name: 'Deshacer todo' }).click();
  await expect(thumbnails(page)).toHaveCount(3);
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842');
  await expect(bar).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(first).toHaveCSS('aspect-ratio', '842 / 595');
  await expect(thumbnails(page)).toHaveCount(3);
});

test('an answer shows each quote in its own block and the IA label and thumbs in a meta row; the page link goes to the page', async ({ page, api }) => {
  api.replyAsk({ status: 200, body: { blocked: false, message: null, model: 'claude-haiku-5-5', trace_id: '0123456789abcdef0123456789abcdef', tool_calls: [{ name: 'answer', input: {
    text: 'Las firmas van en la última página.',
    evidence: [{ quote: 'CONTRATO DE PRESTACIÓN DE SERVICIOS', page: 1 }, { quote: 'Firmas', page: 3 }],
  } }] } });
  await ask(page, '¿Dónde se firma?');

  // the answer and its quotes show once, in the thread; right under them, the meta row of its card
  const turn = page.getByRole('log').locator('.convo-turn').last();
  await expect(turn.locator('.convo-ans')).toHaveText('Las firmas van en la última página.');
  const quotes = turn.locator('.quotes > .quote');
  await expect(quotes).toHaveCount(2);
  await expect(quotes.first()).toHaveCSS('border-left-width', '2px');
  const meta = page.locator('#askOut .answer .ansmeta');
  await expect(meta).toBeVisible();
  const [turnBox, metaBox] = [await turn.boundingBox(), await meta.boundingBox()];
  expect(metaBox.y).toBeGreaterThanOrEqual(turnBox.y + turnBox.height - 1);
  expect(metaBox.y).toBeLessThan(turnBox.y + turnBox.height + 24);
  await expect(meta.locator('.ai')).toHaveAttribute('title', /Claude Haiku 5\.5/);
  await expect(meta.getByRole('button', { name: 'Respuesta útil' })).toBeVisible();
  await expect(meta.getByRole('button', { name: 'Respuesta no útil' })).toBeVisible();

  const third = page.locator('#pages .sheet').nth(2);
  await expect(third).not.toBeInViewport({ ratio: 0.5 });
  await quotes.nth(1).getByText('pág. 3').click();
  await expect(third).toBeInViewport();
});

test('a blocked request shows the fixed message without the IA label', async ({ page, api }) => {
  api.replyAsk({ status: 200, body: { blocked: true, message: BLOCKED_MESSAGE, tool_calls: [], model: null, trace_id: '0123456789abcdef0123456789abcdef' } });
  await ask(page, '¿Cuál es la capital de Francia?');

  const out = page.locator('#askOut');
  await expect(out.locator('.answer')).toContainText(BLOCKED_MESSAGE);
  await expect(out.locator('.answer .ai')).toHaveCount(0);
  await expect(out.getByText('IA', { exact: true })).toHaveCount(0);
  // the thumbs stay, so a wrong block can be told
  await expect(out.getByRole('button', { name: 'Respuesta no útil' })).toBeVisible();
  await expect(thumbnails(page)).toHaveCount(3);
});

test('the translation shows each page in order without page marks or markers', async ({ page, api }) => {
  api.replyAsk({
    status: 200,
    body: {
      blocked: false,
      message: null,
      model: 'claude-haiku-5-5',
      tool_calls: [{ name: 'translate', input: { language: 'en' } }],
      translation: { language: 'en', text: '[Page 2 (current)]\nPrice: 1,800 euros\n\n[Page 1]\nSERVICES AGREEMENT with ID {{dni_3}}\n\n[Page 3]\nSignatures', partial: false },
    },
  });
  await ask(page, 'Tradúcelo al inglés');

  const copy = page.locator('.trans');
  await expect(copy.getByRole('heading')).toHaveText(['Página 1', 'Página 2', 'Página 3']);
  await expect(copy.locator('section').nth(0)).toContainText('SERVICES AGREEMENT');
  await expect(copy.locator('section').nth(1)).toContainText('Price: 1,800 euros');
  await expect(copy.locator('section').nth(2)).toContainText('Signatures');
  const text = await copy.innerText();
  expect(text).not.toMatch(/\[|\]|current|actual|\{\{|\}\}/);
  // the box sends the pages with their numbers and the current page; the API writes the headings the translation keeps
  const [call] = api.callsTo('POST', '/api/ask');
  expect(call.body.pages.map(p => p.page)).toEqual([1, 2, 3]);
  expect(call.body.current_page).toBe(1);
});

test('stopping the details asked in the box shows the fill step as cancelled and stops the request', async ({ page, api }) => {
  api.replyAsk({
    status: 200,
    body: { blocked: false, message: null, model: 'claude-haiku-5-5', tool_calls: [{ name: 'fill', input: {} }, { name: 'sign', input: {} }] },
  });
  await ask(page, 'Rellénalo y fírmalo');
  await page.locator('.convo-ask').getByRole('button', { name: 'profesional', exact: true }).click(); // the fill step asks the side first
  const dialog = page.getByRole('dialog');
  await expect(page.locator('#askOut .guide')).toContainText('Para rellenarlo necesito:');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');

  const bar = page.locator('.agent');
  await expect(bar).toContainText('Rellenar los huecos · cancelado');
  await expect(bar).not.toContainText('✓');
  await expect(bar).not.toContainText('Hecho');
  await expect(bar.getByRole('button', { name: 'Deshacer todo' })).toHaveCount(0);
  await expect(dialog).toHaveCount(0); // the signature window never opened
  await expect(page.getByRole('button', { name: 'Rellenar por mí' })).toBeVisible();
  expect(aiMark((await downloadPdf(page)).pdf)).toBeNull();
});

test('translating without Chrome AI shows the copy from the API', async ({ page, api }) => {
  api.replyAsk({
    status: 200,
    body: {
      blocked: false,
      message: null,
      model: 'claude-haiku-5-5',
      tool_calls: [{ name: 'translate', input: { language: 'en' } }],
      translation: { language: 'en', text: 'Page 1\nSERVICES AGREEMENT\n\nPage 2\nPrice: 1,800 euros', partial: false },
    },
  });
  await ask(page, 'Tradúcelo al inglés');

  const copy = page.locator('.trans');
  await expect(copy.getByText('SERVICES AGREEMENT')).toBeVisible();
  await expect(copy.getByRole('heading', { name: 'Página 1' })).toBeVisible();
  await expect(copy.getByRole('heading', { name: 'Página 2' })).toBeVisible();
  await expect(copy.getByText('Price: 1,800 euros')).toBeVisible();
  await expect(page.locator('h2 .ai')).toHaveAttribute('title', /Claude Haiku 5\.5/);
  const [call] = api.callsTo('POST', '/api/ask');
  expect(call.body.translate_on_server).toBe(true);
  expect(api.callsTo('POST', '/api/ask')).toHaveLength(1);
  await expect(thumbnails(page)).toHaveCount(3);
});

test('an action after the daily limit shows its message and the box says only questions are left', async ({ page, api }) => {
  api.replyAsk({
    status: 429,
    body: { detail: 'Las acciones de hoy se han acabado. Las preguntas siguen funcionando.', error: 'actions_limit_reached' },
  });
  await ask(page, 'Borra la tercera página');

  await expect(page.locator('#askOut').getByText('Las preguntas siguen funcionando.')).toBeVisible();
  await expect(askBox(page)).toHaveAttribute('placeholder', 'Hoy ya solo preguntas');
  await expect(page.getByRole('button', { name: 'Enviar petición' })).toBeDisabled(); // empty field; typing enables it
  await askBox(page).fill('¿De qué va?');
  await expect(page.getByRole('button', { name: 'Enviar petición' })).toBeEnabled();
  await expect(thumbnails(page)).toHaveCount(3);
});

test('the IA label of an answer names the model that replied', async ({ page, api }) => {
  api.replyAsk({
    status: 200,
    body: { blocked: false, message: null, model: 'claude-haiku-5-5', tool_calls: [{ name: 'answer', input: { text: 'Es un contrato.' } }] },
  });
  await ask(page, '¿De qué va?');

  await expect(said(page, 'Es un contrato.')).toBeVisible();
  await expect(page.locator('#askOut .answer .ai')).toBeVisible();
  await expect(page.locator('#askOut .answer .ai')).toHaveAttribute('title', /Claude Haiku 5\.5/);
});

test('«fírmalo y gira la primera página» asks the side first, the next step waits for the answer, and the side stays for the document', async ({ page, api }) => {
  const first = page.locator('#pages .sheet').first();
  const question = page.locator('.convo-ask');
  api.replyAsk(actions({ name: 'sign', input: {} }, { name: 'rotate_pages', input: { pages: [1], degrees: 90 } }));
  await ask(page, 'Fírmalo y gira la primera página');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await page.waitForTimeout(500);
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842'); // the rotation waits for the answer
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(first).toHaveCSS('aspect-ratio', '842 / 595');

  // the side stays for the document: undo both steps and ask again, it signs without asking
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  api.replyAsk(actions({ name: 'sign', input: {} }));
  await ask(page, 'Fírmalo');
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(question.filter({ hasText: '¿Firmas como' })).toHaveCount(0); // the next step («Firmado. ¿Lo descargas…?») may come; the side question does not
});

test('closing the side question with Esc signs nothing and the request stops there', async ({ page, api }) => {
  const first = page.locator('#pages .sheet').first();
  const question = page.locator('.convo-ask', { hasText: '¿Firmas' });
  // the first time the signature window comes before the question
  api.replyAsk(actions({ name: 'sign', input: {} }));
  await ask(page, 'Fírmalo');
  const dialog = page.getByRole('dialog');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(question).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);

  // with the signature saved, closing the question stops the request: the rotation after it does not run
  api.replyAsk(actions({ name: 'sign', input: {} }, { name: 'rotate_pages', input: { pages: [1], degrees: 90 } }));
  await askWhenFree(page, api, 'Fírmalo y gira la primera página');
  await expect(question).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(page.locator('.agent', { hasText: 'cancelado' })).toHaveCount(1);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842');
});

test('«rellénalo y fírmalo» asks the side once, at the fill step, and the sign step uses the answer', async ({ page, api }) => {
  api.replyAsk(actions({ name: 'fill', input: {} }, { name: 'sign', input: {} }));
  await ask(page, 'Rellénalo y fírmalo');
  const question = sideQuestion(page);
  await expect(question).toContainText('¿Rellenas como cliente o como profesional?');
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await answerInChat(page);
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(sideQuestion(page)).toHaveCount(0);
  const left = parseFloat(await page.locator('#pages .pl-sig').evaluate(el => el.style.left));
  expect(left).toBeGreaterThan(50); // «Fdo. El profesional»
  await expect(page.locator('.agent')).toContainText('Hecho');
});

test('the second request carries the first as history, and the conversation list shows both and comes back after a reload (#211)', async ({ page, api }) => {
  api.replyAsk(
    { status: 200, body: { blocked: false, message: null, model: 'claude-haiku-5-5', tool_calls: [{ name: 'answer', input: { text: 'Son 1.800 € más IVA.', evidence: [{ quote: 'SEGUNDA. PRECIO', page: 2 }] } }] } },
    answer('El 50 % a la firma y el 50 % a la entrega.'),
  );
  await ask(page, '¿Cuánto es el precio?');
  await expect(said(page, 'Son 1.800 € más IVA.')).toBeVisible();
  await ask(page, '¿y cuándo se paga?');
  await expect(said(page, 'El 50 % a la firma y el 50 % a la entrega.')).toBeVisible();

  const [first, second] = api.callsTo('POST', '/api/ask');
  expect(first.body.history).toBeUndefined();
  expect(second.body.history).toEqual([{ request: '¿Cuánto es el precio?', result: 'Respuesta: Son 1.800 € más IVA.' }]);
  expect(second.body.history_summary).toBeUndefined();

  // no «Conversación (N)» pill: the chat is one panel with both turns; Ampliar, at its top, makes it taller
  await expect(page.getByRole('button', { name: /^Conversación/ })).toHaveCount(0);
  const box = page.locator('.ask');
  const list = page.getByRole('log', { name: 'Conversación con el asistente sobre este documento' });
  await expect(list).toBeVisible();
  await expect(list.locator('.convo-turn')).toHaveCount(2);
  await expect(list.locator('.convo-req')).toHaveText(['¿Cuánto es el precio?', '¿y cuándo se paga?']);
  await expect(list.locator('.convo-ans').last()).toHaveText('El 50 % a la firma y el 50 % a la entrega.');
  await expect(page.locator('#askOut').getByText('El 50 % a la firma y el 50 % a la entrega.')).toBeHidden(); // shown once, in the list
  const expand = page.getByRole('button', { name: 'Ampliar' });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  const short = (await list.boundingBox()).height;
  await expand.click();
  await expect(box).toHaveClass(/convo-wide/);
  await expect.poll(async () => (await list.boundingBox()).height).toBeGreaterThanOrEqual(short);
  // the field stays at the foot of the panel, and the panel never scrolls sideways
  const panel = await box.boundingBox();
  const field = await page.locator('#askForm').boundingBox();
  const listBox = await list.boundingBox();
  expect(field.y).toBeGreaterThan(listBox.y + listBox.height - 1);
  expect(field.y + field.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Reducir' }).click();
  await expect(box).not.toHaveClass(/convo-wide/);
  await expand.click();
  await list.getByText('pág. 2').click(); // a quote goes to its page and the panel goes back to its size
  await expect(box).not.toHaveClass(/convo-wide/);
  await expect(page.locator('#pages .sheet').nth(1)).toBeInViewport();
  await expand.click();
  await expect(box).toHaveClass(/convo-wide/);
  await page.keyboard.press('Escape');
  await expect(box).not.toHaveClass(/convo-wide/);
  // Ocultar conversación folds the thread to the field until the next message
  await page.getByRole('button', { name: 'Ocultar conversación' }).click();
  await expect(list).toBeHidden();
  await page.getByRole('button', { name: 'Ver conversación' }).click();
  await expect(list).toBeVisible();

  // the conversation is saved with the file: after a reload, opening it again shows it and the next request carries it
  const saved = () => page.evaluate(() => new Promise(done => {
    const open = indexedDB.open('clipito');
    open.onerror = () => done(null);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction(['files', 'conversations']);
      const files = t.objectStore('files').count();
      const talks = t.objectStore('conversations').getAll();
      t.oncomplete = () => { db.close(); done({ files: files.result, turns: talks.result.map(r => r.conversation.turns.length) }); };
    };
  }));
  await expect.poll(saved).toEqual({ files: 1, turns: [2] });
  await page.reload();
  await page.locator('[data-open]:visible').first().click();
  await expect(page.getByRole('button', { name: 'Ampliar' })).toBeVisible(); // the saved conversation, one press away
  api.replyAsk(answer('Tres meses.'));
  await ask(page, '¿y cuánto dura?');
  await expect(said(page, 'Tres meses.')).toBeVisible();
  expect(api.callsTo('POST', '/api/ask').at(-1).body.history.map(t => t.request)).toEqual(['¿Cuánto es el precio?', '¿y cuándo se paga?']);
});

test('the model chip sends Haiku by default and Sonnet once chosen, and remembers it', async ({ page, api }) => {
  const chip = page.getByRole('button', { name: 'Modelo: Haiku' });
  await expect(chip).toBeVisible();
  api.replyAsk(answer('Uno.'), answer('Dos.'));
  await ask(page, '¿De qué va?');
  await expect(said(page, 'Uno.')).toBeVisible();
  await chip.click();
  await page.getByRole('menuitemradio', { name: /Sonnet/ }).click();
  await expect(page.getByRole('button', { name: 'Modelo: Sonnet' })).toBeVisible();
  await ask(page, '¿Y la fecha?');
  await expect(said(page, 'Dos.')).toBeVisible();
  const [first, second] = api.callsTo('POST', '/api/ask');
  expect(first.body.model).toBe('haiku');
  expect(second.body.model).toBe('sonnet');
  expect(first.headers.accept).toBe('text/event-stream');
  expect(await page.evaluate(() => localStorage.getItem('clipito.ask-model'))).toBe('sonnet');
});

test('a streamed answer runs the validated result and names the model that answered', async ({ page, api }) => {
  api.replyAsk(streamed(
    [{ type: 'step', name: 'rotate_pages' }, { type: 'text', text: 'Giro' }],
    { body: { blocked: false, message: null, model: 'claude-sonnet-5-5', route: 'llm', tool_calls: [{ name: 'rotate_pages', input: { pages: [1], degrees: 90 } }, { name: 'answer', input: { text: 'Girada.' } }] } },
  ));
  await ask(page, 'Gira la primera página');
  await expect(page.locator('#pages .sheet').first()).toHaveCSS('aspect-ratio', '842 / 595');
  await expect(said(page, 'Girada.')).toBeVisible();
  await expect(page.locator('#askOut .ai')).toBeVisible();
  await expect(page.locator('#askOut .ai')).toHaveAttribute('title', 'Responde una IA (Claude Sonnet 5.5). Puede equivocarse.');
});
