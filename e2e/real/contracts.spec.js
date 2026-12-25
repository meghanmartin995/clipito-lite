import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';

/* Real documents found online, against the real API and model (see real.config.js). Not part of the suite: the documents are not ours to
   commit and every run spends AI requests. For each document: open, Rellenar por mí answering what it asks, Firmar por mí, one question in
   the box and Descargar; the report lists what it asked, where each value landed, values over printed text or over each other, errors
   in the console and the time of each step. */
const MANIFEST = JSON.parse(readFileSync(process.env.QA_DOCS, 'utf8'))
  .map(doc => ({ ...doc, file: resolve(dirname(process.env.QA_DOCS), doc.file) })); // the paths are relative to the manifest
const ONLY = process.env.QA_ONLY ? process.env.QA_ONLY.split(',') : null;
const DOCS = MANIFEST.filter(doc => !ONLY || ONLY.includes(doc.name));
const OUT = process.env.QA_OUT || 'qa-out';

/* What the model said about the blanks of a document is kept in QA_ANSWERS and given again to the same question, so the five browsers
   (which draw the same page a little differently) cost one. The key has the code of the API that asks (QA_ASKER), so a change there asks anew. */
const ANSWERS = process.env.QA_ANSWERS;
async function keepAnswers(page) {
  if (!ANSWERS) return;
  mkdirSync(ANSWERS, { recursive: true });
  await page.route(/\/api\/fields\//, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const { images, ...asked } = request.postDataJSON();
    const key = createHash('sha256').update(JSON.stringify([process.env.QA_ASKER, new URL(request.url()).pathname, asked, images?.map(i => i.page)])).digest('hex').slice(0, 24);
    const file = join(ANSWERS, `${key}.json`);
    if (existsSync(file)) return route.fulfill(JSON.parse(readFileSync(file, 'utf8')));
    const response = await route.fetch({ timeout: 90_000 });
    const answer = { status: response.status(), headers: response.headers(), body: await response.text() };
    if (answer.status === 200) writeFileSync(file, JSON.stringify(answer));
    return route.fulfill(answer);
  });
}

const ME = {
  name: 'Lucía Gómez Pardo', dni: '48392716A', address: 'Calle Mayor 3, 2ºB, 28013 Madrid',
  email: 'lucia.gomez@ejemplo.es', phone: '612 345 678', iban: 'ES91 2100 0418 4502 0005 1332',
};

/* What a person would type for a question of the box, by its words; null skips it. */
/* Andrés Soto's fictitious details, for the questions about the other party («¿Quién es el vendedor?», «¿DNI del arrendador?»). */
const HIM = { name: 'Andrés Soto Vidal', dni: '11111111H', address: 'Calle Alcalá 20, 28014 Madrid', email: 'andres.soto@ejemplo.es', phone: '600 111 222', iban: 'ES60 0049 1500 0512 3456 7892' };

function answerFor(question) {
  const q = question.toLowerCase().replace(/^no lo he entendido\.\s*/, '');
  const other = /^¿qu[ií]én es|\bdel? (la )?(parte )?(vendedor|comprador|arrendador|arrendatari|propietari|inquilin|avalista|fiador|empresa|empleador|acreedor|deudor|landlord|tenant|seller|buyer|cliente|profesional|otra parte|progenitor 1|otro progenitor)|^(the )?(landlord|tenant|seller|buyer)'s/.test(q);
  const who = other ? HIM : ME;
  // «¿Quién es la parte vendedora? (nombre y DNI)»: everything the brackets ask, in one answer
  const asks = /\(([^)]+)\)\s*$/.exec(q)?.[1];
  if (asks && /^¿qui[eé]n (es|firma)/.test(q)) {
    const parts = asks.split(/,\s*|\s+y\s+/).map(w => (/nombre/.test(w) ? who.name : /dni|nie|nif/.test(w) ? who.dni : /domicilio|direcci/.test(w) ? who.address : /correo/.test(w) ? who.email : /tel/.test(w) ? who.phone : /iban/.test(w) ? who.iban : null)).filter(Boolean);
    if (parts.length) return parts.join(', ');
  }
  const rules = [
    [/^¿qui[eé]n (es|firma)|^who is/, who.name],
    [/cu[aá]ntas personas|how many people/, '2'],
    [/cu[aá]nt[oa]s (d[ií]as|meses|semanas|años|horas)|how many (days|months|weeks|years|hours)/, '30'],
    [/\b(cif|nif)\b/, 'B12345674'],
    [/empresa|razón social|sociedad|company|entidad/, 'Estudio Pardo SL'],
    [/parentesco|relaci[oó]n con/, 'madre'],
    [/\bcurso\b(?! escolar)|grade|class\b/, '3º de Primaria'],
    [/menor|hij[oa]|alumn[oa]|child|student/, 'Pablo Gómez Ruiz'],
    [/nombre|name/, who.name],
    [/dni|nie|pasaporte|passport|identidad|\bid\b/, who.dni],
    [/c[oó]digo postal|zip|postal/, '28013'],
    [/direcci|domicilio|address|calle/, who.address],
    [/correo|e-?mail/, who.email],
    [/tel[eé]fono|phone|m[oó]vil/, who.phone],
    [/iban|cuenta|account|bank/, who.iban],
    [/nacimiento|birth/, '14/03/1990'],
    [/nacionalidad|nationality/, 'española'],
    [/profesi|ocupaci|occupation|puesto|cargo|job/, 'diseñadora'],
    [/provincia|state|county/, 'Madrid'],
    [/ciudad|localidad|municipio|city|town|lugar/, 'Madrid'],
    [/matr[ií]cula|plate/, '1234 KLM'],
    [/bastidor|vin\b/, 'VF1RFB00X12345678'],
    [/marca|modelo|make|model|veh[ií]culo/, 'Seat Ibiza 1.0 TSI'],
    [/kil[oó]metr|mileage/, '85.000'],
    [/hora|time/, '10:00'],
    [/fecha|date|d[ií]a|cu[aá]ndo|when/, '15/01/2027'],
    [/precio|importe|renta|cantidad|euros|€|price|amount|rent|fianza|dep[oó]sito|deposit|salario|salary|sueldo|pago|fee/, '750 €'],
    [/cu[aá]nt[oa]s|n[uú]mero de|how many/, '2'],
    [/firma|signature/, null],
  ];
  for (const [pattern, value] of rules) if (pattern.test(q)) return value;
  return null;
}

/* The notes that mean a step did not work; the others only describe the document (no blanks, no signature line). */
const WRONG = /^(no Firmar button|no signature on the page|no Descargar button|download has|Copiar enlace disabled|the sender never saw)/;

const SIDE = /¿(Firmas|Rellenas) como/;
// the side Lucía takes when she is asked; Andrés, who signs after her, takes another
const LUCIA_SIDE = /arrendatari|inquilin|trabajador|comprador|cliente|clienta|tenant|employee|recipient|receiving|contractor|autorizante|solicitante|interesad|deudor|padre|madre|tutor|buyer/i;

function watch(page) {
  const problems = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (/\/healthz|favicon/.test(message.location().url)) return;
    problems.push(`console: ${message.text().slice(0, 300)}`);
  });
  return problems;
}

const chatText = page => page.evaluate(() => ['#convoList', '#askOut'].map(id => document.querySelector(id)?.innerText || '').join('\n')).catch(() => '');

/* A long document takes the model a while to read; past this the question is not coming. */
const READING = 120_000;

/* Waits until the box shows something to answer or has finished: a side question, a detail question, or Rellenado / the next button. */
async function nextQuestion(page, timeout = 25_000) {
  let end = Date.now() + timeout;
  const longest = Date.now() + READING;
  while (Date.now() < Math.min(end, longest)) {
    const side = page.locator('.convo-ask').filter({ hasText: SIDE }).last();
    if (await side.isVisible().catch(() => false) && await side.getByRole('button').count()) return { kind: 'side', el: side, text: (await side.innerText()).trim() };
    const guide = page.locator('#askOut .guide').last();
    if (await guide.isVisible().catch(() => false)) {
      const text = (await guide.locator('.anstext').innerText({ timeout: 1000 }).catch(() => '')).trim();
      if (/^(Leyendo el documento|Reading the document)/.test(text)) end = Date.now() + timeout; // still reading: a person waits for it
      else if (text) return { kind: 'guide', el: guide, text };
    }
    const dialog = page.getByRole('dialog');
    if (await dialog.isVisible().catch(() => false)) return { kind: 'dialog', el: dialog, text: (await dialog.innerText().catch(() => '')).slice(0, 300) };
    await page.waitForTimeout(400);
  }
  return null;
}

async function clickChip(el, names) {
  for (const name of names) {
    const chip = el.getByRole('button', { name, exact: true });
    if (await chip.count()) { await chip.first().click(); return name; }
  }
  return null;
}

/* Answers what the box asks while filling. Returns the log: each question and what was answered. */
async function answerAll(page, log, sidePick) {
  let last = '';
  let same = 0;
  for (let step = 0; step < 40; step++) {
    const q = await nextQuestion(page, step === 0 ? 30_000 : 12_000);
    if (!q) break;
    if (q.text === last) { if (++same > 3) { log.push({ q: q.text, a: '(stuck: same question 4 times)' }); break; } } else same = 0;
    last = q.text;
    if (q.kind === 'dialog') { log.push({ q: `[dialog] ${q.text}`, a: '(stopped)' }); break; }
    if (q.kind === 'side') {
      const buttons = q.el.getByRole('button');
      const names = await buttons.allInnerTexts();
      const pick = sidePick(names);
      await buttons.nth(names.indexOf(pick)).click();
      log.push({ q: q.text.replace(/\s+/g, ' '), a: `[${pick}] of ${JSON.stringify(names)}` });
      await page.waitForTimeout(600);
      continue;
    }
    const t = q.text;
    let a;
    if (/^(Para rellenarlo necesito:|Me falta )/.test(t)) a = await clickChip(q.el, ['Uno a uno']);
    else if (t.startsWith('Voy a usar')) a = await clickChip(q.el, ['Usar']);
    else if (t.startsWith('¿Lo guardo')) a = await clickChip(q.el, ['Guardar']);
    else if (t.startsWith('¿Pongo la fecha de hoy?')) a = await clickChip(q.el, ['Sí']);
    else if (/^¿Lo firmas o lo envías|^¿Lo descargas o lo envías|^Rellenado/.test(t)) break;
    else if (/^¿Eres |^¿Firmas como|^¿Rellenas como|^Are you /.test(t)) {
      const names = (await q.el.getByRole('button').allInnerTexts()).filter(n => !/^(Parar|Saltar|Stop|Skip)$/.test(n.trim()));
      const pick = names.length ? sidePick(names) : null;
      if (pick) { await q.el.getByRole('button', { name: pick, exact: true }).first().click(); a = `[${pick}] of ${JSON.stringify(names)}`; }
    }
    if (!a) {
      const value = answerFor(t);
      if (value) {
        await page.locator('#askIn').fill(value);
        await page.locator('#askIn').press('Enter');
        a = value;
      } else a = await clickChip(q.el, ['Saltar', 'Omitir', 'No', 'Más tarde']) ?? '(no answer, no chip)';
    }
    log.push({ q: t.replace(/\s+/g, ' ').slice(0, 300), a });
    if (a === '(no answer, no chip)') break;
    await expect.poll(async () => (await page.locator('#askOut .guide').last().locator('.anstext').innerText({ timeout: 500 }).catch(() => '')).trim(), { timeout: 20_000 }).not.toBe(t).catch(() => {});
  }
}

/* Where each value is, and what it covers: printed letters under its letters, another value, or the edge of the page. */
const measure = page => page.evaluate(() => {
  const sheets = [...document.querySelectorAll('#pages .sheet')];
  const rectOfText = el => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect();
  };
  const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const fills = [...document.querySelectorAll('#pages .fillspot')].map(s => {
    const sheet = s.closest('.sheet');
    const sr = sheet.getBoundingClientRect();
    const g = rectOfText(s);
    return { el: s, sheet, sr, g, page: sheets.indexOf(sheet) + 1, k: s.dataset.k, kind: s.dataset.kind, text: s.textContent.trim(), missing: s.classList.contains('missing'), cls: s.className };
  });
  const out = fills.map(f => ({ page: f.page, k: f.k, kind: f.kind, text: f.text, missing: f.missing, cls: f.cls,
    x: +((f.g.left - f.sr.left) / f.sr.width * 100).toFixed(1), y: +((f.g.top - f.sr.top) / f.sr.height * 100).toFixed(1),
    w: +(f.g.width / f.sr.width * 100).toFixed(1), h: +(f.g.height / f.sr.height * 100).toFixed(1), covers: '', overlaps: [], outside: false, blankDy: null }));
  fills.forEach((f, i) => {
    if (!f.text || !f.g.width) return;
    const o = out[i];
    o.outside = f.g.left < f.sr.left - 2 || f.g.right > f.sr.right + 2 || f.g.top < f.sr.top - 2 || f.g.bottom > f.sr.bottom + 2;
    let covered = '';
    let blank = null;
    for (const span of f.sheet.querySelectorAll('.pdftext span')) {
      const sb = span.getBoundingClientRect();
      const near = { left: f.g.left - 4, right: f.g.right + 4, top: f.g.top - f.g.height * 2, bottom: f.g.bottom + f.g.height * 2 };
      if (!area(sb, near)) continue;
      const node = [...span.childNodes].find(n => n.nodeType === 3);
      if (!node) continue;
      const text = node.textContent;
      for (let c = 0; c < text.length; c++) {
        const r = document.createRange();
        r.setStart(node, c); r.setEnd(node, c + 1);
        const cr = r.getBoundingClientRect();
        if (!cr.width || !cr.height) continue;
        const ch = text[c];
        if (/[_.…·\-–]/.test(ch)) {
          if (cr.left >= f.g.left - 2 && cr.right <= f.g.right + 40 && Math.abs(cr.bottom - f.g.bottom) < f.g.height * 2.5) {
            const dy = (f.g.bottom - cr.bottom) / f.g.height;
            if (blank === null || Math.abs(dy) < Math.abs(blank)) blank = dy;
          }
          continue;
        }
        if (/\s/.test(ch)) continue;
        if (area(cr, f.g) > 0.35 * cr.width * cr.height) covered += ch;
      }
    }
    o.covers = covered;
    o.blankDy = blank === null ? null : +blank.toFixed(2);
    fills.forEach((g, j) => {
      if (j <= i || g.page !== f.page || !g.text || !g.g.width) return;
      const shared = area(f.g, g.g);
      if (shared > 0.2 * Math.min(f.g.width * f.g.height, g.g.width * g.g.height)) o.overlaps.push(`${g.k}:${g.text}`);
    });
  });
  const sigs = [...document.querySelectorAll('#pages .pl-sig, #pages .pl-ini, #pages .pl-date, #pages .pl-text')].map(el => {
    const sheet = el.closest('.sheet');
    const sr = sheet.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return { cls: el.className.split(' ')[0], page: sheets.indexOf(sheet) + 1, x: +((r.left - sr.left) / sr.width * 100).toFixed(1), y: +((r.top - sr.top) / sr.height * 100).toFixed(1), w: +(r.width / sr.width * 100).toFixed(1), h: +(r.height / sr.height * 100).toFixed(1) };
  });
  const layout = sheets.map((s, i) => { const r = s.getBoundingClientRect(); return { page: i + 1, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; });
  const overlapPages = layout.slice(1).filter((s, i) => s.top < layout[i].bottom - 1).map(s => s.page);
  return { fills: out, sigs, overlapPages, sheetW: layout[0]?.w, sheetH: layout[0]?.h };
});

/* Each sheet alone: what floats over the pages (the box, the header, the + button) is hidden for the picture and shown again after. */
async function shoot(page, dir, label, pages) {
  const sheets = page.locator('#pages .sheet');
  await page.evaluate(() => {
    const pages = document.querySelector('#pages');
    window.__qaHidden = [...document.querySelectorAll('body *')].filter(el => !el.contains(pages) && !el.closest('#pages') && getComputedStyle(el).visibility !== 'hidden');
    window.__qaHidden.forEach(el => { el.dataset.qaVis = el.style.visibility; el.style.visibility = 'hidden'; });
  }).catch(() => {});
  for (const n of pages) {
    const sheet = sheets.nth(n - 1);
    if (!(await sheet.count())) continue;
    await sheet.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(250);
    await sheet.screenshot({ path: join(dir, `${label}-p${n}.png`) }).catch(() => {});
  }
  await page.evaluate(() => (window.__qaHidden || []).forEach(el => { el.style.visibility = el.dataset.qaVis || ''; delete el.dataset.qaVis; })).catch(() => {});
}

const waitQuiet = async (page, ms = 90_000) => {
  let prev = '';
  let stable = 0;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const now = await chatText(page);
    const busy = /Leyendo el documento|Pensando la respuesta|Paso \d+ de \d+|despertando|Escribiendo/.test(now) || await page.locator('#askOut .thinking, #askOut .loading').count().catch(() => 0);
    if (now === prev && !busy) { if (++stable >= 6) return now; } else stable = 0;
    prev = now;
    await page.waitForTimeout(500);
  }
  return prev;
};

/* A click on the last page where nothing is printed, as a person answers «Haz clic donde va tu firma»: the page scrolled to the
   middle of the screen, the click a little above its middle so the chat box never takes it. */
async function clickOnPage(page, across = 0.3) {
  const sheet = page.locator('#pages .sheet').last();
  await sheet.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  const box = await sheet.boundingBox();
  const view = page.viewportSize();
  const y = Math.min(box.y + box.height * 0.5, view.height * 0.45);
  await page.mouse.click(box.x + box.width * across, Math.max(box.y + 10, y));
}

/* «Elige dónde firmar»: the flag under the label of the side wanted (prefer), else the first one not taken. Returns the label chosen. */
async function pickFlag(page, prefer) {
  const flags = page.getByRole('button', { name: 'Firma aquí', exact: true });
  const n = await flags.count();
  if (!n) return null;
  const labels = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('#pages .pdftext span')].map(s => ({ t: s.textContent, r: s.getBoundingClientRect() }));
    return [...document.querySelectorAll('#pages button')].filter(b => b.textContent.trim() === 'Firma aquí').map(b => {
      const r = b.getBoundingClientRect();
      return spans.filter(s => s.r.bottom <= r.top + 4 && r.top - s.r.bottom < 90 && s.r.left < r.right + 60 && s.r.right > r.left - 60)
        .sort((a, b) => b.r.bottom - a.r.bottom).slice(0, 2).map(s => s.t).join(' / ');
    });
  });
  let i = prefer ? labels.findIndex(l => prefer.test(l)) : -1;
  if (i < 0) i = 0;
  await flags.nth(i).click();
  return `${labels[i] || '(no label)'} of ${JSON.stringify(labels)}`;
}

for (const doc of DOCS) {
  test(doc.name, async ({ page, browserName }, info) => {
    const dir = join(OUT, info.project.name, doc.name);
    mkdirSync(dir, { recursive: true });
    const report = { doc: doc.name, project: info.project.name, lang: doc.lang, kind: doc.kind, steps: {}, asked: [], notes: [] };
    const problems = watch(page);
    await keepAnswers(page);
    report.api = [];
    page.on('requestfinished', async req => {
      if (!/\/api\/(fields|ask)/.test(req.url())) return;
      const res = await req.response().catch(() => null);
      let body = null;
      try { body = req.postDataJSON(); } catch { body = (req.postData() || '').slice(0, 2000); }
      const text = res ? await res.text().catch(() => '') : '';
      let resp = text;
      try { resp = JSON.parse(text); } catch { resp = text.slice(0, 4000); }
      const { responseEnd } = req.timing();
      report.api.push({ url: new URL(req.url()).pathname, status: res?.status(), seconds: +(responseEnd / 1000).toFixed(1), body, resp });
    });
    const t0 = Date.now();
    const lap = name => { report.steps[name] = Date.now() - t0; };
    const save = () => writeFileSync(join(dir, 'report.json'), JSON.stringify({ ...report, problems }, null, 2));
    try {
      let pageCount = null;
      try { pageCount = (await PDFDocument.load(readFileSync(doc.file), { ignoreEncryption: true })).getPageCount(); } catch (e) { report.notes.push(`pdf-lib could not read it: ${e.message}`); }
      report.pageCount = pageCount;

      await page.goto('/app/');
      await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible({ timeout: 30_000 });
      await page.locator('#fileIn').setInputFiles(doc.file);
      if (pageCount) await expect(page.locator('#pages .sheet')).toHaveCount(pageCount, { timeout: 60_000 });
      else await expect(page.locator('#pages .sheet').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.locator('#pages .pdfpage canvas').first()).toBeAttached({ timeout: 30_000 });
      lap('open');
      report.failNotice = await page.locator('#pages .pdffail').count();
      await page.waitForTimeout(1500);
      report.afterOpen = (await chatText(page)).slice(-800);
      const n = Math.min(pageCount || 1, 3);
      await shoot(page, dir, '0-open', Array.from({ length: n }, (_, i) => i + 1));

      // Rellenar por mí
      const fillButton = page.getByRole('button', { name: 'Rellenar por mí', exact: true }).first();
      if (await fillButton.isVisible().catch(() => false)) {
        await fillButton.click();
        const pick = names => {
          const prefer = /arrendatari|inquilin|trabajador|comprador|cliente|clienta|tenant|employee|recipient|receiving|contractor|freelancer|autorizante|solicitante|interesad|deudor|padre|madre|tutor|representad|consultant|buyer|licensee/i;
          return names.find(n2 => prefer.test(n2)) ?? names[names.length - 1];
        };
        await answerAll(page, report.asked, pick);
        lap('fill');
      } else {
        report.notes.push(`no Rellenar por mí button; main buttons: ${JSON.stringify(await page.locator('button:visible').allInnerTexts())}`.slice(0, 400));
        // the guide may have started on its own: answer it as a person would
        if (await page.locator('#askOut .guide').last().isVisible().catch(() => false) || /Leyendo el documento/.test(await chatText(page))) {
          await answerAll(page, report.asked, names => names.find(n2 => /arrendatari|inquilin|trabajador|comprador|cliente|tenant|employee|recipient|deudor|padre|madre|tutor|buyer/i.test(n2)) ?? names[names.length - 1]);
          lap('fill');
        }
      }
      await waitQuiet(page, 20_000);
      report.afterFill = (await chatText(page)).slice(-1500);
      const filled = await measure(page);
      report.fill = filled;
      const fillPages = [...new Set(filled.fills.map(f => f.page))];
      await shoot(page, dir, '1-fill', fillPages.length ? fillPages.slice(0, 6) : [1]);
      save();

      // Firmar por mí
      const signButton = page.getByRole('button', { name: /^(Firmar por mí|Firmar)$/ }).first();
      if (await signButton.isVisible().catch(() => false)) {
        await signButton.click();
        const dialog = page.getByRole('dialog');
        const end = Date.now() + 30_000;
        let drew = false;
        while (Date.now() < end) {
          const side = page.locator('.convo-ask').filter({ hasText: /¿Firmas como/ }).last();
          if (await side.isVisible().catch(() => false) && await side.getByRole('button').count()) {
            const names = await side.getByRole('button').allInnerTexts();
            const pick = names.find(n2 => LUCIA_SIDE.test(n2)) ?? names[names.length - 1];
            report.asked.push({ q: (await side.innerText()).replace(/\s+/g, ' ').trim(), a: `[${pick}] of ${JSON.stringify(names)}` });
            await side.getByRole('button').nth(names.indexOf(pick)).click();
            await page.waitForTimeout(500);
            continue;
          }
          if (!drew && await dialog.getByRole('heading', { name: 'Tu firma' }).isVisible().catch(() => false)) {
            const canvas = dialog.locator('#mp canvas');
            const box = await canvas.boundingBox();
            if (info.project.use.hasTouch) {
              // a stroke with the mouse works in the pad on touch devices too (Playwright sends pointer events)
            }
            await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.6);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.3, { steps: 6 });
            await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.55, { steps: 6 });
            await page.mouse.up();
            await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
            drew = true;
            continue;
          }
          if (await page.locator('#pages .pl-sig').count()) break;
          if (await page.getByText('Elige dónde firmar').isVisible().catch(() => false)) {
            const chose = await pickFlag(page, /arrendatari|inquilin|trabajador|comprador|cliente|tenant|employee|recipient|receiving|contractor|autorizante|solicitante|interesad|deudor|padre|madre|tutor|buyer/i);
            report.asked.push({ q: 'Elige dónde firmar', a: chose });
            await page.waitForTimeout(800);
            continue;
          }
          if (drew && await page.getByText(/(Haz clic|Toca) donde va tu firma/).first().isVisible().catch(() => false)) {
            // no signature line found: click at the foot of the last page, as a person would
            report.notes.push('no signature line found: it asks to click where the signature goes');
            await clickOnPage(page);
            await page.waitForTimeout(800);
            continue;
          }
          await page.waitForTimeout(400);
        }
        report.signDrew = drew;
        await expect(page.locator('#pages .pl-sig').first()).toBeAttached({ timeout: 15_000 }).catch(() => report.notes.push('no signature on the page after Firmar'));
        lap('sign');
        await waitQuiet(page, 15_000);
        report.afterSign = (await chatText(page)).slice(-600);
        const signed = await measure(page);
        report.sigs = signed.sigs;
        const sigPages = [...new Set(signed.sigs.map(s => s.page))];
        if (sigPages.length) await shoot(page, dir, '2-sign', sigPages.slice(0, 3));
      } else report.notes.push('no Firmar button after filling');
      save();

      // A question in the box
      const question = doc.lang === 'en' ? 'What am I agreeing to? Answer in two sentences.' : '¿A qué me compromete este documento? Respóndeme en dos frases.';
      const before = await chatText(page);
      await page.getByRole('textbox', { name: 'Di lo que necesitas' }).fill(question);
      await page.getByRole('button', { name: 'Enviar petición' }).click();
      await expect.poll(() => chatText(page), { timeout: 20_000 }).not.toBe(before).catch(() => {});
      const answered = await waitQuiet(page, 90_000);
      const at = answered.lastIndexOf(question);
      report.answer = (at >= 0 ? answered.slice(at + question.length) : answered.slice(-1200)).trim().slice(0, 1200);
      lap('ask');
      await page.screenshot({ path: join(dir, '3-ask.png') }).catch(() => {});
      save();

      // Descargar
      const close = page.getByRole('button', { name: /Cerrar|Plegar/ }).first();
      await page.keyboard.press('Escape').catch(() => {});
      const dl = page.getByRole('button', { name: 'Descargar', exact: true }).first();
      if (await dl.isVisible().catch(() => false)) {
        await dl.click();
        const dialog = page.getByRole('dialog');
        const download = page.waitForEvent('download', { timeout: 30_000 });
        await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
        const file = await download;
        const path = join(dir, `download-${file.suggestedFilename()}`);
        await file.saveAs(path);
        const bytes = readFileSync(path);
        const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
        report.download = { name: file.suggestedFilename(), pages: pdf.getPageCount(), size: bytes.length };
        if (pageCount && pdf.getPageCount() !== pageCount) report.notes.push(`download has ${pdf.getPageCount()} pages, the original ${pageCount}`);
        lap('download');
      } else report.notes.push('no Descargar button');
      void close;
      save();

      // Enviar: Andrés Soto signs from the link in his own browser, and the copy comes back
      if (process.env.QA_SEND !== '0') {
        const dialog = page.getByRole('dialog');
        await page.keyboard.press('Escape').catch(() => {});
        await page.getByRole('button', { name: 'Enviar', exact: true }).first().click();
        await expect(dialog).toBeVisible({ timeout: 10_000 });
        report.sendDialog = (await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 500);
        await dialog.getByLabel('Quién firma').fill('Andrés Soto');
        const copy = dialog.getByRole('button', { name: 'Copiar enlace' });
        if (await copy.isEnabled().catch(() => false)) {
          await copy.click();
          const linkBox = dialog.getByLabel('Enlace para firmar');
          await expect(linkBox).toHaveValue(/\/firmar\/#\S+/, { timeout: 30_000 });
          const link = await linkBox.inputValue();
          await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
          lap('send');
          const use = info.project.use;
          const other = await page.context().browser().newContext({
            viewport: use.viewport, userAgent: use.userAgent, deviceScaleFactor: use.deviceScaleFactor, isMobile: use.isMobile, hasTouch: use.hasTouch, locale: 'es-ES', baseURL: use.baseURL,
          });
          const andres = await other.newPage();
          const andresProblems = watch(andres);
          await andres.goto(link);
          await expect(andres.locator('#doc.on, #sgPad').first()).toBeVisible({ timeout: 30_000 });
          report.signerUrl = new URL(andres.url()).pathname;
          await andres.screenshot({ path: join(dir, '4-signer-open.png') }).catch(() => {});
          if (report.signerUrl.startsWith('/app/')) {
            const d = andres.getByRole('dialog');
            report.signerSteps = [];
            await andres.getByRole('button', { name: 'Firmar y devolver', exact: true }).first().click();
            let drawn = false;
            const until = Date.now() + 45_000;
            while (Date.now() < until) {
              if (await andres.getByText('¡Firmado!').isVisible().catch(() => false)) break;
              // «¿Firmas como landlord o como tenant?»: Andrés is the party Lucía does not take (she takes the tenant, the buyer, the client…)
              const side = andres.locator('.convo-ask').filter({ hasText: SIDE }).last();
              if (await side.isVisible().catch(() => false) && await side.getByRole('button').count()) {
                const chips = side.getByRole('button');
                const names = (await chips.allInnerTexts()).map(t => t.trim());
                const pick = names.find(n => !LUCIA_SIDE.test(n)) ?? names[0];
                await chips.nth(names.indexOf(pick)).click(); // by place: the chip's text is capitalised by CSS
                report.signerSteps.push(`side: ${pick}`);
                await andres.waitForTimeout(800);
                continue;
              }
              if (await andres.getByText('Elige dónde firmar').isVisible().catch(() => false)) {
                report.signerSteps.push(`flag: ${await pickFlag(andres, null)}`);
                await andres.waitForTimeout(800);
                continue;
              }
              if (!drawn && await d.getByRole('heading', { name: 'Tu firma' }).isVisible().catch(() => false)) {
                const box = await d.locator('#mp canvas').boundingBox();
                await andres.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
                await andres.mouse.down();
                await andres.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.25, { steps: 6 });
                await andres.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.6, { steps: 6 });
                await andres.mouse.up();
                await d.getByRole('button', { name: 'Firmar y devolver', exact: true }).click();
                drawn = true;
                report.signerSteps.push('drew');
                await andres.waitForTimeout(500);
                continue;
              }
              if (await andres.getByText(/(Haz clic|Toca) donde va tu firma/).first().isVisible().catch(() => false)) {
                // no signature line found: click at the foot of the last page, as a person would
                await clickOnPage(andres, 0.6);
                report.signerSteps.push('clicked where to sign');
                await andres.waitForTimeout(800);
                // the signature is on the page: Firmar y devolver again sends it, as the app expects
                if (await andres.locator('#pages .pl-sig').count()) {
                  await andres.getByRole('button', { name: 'Firmar y devolver', exact: true }).first().click();
                  report.signerSteps.push('pressed Firmar y devolver again');
                  await andres.waitForTimeout(800);
                }
                continue;
              }
              const consent = d.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' });
              if (await consent.isVisible().catch(() => false)) {
                await consent.check();
                await d.getByRole('button', { name: 'Firmar y devolver', exact: true }).click();
                report.signerSteps.push('consent');
                await andres.waitForTimeout(800);
                continue;
              }
              await andres.waitForTimeout(400);
            }
          } else {
            const blanks = andres.locator('.sg-blank');
            report.signerBlanks = await blanks.count();
            const his = ['Andrés Soto Vidal', '11111111H', 'Calle Alcalá 20, 28014 Madrid', 'andres.soto@ejemplo.es', '600 111 222'];
            for (let i = 0; i < report.signerBlanks; i++) {
              await blanks.nth(i).click();
              await andres.locator('#sgEditIn').fill(his[i % his.length]);
              await andres.getByRole('button', { name: 'Listo', exact: true }).click();
            }
            const pad = await andres.locator('#sgPad canvas').boundingBox();
            await andres.mouse.move(pad.x + 20, pad.y + 20);
            await andres.mouse.down();
            await andres.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
            await andres.mouse.move(pad.x + 60, pad.y + 30, { steps: 6 });
            await andres.mouse.up();
            await andres.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }).check();
            await andres.getByRole('button', { name: 'Firmar', exact: true }).click();
          }
          try {
            await expect(andres.getByText('¡Firmado!')).toBeVisible({ timeout: 30_000 });
          } catch (e) {
            await andres.screenshot({ path: join(dir, '5-signer-failed.png') }).catch(() => {});
            report.signerState = (await andres.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 800);
            report.signerProblems = andresProblems;
            throw e;
          }
          await andres.screenshot({ path: join(dir, '5-signer-done.png') }).catch(() => {});
          report.signerProblems = andresProblems;
          await other.close();
          lap('signer');
          await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          await expect(page.getByText(/Andrés Soto (lo )?(ha firmado|has signed)/).first()).toBeVisible({ timeout: 40_000 })
            .catch(async () => {
              report.notes.push('the sender never saw «Andrés Soto lo ha firmado»');
              report.noReturn = await page.evaluate(() => ({
                modal: document.querySelector('#layer .modal')?.innerText?.slice(0, 300) ?? null,
                doc: document.querySelector('#doc')?.classList.contains('on') ?? null,
                status: document.querySelector('#docName, .docname, header')?.innerText?.slice(0, 200) ?? null,
              })).catch(e => String(e));
              await page.screenshot({ path: join(dir, '6-no-return.png') }).catch(() => {});
            });
          await waitQuiet(page, 10_000);
          report.afterReturn = (await chatText(page)).slice(-500);
          const back = await measure(page);
          report.returnedSigs = back.sigs;
          await shoot(page, dir, '6-returned', [...new Set(back.sigs.map(s => s.page))].slice(0, 3));
          lap('returned');
        } else report.notes.push(`Copiar enlace disabled: ${report.sendDialog}`);
      }
    } catch (error) {
      report.error = String(error.message || error).slice(0, 1500);
      await page.screenshot({ path: join(dir, 'error.png') }).catch(() => {});
    } finally {
      report.problems = problems;
      save();
    }
    expect(report.error ?? null).toBeNull();
    // a run that only looks fine is not one that passed: the model answered, the signature is on the page, the copy came back
    expect.soft(report.api.filter(a => a.status !== 200).map(a => `${a.url} ${a.status} ${a.resp?.error ?? ''}`), 'AI requests refused').toEqual([]);
    expect.soft(report.notes.filter(n => WRONG.test(n)), 'steps that did not work').toEqual([]);
    expect.soft([...report.problems, ...(report.signerProblems ?? [])], 'errors in the console').toEqual([]);
  });
}
