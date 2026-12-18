import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../fixtures/fake-api.js';
import { openApp, openPdf, thumbnails } from '../fixtures/app.js';

/* «Rellenar por mí» as a chat, on many kinds of document, with no saved details: the chat asks, we answer by typing as a person
   would, and it has to end on «Listo» with every value on its line.
   The three Ejemplos plus the six documents of e2e/fixtures/docs/ (node fixtures/docs/make.mjs makes them).

   Checks, per document:
   - the chat reaches a done message («Listo…»);
   - no question is asked twice;
   - no question asks for something the document has no blank for;
   - every filled value sits on its line: its box's bottom within 3 px of the bottom of the label beside it;
   - no value is written in two blanks (one person's details in the other party's lines too);
   - no labelled blank is left empty after «Listo» (the doc's `optional` ones aside): the chat should ask for whatever the document
     needs, whoever it belongs to (the other party, the car, the invoice lines), not only the person's six saved details.

   The chat UI is being rebuilt, so everything this file assumes about it is in SEL and the regexps below it.
   Adjust them there, not in the test.

   With CHAT_DOCS_LOG=1 each conversation is printed; with SHOTS=<folder>, a screenshot of each end.
   With CHAT_DOCS_ALL=1 the documents run one after another without skipping the rest when one fails (for a report of all). */

const SEL = {
  // the main button that starts the fill
  start: /^Rellenar por mí$/,
  // where the assistant's messages are: the text of each, in DOM order; the last visible one is «the latest message»
  messages: ['.convo-list .convo-ans', '#askOut .answer .anstext', '#nextStep:not([hidden]) .nsline', '[data-role="assistant"]'],
  // the card that holds a message and its answer chips
  card: '.answer, .convo-turn, .nextstep, [data-role="assistant"]',
  // buttons in a card that are not answers
  notChip: /^(Cerrar|Ampliar|Reducir|Close|Expand|Reduce|)$/,
  // the field where the person types
  input: ['#askIn', 'textarea[aria-label="Di lo que necesitas"]', 'input[aria-label="Di lo que necesitas"]'],
  // filled values on the pages and the text layer they sit on
  sheet: '#pages .sheet',
  value: '.fillspot',
  label: '.pdftext span',
};
const DONE = /^(¡?Listo|Hecho|Ya está|Rellenado|¿Lo firmas|¿Lo descargas)/i;
const STOPPED = /^(Vale, lo dejo aquí|Algo ha fallado)/i;
const USE_SAVED = /^Voy a usar/i;
const PASTE = /pega|pegar|todo junto|de una vez|tal cual|copia(lo)? aquí/i;
const ROLE = /como\b|qui[eé]n (eres|rellena|firma)|¿Es para|qu[eé] parte|eres (el|la)/i;
const YES = /^(Sí|Si|Vale|Guardar|Usar|Seguir|Continuar)$/i;
const SKIP = /^(Saltar|Omitir|No lo sé|Skip)$/i;

/* What a question asks for. Order matters: the specific ones first. */
const CONCEPTS = [
  ['dni', /^(No lo he entendido\. )?¿(El )?(DNI|NIE|NIF)\b/i], // «¿DNI del representante?» asks a DNI, not a name
  ['quien', /\(nombre y DNI\)/i], // «¿Quién es el cliente? (nombre y DNI)»: both, in one answer
  ['representante', /representante|representad[oa] por|en nombre de/i],
  ['iban', /IBAN|n[uú]mero de cuenta|cuenta bancaria/i],
  ['titular', /titular/i],
  ['afiliacion', /seguridad social|afiliaci/i],
  ['cif', /^(No lo he entendido\. )?¿CIF\?$/i], // a company's tax code, not the person's DNI
  ['dni', /DNI|NIE|NIF|CIF|documento de identidad/i],
  ['correo', /correo|e-?mail/i],
  ['telefono', /tel[eé]fono|m[oó]vil/i],
  ['cp', /c[oó]digo postal|municipio/i],
  ['domicilio', /domicilio|direcci[oó]n|d[oó]nde vives/i],
  ['nacimiento', /nacimiento|naciste/i],
  ['matricula', /matr[ií]cula/i],
  ['bastidor', /bastidor/i],
  ['marca', /marca|modelo/i],
  ['km', /kil[oó]metros/i],
  ['salario', /salario|sueldo/i],
  ['iva', /\bIVA\b/i],
  ['total', /\btotal\b/i],
  ['importe', /importe|precio|cu[aá]nto (cuesta|vale|pagas)/i],
  ['puesto', /puesto|cargo/i],
  ['numero', /n[uú]mero( de (la )?(factura|proforma))?\s*\??$/i],
  ['concepto', /concepto|qu[eé] servicio/i],
  ['relacion', /relaci[oó]n|parentesco/i],
  ['documentacion', /documentaci[oó]n|qu[eé] (va a )?recoger/i],
  ['expone', /expone|motivo|explica/i],
  ['solicita', /solicita|qu[eé] (pides|quieres pedir)/i],
  ['razon', /raz[oó]n social|empresa|sociedad/i],
  ['sino', /bolet[ií]n|imagen|lesi[oó]n|alergia/i],
  ['ciudad', /ciudad|localidad|d[oó]nde se firma|lugar/i],
  ['fecha', /fecha|cu[aá]ndo|qu[eé] d[ií]a/i],
  ['nombre', /nombre|c[oó]mo te llamas|apellidos|^¿Qui[eé]n es (el|la) /i],
];
const conceptOf = text => CONCEPTS.find(([, re]) => re.test(text))?.[0] ?? null;

/* The made-up person who answers, and the other party when a question names it. */
const PROFILE = {
  nombre: 'Lucía Ferrer Gómez', dni: '00000001R', domicilio: 'Calle Mayor 8, 2º B, 46001 Valencia', cp: '46001 Valencia', correo: 'lucia.ferrer@ejemplo.es',
  telefono: '611 222 333', iban: 'ES91 2100 0418 4502 0005 1332', titular: 'Lucía Ferrer Gómez', nacimiento: '12/03/1990', afiliacion: '28 12345678 40',
  representante: 'Pablo Ferrer Gómez', matricula: '1234 KLM', bastidor: 'VSSZZZ6JZ9R012345', marca: 'Seat Ibiza', km: '98.000',
  importe: '4.500 €', iva: '945 €', total: '5.445 €', salario: '24.000 €', puesto: 'Auxiliar administrativo', numero: 'P-2026-014',
  concepto: 'Diseño de cartelería', relacion: 'Hermano', documentacion: 'Informe médico', expone: 'Que soy vecina del municipio.',
  solicita: 'Un certificado de empadronamiento.', razon: 'Ferrer Diseño, S.L.', sino: 'Sí', ciudad: 'Valencia', fecha: '17/12/2026',
  quien: 'Lucía Ferrer Gómez, 00000001R', cif: 'B12345674',
};
const OTHER = {
  ...PROFILE, nombre: 'Andrés Soto Ruiz', dni: '00000002W', domicilio: 'Avenida del Puerto 3, 41001 Sevilla', correo: 'andres.soto@ejemplo.es',
  telefono: '622 333 444', razon: 'Soto Logística, S.L.', titular: 'Andrés Soto Ruiz', quien: 'Andrés Soto Ruiz, 00000002W',
};
/* The «paste it all» answer, messy as people paste it. */
const MESSY = 'lucia ferrer gomez , dni 00000001r // vivo en c/ mayor 8 2ºB valencia 46001 - tlf 611222333 '
  + 'mail: lucia.ferrer@ejemplo.es  iban ES9121000418450200051332';

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = name => join(HERE, '..', 'fixtures', 'docs', name);

/* Each document: how to open it, the parties named in it (a question that names the other one is answered with OTHER),
   the side to pick when the chat asks (default: the first chip), what it has blanks for, and blanks that may stay empty. */
const DOCS = [
  { name: 'Contrato del trastero', example: true, pages: 3, side: 'arrendatario', parties: ['arrendadora', 'arrendatario'],
    has: ['nombre', 'dni', 'domicilio', 'correo', 'telefono', 'iban', 'fecha', 'ciudad'] },
  { name: 'Excursión del jamón', example: true, pages: 1, parties: [],
    has: ['nombre', 'dni', 'domicilio', 'correo', 'telefono', 'fecha'] },
  { name: 'Web de la churrería', example: true, pages: 2, side: 'profesional', parties: ['cliente', 'profesional'],
    has: ['nombre', 'dni', 'domicilio', 'correo', 'telefono', 'iban', 'fecha', 'ciudad'] },
  { name: 'Solicitud al ayuntamiento', file: 'instancia-ayuntamiento.pdf', parties: ['solicitante', 'representante'], optional: [/representante/i],
    has: ['nombre', 'dni', 'domicilio', 'cp', 'telefono', 'correo', 'representante', 'quien', 'expone', 'solicita', 'fecha', 'ciudad'] },
  { name: 'Autorización para recoger', file: 'autorizacion-recoger.pdf', parties: ['autoriza', 'autorizada'],
    has: ['quien', 'nombre', 'dni', 'domicilio', 'telefono', 'relacion', 'documentacion', 'fecha', 'ciudad'] },
  { name: 'Compraventa de vehículo', file: 'compraventa-vehiculo.pdf', parties: ['vendedor', 'comprador'],
    has: ['nombre', 'dni', 'domicilio', 'marca', 'matricula', 'bastidor', 'km', 'importe', 'fecha', 'ciudad'] },
  { name: 'Hoja de inscripción', file: 'inscripcion-alta.pdf', parties: [],
    has: ['nombre', 'nacimiento', 'dni', 'domicilio', 'correo', 'telefono', 'titular', 'iban', 'sino', 'fecha'] },
  { name: 'Factura proforma', file: 'factura-proforma.pdf', parties: ['emisor', 'cliente'],
    has: ['numero', 'fecha', 'razon', 'nombre', 'dni', 'domicilio', 'concepto', 'importe', 'iva', 'total', 'iban'] },
  { name: 'Contrato de trabajo', file: 'contrato-trabajo.pdf', parties: ['empresa', 'trabajador'],
    has: ['razon', 'cif', 'dni', 'representante', 'nombre', 'afiliacion', 'domicilio', 'puesto', 'fecha', 'salario', 'ciudad'] },
];

test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'one browser is enough for the chat on many documents');
test.describe.configure({ mode: process.env.CHAT_DOCS_ALL ? 'default' : 'serial' });

/* The latest visible assistant message: its text and the labels of its chips. */
const latest = page => page.evaluate(({ messages, card, notChip }) => {
  const skip = new RegExp(notChip);
  const seen = [...document.querySelectorAll(messages.join(','))].filter(el => el.checkVisibility?.() ?? el.offsetParent);
  const last = seen.at(-1);
  if (!last) return { text: '', chips: [] };
  const box = last.closest(card) ?? last.parentElement;
  const chips = [...box.querySelectorAll('button')].filter(b => b.checkVisibility?.() ?? b.offsetParent)
    .map(b => (b.textContent ?? '').trim()).filter(t => !skip.test(t));
  return { text: (last.textContent ?? '').trim(), chips };
}, { messages: SEL.messages, card: SEL.card, notChip: SEL.notChip.source });

const keyOf = m => `${m.text}|${m.chips.join(',')}`;

async function type(page, text) {
  const field = page.locator(SEL.input.join(',')).filter({ visible: true }).first();
  await field.fill(text);
  await field.press('Enter');
}

async function clickChip(page, label) {
  const button = page.locator(SEL.card).filter({ visible: true }).getByRole('button', { name: label, exact: true }).last();
  await button.click();
}

/* Answers the chat until it is done, stops, or stops changing. Returns the transcript and what went wrong. */
async function talk(page, doc) {
  const log = [];
  const issues = [];
  const asked = new Set();
  let side = null;
  let last = '';
  for (let step = 0; step < 40; step++) {
    let now = null;
    try {
      // the question just answered stays in the thread as a line without chips (its first line): that is not a new message
      const echo = m => !m.chips.length && Boolean(log.at(-1)?.q?.startsWith(m.text));
      // and a message is read once it holds still (its chips can come a moment after its text)
      let seen = '';
      await expect.poll(async () => {
        now = await latest(page);
        const fresh = Boolean(now.text) && keyOf(now) !== last && !echo(now);
        const still = fresh && keyOf(now) === seen;
        seen = fresh ? keyOf(now) : '';
        return still;
      }, { timeout: 10_000, intervals: [250] }).toBe(true);
    } catch {
      issues.push(step === 0 ? 'no message after «Rellenar por mí»' : `stuck after answering «${log.at(-1)?.q}» (same message, or none, for 10 s)`);
      break;
    }
    last = keyOf(now);
    const q = now.text;
    if (DONE.test(q)) { log.push({ q, done: true }); return { log, issues, done: true }; }
    if (STOPPED.test(q)) { issues.push(`ended without finishing: «${q}»`); log.push({ q }); break; }
    const norm = q.replace(/\s+/g, ' ').toLowerCase();
    if (asked.has(norm)) issues.push(`asked twice: «${q}»`);
    asked.add(norm);

    let a;
    if (USE_SAVED.test(q) && now.chips.includes('Usar')) { a = '[Usar]'; await clickChip(page, 'Usar'); }
    else if (now.chips.length && ROLE.test(q) && now.chips.some(c => !SKIP.test(c) && !YES.test(c) && !/^(Parar|Cambiar|Uno a uno|Dejarlo así)$/i.test(c))) {
      const pick = (doc.side && now.chips.find(c => c.toLowerCase() === doc.side)) ?? now.chips.find(c => !SKIP.test(c) && !/^(Parar|Cambiar)$/i.test(c));
      side = pick?.toLowerCase() ?? null;
      a = `[${pick}]`;
      await clickChip(page, pick);
    } else if (now.chips.some(c => YES.test(c)) && !conceptOf(q)) {
      // a yes/no of the chat itself («¿Lo guardo para la próxima vez?»): yes
      a = `[${now.chips.find(c => YES.test(c))}]`;
      await clickChip(page, now.chips.find(c => YES.test(c)));
    } else if (PASTE.test(q)) { a = MESSY; await type(page, MESSY); }
    else {
      const concept = conceptOf(q); // «¿Quién es …? (nombre y DNI)» names a party of a two-party document: not a missing blank
      if (concept && !doc.has.includes(concept) && !(concept === 'quien' && doc.parties.length)) issues.push(`asked for «${concept}», which the document has no blank for: «${q}»`);
      const other = doc.parties.find(p => p !== side && new RegExp(`\\b${p}`, 'i').test(q));
      const value = concept ? (other ? OTHER : PROFILE)[concept] : null;
      if (value) { a = value; await type(page, value); }
      else {
        if (!concept) issues.push(`question not recognised by the test (answered with Saltar or the paste): «${q}»`);
        const skip = now.chips.find(c => SKIP.test(c));
        if (skip) { a = `[${skip}]`; await clickChip(page, skip); } else { a = MESSY; await type(page, MESSY); }
      }
    }
    log.push({ q, chips: now.chips, a });
  }
  return { log, issues, done: false };
}

/* Per page (scrolled into view first: a page draws its text layer when it shows), each filled value and the label on its line, and
   each labelled blank («Nombre: ____») with no value on it.
   The label of a value is the text-layer span on the same sheet, left of the value, whose vertical middle is closest.
   Lines of only underscores (signature lines, free-text lines) are not counted as blanks. */
async function measure(page) {
  const sheets = page.locator(SEL.sheet);
  const placed = [];
  const empty = [];
  for (let i = 0; i < await sheets.count(); i++) {
    const sheet = sheets.nth(i);
    await sheet.scrollIntoViewIfNeeded();
    await expect(sheet.locator(SEL.label).first()).toBeAttached({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(250);
    const found = await sheet.evaluate((root, { value, label }) => {
      const mid = r => r.top + r.height / 2;
      const spots = [...root.querySelectorAll(value)].filter(el => el.textContent.trim()).map(el => [el, el.getBoundingClientRect()]);
      const spans = [...root.querySelectorAll(label)].filter(s => s.textContent.trim()).map(s => [s, s.getBoundingClientRect()]);
      const placedHere = spots.map(([el, v]) => {
        const near = spans.filter(([, r]) => r.left < v.left + 2 && Math.abs(mid(r) - mid(v)) < Math.max(r.height, v.height))
          .sort((a, b) => Math.abs(mid(a[1]) - mid(v)) - Math.abs(mid(b[1]) - mid(v)))[0];
        return { value: el.textContent.trim(), label: near ? near[0].textContent.trim().slice(0, 40) : null, bottomGap: near ? Math.round((v.bottom - near[1].bottom) * 10) / 10 : null };
      });
      const emptyHere = spans.filter(([s]) => /_{4,}/.test(s.textContent) && s.textContent.split(/_{4,}/)[0].trim())
        .filter(([, r]) => !spots.some(([, v]) => Math.abs(mid(v) - mid(r)) < r.height && v.left >= r.left - 2 && v.left <= r.right))
        .map(([s]) => s.textContent.split(/_{4,}/)[0].trim());
      return { placed: placedHere, empty: emptyHere };
    }, { value: SEL.value, label: SEL.label });
    placed.push(...found.placed.map(p => ({ page: i + 1, ...p })));
    empty.push(...found.empty.map(label => ({ page: i + 1, label })));
  }
  return { placed, empty };
}

/* No saved details: each test has a new browser context, so storage starts empty; this makes sure of it before the app loads. */
async function freshApp(page) {
  await page.goto('/app/');
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    const dbs = (await indexedDB.databases?.()) ?? [];
    await Promise.all(dbs.filter(db => db.name).map(db => new Promise(done => {
      const req = indexedDB.deleteDatabase(db.name);
      req.onsuccess = req.onerror = req.onblocked = done;
    })));
  });
  await openApp(page);
}

async function open(page, doc) {
  if (doc.example) {
    await page.locator('.excard').filter({ hasText: doc.name }).click();
    await expect(thumbnails(page)).toHaveCount(doc.pages);
  } else await openPdf(page, fixture(doc.file));
}

for (const doc of DOCS) {
  test(`chat fill with no saved details: ${doc.name}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await freshApp(page);
    await open(page, doc);
    await page.getByRole('button', { name: SEL.start }).click();
    const { log, issues, done } = await talk(page, doc);
    const { placed, empty } = done ? await measure(page) : { placed: [], empty: [] };
    const offLine = placed.filter(p => p.bottomGap === null || Math.abs(p.bottomGap) > 3);
    // the same value on two different lines: one person's details written into the other party's blanks too (dates aside)
    const twice = placed.filter((p, i) => !/^\d{1,2}$|^[a-z]+$|\d{2}\/\d{2}\/\d{4}/.test(p.value)
      && placed.findIndex(q => q.value === p.value) < i);
    const unfilled = empty.filter(e => !(doc.optional ?? []).some(re => re.test(e.label)));
    await info.attach('chat', { body: JSON.stringify({ log, issues, placed, empty }, null, 2), contentType: 'application/json' });
    if (process.env.CHAT_DOCS_LOG) console.log(`\n### ${doc.name}\n${JSON.stringify({ log, issues, placed, empty }, null, 1)}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${doc.name.replace(/\W+/g, '-')}.png`, fullPage: false });

    expect.soft(issues, `${doc.name}: the conversation`).toEqual([]);
    expect.soft(done, `${doc.name}: reaches «Listo»`).toBe(true);
    if (done) {
      expect.soft(placed.length, `${doc.name}: something was filled`).toBeGreaterThan(0);
      expect.soft(offLine, `${doc.name}: values off their line (bottom more than 3 px from the label's)`).toEqual([]);
      expect.soft(twice, `${doc.name}: the same value written in two blanks`).toEqual([]);
      expect.soft(unfilled, `${doc.name}: blanks still empty after «Listo»`).toEqual([]);
    }
  });
}
