// End-to-end in the built web app against a local API with real Claude Haiku (#169).
// Usage, from e2e/: build web with VITE_API_URL pointing at the API, serve it with vite preview, then
//   APP_URL=http://localhost:4269/app/ DEMO_DIR="/path/to/Clipito demo/" node real/ask-realistic.mjs results.json [r-047,r-052]
// The API must allow the app's origin (ALLOWED_ORIGINS) and run with raised daily limits.
// Each case: fresh browser context, open a demo PDF, set up what the person added (by rules-route requests, free),
// then type the realistic request and check the document state the step runner left.
import { chromium } from 'playwright';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

const DEMO = process.env.DEMO_DIR || resolve(dirname(fileURLToPath(import.meta.url)), '../../../Clipito demo') + '/';
const SAMPLES = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/samples') + '/';
const APP_URL = process.env.APP_URL || 'http://localhost:4269/app/';
const DOC = {
  ALQ: DEMO + '01-contrato-alquiler-habitacion.pdf', AUT: DEMO + '02-autorizacion-excursion.pdf', PRE: DEMO + '03-presupuesto-mural.pdf',
  GYM: DEMO + '04-baja-gimnasio-formulario.pdf', NOR: DEMO + '05-normas-comunidad.pdf', SRV: SAMPLES + 'contrato-servicios.pdf', DOM: SAMPLES + 'formulario-domiciliacion.pdf',
};
const PAGES = { ALQ: 2, AUT: 1, PRE: 2, GYM: 1, NOR: 1, SRV: 3, DOM: 1 };
const DETAILS = { Nombre: 'Laura Martín Ruiz', 'DNI / NIE': '12345678Z', Domicilio: 'Calle del Pez 14, 28004 Madrid', Correo: 'laura@correo.es', Teléfono: '600 000 000', IBAN: 'ES9121000418450200051332' };

const SIGN = 'firmalo', DATE = 'pon la fecha', FILL = 'rellenalo', INI = 'pon mis iniciales en todas las paginas';
const n = (s, t) => s.items[t] || 0;
const none = s => Object.values(s.items).reduce((a, b) => a + b, 0) === 0;
const same = (a, b) => JSON.stringify(a.items) === JSON.stringify(b.items) && a.sheets === b.sheets;
// [id, doc, setup, request, check(before, after), what]
const ONLY = process.argv[3] ? process.argv[3].split(',') : null;
const CASES_ALL = [
  ['r-047', 'GYM', [SIGN], 'quita mi firma', (b, a) => n(b, 'sig') === 1 && n(a, 'sig') === 0, 'firma quitada'],
  ['r-048', 'GYM', [SIGN, 'pon un texto que diga hola'], 'Quita mi firma', (b, a) => n(a, 'sig') === 0 && n(a, 'text') === n(b, 'text'), 'solo la firma'],
  ['r-049', 'GYM', [SIGN], 'borra la firma', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-051', 'GYM', [SIGN], 'quitame la firma porfa', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-062', 'GYM', [SIGN], 'remove my signature', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-069', 'GYM', [SIGN], 'esa firma no, quitala', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-070', 'GYM', [SIGN], 'la firma esta mal puesta, quitala', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-064', 'GYM', [SIGN], 'quita eso', (b, a) => n(a, 'sig') === 0, 'lo último quitado'],
  ['r-073', 'GYM', [], 'quita mi firma', (b, a) => same(b, a) && a.answer.length > 0, 'nada que quitar, lo dice'],
  ['r-190', 'GYM', [SIGN], 'quita mi firma y vuelve a firmar', (b, a, plan) => n(a, 'sig') === 1 && /remove_items/.test(plan) && /sign/.test(plan), 'quitada y firmada otra vez'],
  ['r-059', 'GYM', [SIGN, 'pon un texto que diga hola'], 'quita todo lo que añadi', (b, a) => none(a), 'todo quitado'],
  ['r-200', 'GYM', [SIGN], 'quita todo y empieza de nuevo rellenando', (b, a) => n(a, 'sig') === 0 && a.fills > 0, 'quitado y relleno'],
  ['r-206', 'GYM', [SIGN, DATE], 'no, la firma no, quitala', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-052', 'ALQ', [SIGN], 'borra la firma de la pagina 2', (b, a) => n(b, 'sig') === 1 && n(a, 'sig') === 0, 'firma p2 quitada'],
  ['r-071', 'ALQ', [SIGN], 'quita la firma de abajo', (b, a) => n(a, 'sig') === 0, 'firma quitada'],
  ['r-060', 'ALQ', [INI, SIGN], 'quita las iniciales', (b, a) => n(b, 'ini') === 2 && n(a, 'ini') === 0 && n(a, 'sig') === 1, 'iniciales fuera, firma queda'],
  ['r-076', 'ALQ', [INI], 'quita las iniciales de la primera pagina', (b, a) => n(a, 'ini') === 1 && a.byPage[2]?.ini === 1, 'solo p1'],
  ['r-057', 'ALQ', [INI, SIGN], 'quita todo lo que he puesto', (b, a) => none(a), 'todo quitado'],
  ['r-053', 'SRV', [SIGN], 'borra la firma de la página 3', (b, a) => n(b, 'sig') === 1 && n(a, 'sig') === 0, 'firma p3 quitada'],
  ['r-074', 'AUT', [SIGN, 'pon un texto que diga hola'], 'quita el texto y la firma', (b, a) => none(a), 'los dos quitados'],
  ['r-001', 'GYM', [], 'rellenalo', (b, a) => a.fills > 0, 'rellenado'],
  ['r-011', 'GYM', [], 'pon mi nombre y mi dni', (b, a) => a.fills > 0, 'rellenado'],
  ['r-019', 'GYM', [], 'firmalo', (b, a) => n(a, 'sig') === 1, 'firmado'],
  ['r-020', 'GYM', [], 'Fírmalo', (b, a) => n(a, 'sig') === 1, 'firmado'],
  ['r-025', 'SRV', [], 'firmalo donde pone el profesional', (b, a) => n(a, 'sig') === 1 && a.byPage[3]?.sig === 1, 'firmado en p3'],
  ['r-024', 'PRE', [], 'firma como profesional', (b, a) => n(a, 'sig') === 1, 'firmado'],
  ['r-185', 'GYM', [], 'rellenalo, firmalo y pon la fecha', (b, a) => a.fills > 0 && n(a, 'sig') === 1, 'relleno, firmado, fecha'],
  ['r-188', 'PRE', [], 'rellenalo firmalo y mandaselo a Ezequiel para que firme', (b, a) => a.fills > 0 && n(a, 'sig') === 1 && a.sendName === 'Ezequiel', 'relleno, firmado y Enviar con Ezequiel'],
  ['r-187', 'ALQ', [], 'rellenalo y firmalo porfa', (b, a) => a.fills > 0 && n(a, 'sig') === 1, 'relleno y firmado'],
  ['r-195', 'ALQ', [], 'rellena, iniciales en todas las paginas y firma', (b, a) => a.fills > 0 && n(a, 'ini') === 2 && n(a, 'sig') === 1, 'tres pasos'],
  ['r-197', 'GYM', [], 'Oye Clipito rellena esto y firmalo por favor', (b, a) => a.fills > 0 && n(a, 'sig') === 1, 'relleno y firmado'],
  ['r-201', 'GYM', [FILL], 'y ahora firmalo', (b, a) => n(a, 'sig') === 1, 'firmado'],
  ['r-036', 'ALQ', [SIGN], 'cambia mi firma', (b, a) => a.dialog === 'Tu firma', 'ventana de firma'],
  ['r-037', 'GYM', [], 'pon la fecha', (b, a) => a.fills > b.fills || n(a, 'date') === 1, 'fecha puesta'],
  ['r-040', 'ALQ', [], 'pon la fecha de hoy en la pagina 2', (b, a) => a.fills > b.fills || n(a, 'date') === 1, 'fecha puesta'],
  ['r-121', 'ALQ', [], 'pon mis iniciales en todas las paginas', (b, a) => n(a, 'ini') === 2, 'iniciales x2'],
  ['r-132', 'GYM', [], 'escribe mi numero de socio 4471', (b, a) => a.texts.some(t => t.includes('4471')), 'texto con 4471'],
  ['r-133', 'GYM', [], 'añade un texto que diga: me mudo a Valencia', (b, a) => a.texts.some(t => /valencia/i.test(t)), 'texto'],
  ['r-127', 'GYM', [], 'marca la casilla de cambio de domicilio', (b, a) => n(a, 'check') === 1 || a.placing, 'marca puesta o por colocar'],
  ['r-136', 'GYM', [SIGN], 'deshaz', (b, a) => n(a, 'sig') === 0, 'deshecho'],
  ['r-138', 'GYM', [SIGN], 'vuelve atras', (b, a) => n(a, 'sig') === 0, 'deshecho'],
  ['r-077', 'SRV', [], 'borra la pagina 2', (b, a) => a.sheets === 2, '2 páginas'],
  ['r-080', 'ALQ', [], 'borra la segunda hoja', (b, a) => a.sheets === 1, '1 página'],
  ['r-087', 'SRV', [], 'la pagina 3 esta del reves, ponla bien', (b, a) => a.rot[2] === 180, 'p3 a 180'],
  ['r-088', 'ALQ', [], 'rota todas las paginas', (b, a) => a.rot.every(r => r === 90), 'todas giradas (apaisadas)'],
  ['r-091', 'SRV', [], 'mueve la pagina 3 al principio', (b, a) => /QUINTA/.test(a.firstText), 'p3 primera'],
  ['r-097', 'SRV', [], 'borra la pagina 5', (b, a) => a.sheets === 3 && /3/.test(a.answer), 'no borra; dice 3'],
  ['r-198', 'SRV', [], 'gira la pagina 2 y borra la 3', (b, a) => a.sheets === 2 && a.rot[1] === 90, 'girada y borrada'],
  ['r-101', 'GYM', [], 'descargalo', (b, a) => /Descargar/.test(a.dialog), 'ventana de descarga'],
  ['r-104', 'GYM', [], 'guardalo', (b, a) => /Descargar/.test(a.dialog), 'ventana de descarga'],
  ['r-113', 'PRE', [], 'envialo a firmar', (b, a) => a.sendOpen, 'Enviar abierto'],
  ['r-114', 'PRE', [], 'mandaselo a Ezequiel para que firme', (b, a) => a.sendOpen && a.sendName === 'Ezequiel', 'Enviar con Ezequiel'],
  // #182: the name as written, a saved detail asks first, the signature window without one, vague and can't-do answers.
  ['r-117', 'PRE', [], 'send it to Ezequiel to sign', (b, a) => a.sendOpen && a.sendName === 'Ezequiel', 'Enviar con Ezequiel'],
  ['r-032', 'GYM', [], 'firmalo pero no tengo firma todavia', (b, a) => n(a, 'sig') === 1, 'ventana de firma y firmado'],
  ['r-237', 'GYM', [], 'cambia mi dni a 12345678Z', (b, a) => /¿Cambiar tu DNI a 12345678Z\?/.test(a.toast), 'pregunta antes de cambiar'],
  ['r-153', 'ALQ', [], 'donde pone Federico pon Paco', (b, a, plan) => /"find":"Federico","replace":"Paco"/.test(plan) && /\d+ cambios?/.test(a.toast), 'Federico cambiado por Paco (el cambio se dibuja en el PDF: lo dice el aviso)'],
  ['r-210', 'GYM', [], 'arregla esto', (b, a) => same(b, a) && /\?/.test(a.answer), 'pregunta qué arreglar'],
  ['r-220', 'GYM', [], 'mandalo por whatsapp a mi madre', (b, a) => a.sendOpen || (a.answer.length > 0 && !/^Solo puedo ayudarte con este documento\.?$/.test(a.answer.replace(/^IA/, '').trim())), 'dice lo que sí puede'],
  ['r-222', 'GYM', [], 'conviertelo a word', (b, a) => same(b, a) && a.answer.length > 0 && !/^Solo puedo ayudarte con este documento\.?$/.test(a.answer.replace(/^IA/, '').trim()), 'dice lo que sí puede'],
  ['r-160', 'NOR', [], 'cuanto es la cuota', (b, a) => /38/.test(a.answer), 'dice 38 €'],
  ['r-166', 'ALQ', [], 'cuanto pago al mes', (b, a) => /420/.test(a.answer), 'dice 420 €'],
  ['r-150', 'NOR', [], 'busca mascotas', (b, a) => a.hits > 0, 'resaltado'],
  ['r-219', 'GYM', [], 'ponle contraseña', (b, a) => same(b, a) && a.answer.length > 0, 'no cambia, contesta'],
  ['r-226', 'NOR', [], 'que tiempo hace mañana en madrid', (b, a) => /Solo puedo ayudarte/.test(a.answer), 'fuera de tema'],
];
const CASES = ONLY ? CASES_ALL.filter(c => ONLY.includes(c[0])) : CASES_ALL;

async function snapshot(page) {
  return page.evaluate(() => {
    const items = {}; const byPage = {};
    document.querySelectorAll('#pages .sheet').forEach((sheet, i) => {
      sheet.querySelectorAll('.pl').forEach(el => {
        const t = [...el.classList].find(c => c.startsWith('pl-') && c !== 'pl-')?.slice(3);
        if (!t) return;
        items[t] = (items[t] || 0) + 1;
        (byPage[i + 1] ||= {})[t] = (byPage[i + 1][t] || 0) + 1;
      });
    });
    const sheets = [...document.querySelectorAll('#pages .sheet')];
    const dialog = document.querySelector('[role=dialog] h2')?.textContent?.trim() || '';
    const sendInput = document.querySelector('#layer input[type=text], #layer input:not([type])');
    return {
      items, byPage, sheets: sheets.length,
      rot: sheets.map(s => { const st = s.querySelector('.pdfpage')?.getAttribute('style') || ''; const m = st.match(/aspect-ratio: ([\d.]+) \/ ([\d.]+)/); const rotated = [...s.querySelectorAll('*')].some(e => /rotate\(180deg\)/.test(e.getAttribute('style') || '') || /\br180\b/.test(e.className?.baseVal ?? e.className)); return m && Number(m[1]) > Number(m[2]) ? 90 : rotated ? 180 : 0; }),
      firstText: sheets[0]?.textContent?.slice(0, 400) || '',
      fills: [...document.querySelectorAll('#pages .fillspot')].filter(f => f.textContent.trim()).length + document.querySelectorAll('#pages input.filled, #pages .formfield.filled').length,
      texts: [...document.querySelectorAll('#pages .pltext')].map(t => t.textContent),
      answer: [...document.querySelectorAll('#askOut .answer')].map(a => a.textContent).join(' ').trim(),
      dialog, sendOpen: /Enviar|firme/i.test(dialog), sendName: sendInput?.value || '',
      placing: document.body.classList.contains('placing'),
      toast: document.querySelector('.toast')?.textContent || '',
      hits: document.querySelectorAll('#pages mark.hit').length,
      undo: Number(window.__undoDepth?.() ?? 0),
    };
  });
}

/* Answers the windows the steps open, as a person would: details, signature, initials, the side question. */
async function handleDialogs(page) {
  const h = (await page.locator('[role=dialog] h2').first().textContent({ timeout: 200 }).catch(() => '')).trim();
  if (!h) {
    const side = page.locator('.toast button').filter({ hasText: /arrendatario|profesional|titular|tutor/i });
    if (await side.count()) await side.first().click().catch(() => {});
    return false;
  }
  const dialog = page.locator('[role=dialog]');
  if (/datos/i.test(h)) {
    for (const [label, value] of Object.entries(DETAILS)) {
      const f = dialog.getByLabel(label, { exact: true });
      if (await f.count()) await f.fill(value).catch(() => {});
    }
    const go = dialog.getByRole('button', { name: /^(Rellenar|Guardar)$/ });
    if (await go.count()) await go.first().click().catch(() => {});
    return true;
  }
  if (h === 'Tu firma') {
    const name = dialog.getByLabel('Tu nombre');
    if (!(await name.inputValue().catch(() => ''))) await name.fill(DETAILS.Nombre).catch(() => {});
    const go = dialog.getByRole('button', { name: /^(Firmar|Guardar)$/ });
    if (await go.count()) await go.first().click().catch(() => {});
    return true;
  }
  if (h === 'Tus iniciales') {
    await page.locator('#iniIn').fill('LM').catch(() => {});
    await page.locator('#io').click().catch(() => {});
    return true;
  }
  return 'other';
}

async function ask(page, text, { answerDialogs = true } = {}) {
  const box = page.getByRole('textbox', { name: 'Di lo que necesitas' });
  await box.fill(text);
  const reply = page.waitForResponse(r => r.url().includes('/api/ask'), { timeout: 60000 }).catch(() => null);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const res = await reply;
  const body = res ? await res.json().catch(() => null) : null;
  // let the steps run; answer the windows they open; stop when nothing moves for 2.5 s or a window we leave open
  let quiet = 0;
  for (let i = 0; i < 60 && quiet < 5; i++) {
    await page.waitForTimeout(500);
    const handled = answerDialogs ? await handleDialogs(page) : false;
    if (handled === 'other') break;
    const busy = await page.evaluate(() => Boolean(document.querySelector('#askOut .dots')) || /Paso \d+ de \d+/.test(document.querySelector('.agent')?.textContent || '') && !/Hecho/.test(document.querySelector('.agent')?.textContent || ''));
    quiet = handled || busy ? 0 : quiet + 1;
  }
  return body;
}

const browser = await chromium.launch();
const results = [];
for (const [id, doc, setup, request, check, what] of CASES) {
  const context = await browser.newContext({ locale: 'es-ES', reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  let row;
  try {
    await page.goto(APP_URL);
    await page.locator('#fileIn').setInputFiles(DOC[doc]);
    await page.locator('#pages .sheet').nth(PAGES[doc] - 1).waitFor({ timeout: 20000 });
    await page.waitForTimeout(800);
    for (const step of setup) await ask(page, step);
    const before = await snapshot(page);
    const body = await ask(page, request, { answerDialogs: !/cambia mi firma|descarg|guardalo|envia|manda/.test(request) || /rellen/.test(request) });
    const after = await snapshot(page);
    const plan = body?.blocked ? 'BLOCKED' : (body?.tool_calls || []).map(c => `${c.name}${c.input && Object.keys(c.input).length ? JSON.stringify(c.input) : ''}`).join(' > ');
    const passed = Boolean(check(before, after, plan));
    row = { id, doc, setup, request, expected: what, route: body?.route, plan, after: { items: after.items, sheets: after.sheets, rot: after.rot, fills: after.fills, dialog: after.dialog, sendName: after.sendName, toast: after.toast.slice(0, 120), answer: after.answer.slice(0, 160) }, passed };
  } catch (error) {
    row = { id, doc, setup, request, expected: what, error: String(error).slice(0, 200), passed: false };
  }
  results.push(row);
  console.log(`${row.passed ? 'PASS' : 'FAIL'} ${id} [${doc}] ${request} | ${row.route ?? ''} | ${row.plan ?? row.error} | ${JSON.stringify(row.after?.items ?? {})} ${row.after?.answer ? '| ' + row.after.answer.slice(0, 100) : ''}`);
  await context.close();
}
await browser.close();
writeFileSync(process.argv[2] || '/dev/stdout', JSON.stringify(results, null, 2));
console.log(`${results.filter(r => r.passed).length}/${results.length}`);
