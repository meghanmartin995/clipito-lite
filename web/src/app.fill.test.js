import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile, readFields } from './test-support/fixtures.js';
import { drawSignature, stubCanvas } from './test-support/signature.js';
import { savedDetails } from './test-support/saved-details.js';
import { answerDetails, detailChip, detailQuestion, pressUseWhile, typeInBox } from './test-support/details-chat.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view only marks what it would draw
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const ANA = { d_name: 'Ana Pérez Ruiz', d_dni: '00000000T', d_address: 'Calle Mayor 1, Madrid', d_email: 'ana@example.com', d_phone: '600123123', d_iban: 'ES9121000418450200051332' };
let actions;
let downloads;
let docSeq = 0;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const label = () => $('#main').textContent.trim();
const spots = () => $$('#pages .fillspot').map(b => [b.dataset.k, b.textContent]);
const toast = () => $('.toast')?.textContent ?? '';

beforeAll(async () => {
  stubCanvas();
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  URL.createObjectURL = blob => { if (!downloads.some(d => d.blob === blob)) downloads.push({ blob }); return 'blob:x'; }; // the download module makes a second address of the same file for Abrir
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads[downloads.length - 1].name = this.download; });
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
  pressUseWhile(() => autoUse);
});

beforeEach(async () => {
  downloads = [];
  localStorage.removeItem('clipito.details');
  localStorage.removeItem('clipito.forget-pending');
  $('#layer').innerHTML = '';
  $$('.toast').forEach(e => e.remove());
  await new Promise(r => setTimeout(r, 450));
  localStorage.removeItem('clipito.details'); // a sealed save of the test before lands a moment after it ends
});

const open = async (bytes, pages = 1) => {
  const name = `doc${++docSeq}.pdf`;
  const input = $('#fileIn');
  Object.defineProperty(input, 'files', { value: [asFile(bytes, name)], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => {
    expect($('#fname').textContent).toBe(name.replace(/\.pdf$/, ''));
    expect($$('#rail .thumb')).toHaveLength(pages);
  }, { timeout: 4000 });
};
const formPdf = () => makePdf({ pages: 1, fields: ['nombre', 'dni', 'domicilio', 'correo', 'alumno'].map(name => ({ name })) });
const flatPdf = () => makePdf({
  pages: 1,
  lines: [['Nombre:', 330], ['DNI/NIE:', 310], ['Teléfono:', 290], ['IBAN:', 270], ['Nombre del alumno:', 250], ['Nombre del solicitante:', 230]]
    .map(([text, y]) => ({ text, x: 20, y, size: 10 })),
});
const fillWindow = async values => {
  await vi.waitFor(() => expect($('#d_name') ?? $('#d_phone')).not.toBeNull());
  $$('#layer .field input').forEach(input => { input.value = values[input.id]; input.dispatchEvent(new Event('input')); });
  $('#ds').click();
};
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
// Saved details are shown in the box before they go in («Voy a usar»); the tests about other things press Usar at once.
let autoUse = true;
const press = async () => {
  await new Promise(r => setTimeout(r, 500)); // the button ignores clicks closer than 450 ms
  $('#main').click();
};
/* Answers the side question of a two-party document with the party named. */
const chooseSide = async name => {
  await vi.waitFor(() => expect($$('.convo-chips button').map(b => b.textContent)).toContain(name));
  $$('.convo-chips button').find(b => b.textContent === name).click();
};

describe('the sample document keeps working', () => {
  test('fill asks for the details the contract needs, fills the blanks and Tus datos updates them', async () => {
    expect(label()).toBe('Rellenar por mí');
    const filling = actions.run('fill', {}); // fill waits for the details, asked in the box
    expect(await answerDetails(ANA)).toEqual(['name', 'dni', 'address', 'email']);
    expect($('#layer .modal')).toBeNull();
    await expect(filling).resolves.toEqual({ ok: true });
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    expect($('#pages').textContent).toContain(ANA.d_name);
    expect((await savedDetails(d => d?.name === ANA.d_name)).name).toBe(ANA.d_name);
    $('#myData').click();
    await vi.waitFor(() => expect($('#d_name').value).toBe(ANA.d_name));
    await fillWindow({ ...ANA, d_name: 'Ana Pérez' });
    await vi.waitFor(() => expect($('#pages').textContent).toContain('Ana Pérez'));
    expect(toast()).toContain('Datos cambiados también en este documento');
    await actions.run('undo', {});
    await actions.run('undo', {});
    expect(label()).toBe('Rellenar por mí');
  });
});

describe('Rellenar por mí on real PDFs', () => {
  test('first time asks for the four details of the form, fills them and saves them in this browser', async () => {
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    expect(await answerDetails(ANA)).toEqual(['name', 'dni', 'address', 'email']);
    expect($('#layer .modal')).toBeNull();
    await vi.waitFor(() => expect(spots()).toEqual([['name', ANA.d_name], ['dni', ANA.d_dni], ['address', ANA.d_address], ['email', ANA.d_email]]));
    expect(await savedDetails(d => d?.dni === ANA.d_dni)).toMatchObject({ name: ANA.d_name, dni: ANA.d_dni, phone: '' });
    expect(label()).toBe('Firmar por mí');
  });

  test('stopping the questions without an answer changes nothing', async () => {
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(detailQuestion()).toBe('Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto, como lo tengas.'));
    expect($('#askIn').placeholder).toBe('Pega o escribe tus datos');
    escape();
    expect(spots()).toEqual([]);
    expect(localStorage.getItem('clipito.details')).toBeNull();
    expect(label()).toBe('Rellenar por mí');
  });

  test('the fill action waits for the details and answers cancelled when the person stops', async () => {
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    const byWord = actions.run('fill', {});
    await vi.waitFor(() => expect(detailQuestion()).toBe('Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto, como lo tengas.'));
    typeInBox('para');
    await expect(byWord).resolves.toEqual({ ok: false, reason: 'cancelled' });
    const byEscape = actions.run('fill', {});
    await vi.waitFor(() => expect(detailQuestion()).toBe('Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto, como lo tengas.'));
    escape();
    await expect(byEscape).resolves.toEqual({ ok: false, reason: 'cancelled' });
    const filled = actions.run('fill', {});
    await answerDetails(ANA);
    await expect(filled).resolves.toEqual({ ok: true });
    await actions.run('undo', {});
  });

  test('a contract that prints her name and DNI already: the blanks of whoever signs for the studio stay empty, never filled with hers', async () => {
    const rows = [
      ['De una parte, EL ESTUDIO: ESTUDIO NORTE, con CIF B12345674.', 700],
      ['Actúa en su nombre:', 680], ['Nombre: ______________________', 666], ['DNI: ______________', 652],
      ['De otra parte, LA CLIENTA: Dña. ANA PÉREZ RUIZ, con DNI 00000000T.', 630],
    ];
    const pdf = await makePdf({ pages: 1, size: [595, 842], lines: rows.map(([text, y]) => ({ text, x: 60, y, size: 10 })) });
    localStorage.setItem('clipito.details', JSON.stringify({ name: ANA.d_name, dni: ANA.d_dni, address: ANA.d_address, email: ANA.d_email, phone: '', iban: '' }));
    await open(pdf);
    // her details are all printed: nothing may be left of hers to fill (Firmar por mí at once), and a fill puts none of them in the studio's blanks
    await vi.waitFor(() => expect(['Rellenar por mí', 'Firmar por mí']).toContain(label()));
    await actions.run('fill', {});
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await new Promise(r => setTimeout(r, 200));
    const filled = [...document.querySelectorAll('#pages .fillspot')].map(el => el.textContent.trim()).filter(Boolean);
    expect(filled).not.toContain(ANA.d_dni);
    expect(filled).not.toContain(ANA.d_name);
  });

  test('a value too long for its blank even at 5 pt is cut, marked and named in the notice, whose Editar goes to it; one that fits is not', async () => {
    const rows = [['DNI/NIE: ____________________', 330], ['Domicilio: ________', 316], ['Correo: ____________________', 302]];
    const pdf = await makePdf({ pages: 1, lines: rows.map(([text, y]) => ({ text, x: 20, y, size: 10 })) });
    const long = 'Calle de la Reina Mercedes de las Nieves y del Valle de los Gnomos Encantados número 123, bloque 4, escalera B, piso 5º puerta C, 47008 Valladolid';
    localStorage.setItem('clipito.details', JSON.stringify({ name: '', dni: ANA.d_dni, address: long, email: ANA.d_email, phone: '', iban: '' }));
    await open(pdf);
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(toast()).toContain('Rellenado. La dirección no cabe entera.'));
    const address = $('#pages .fillspot[data-k="address"]');
    expect(address.classList.contains('cut')).toBe(true);
    expect(address.title).toBe('No cabe entero');
    expect(address.textContent).toBe(long); // the value stays whole in the spot; only what is shown is cut
    expect($('#pages .fillspot[data-k="email"]').classList.contains('cut')).toBe(false);
    const edit = $('.toast button');
    expect(edit.textContent).toBe('Editar');
    edit.click();
    expect(document.activeElement).toBe(address);
    await actions.run('undo', {});
    localStorage.setItem('clipito.details', JSON.stringify({ name: '', dni: ANA.d_dni, address: ANA.d_address, email: ANA.d_email, phone: '', iban: '' }));
    await press();
    await vi.waitFor(() => expect(toast()).toContain('Rellenado con tus datos'));
    expect($('#pages .fillspot.cut')).toBeNull();
    await actions.run('undo', {});
  });

  test('Deshacer takes the whole fill out in one step, when the details come in one message', async () => {
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(detailQuestion()).toBe('Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto, como lo tengas.'));
    typeInBox(`Nombre ${ANA.d_name}, DNI ${ANA.d_dni}, domicilio ${ANA.d_address}, correo ${ANA.d_email}`);
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
    await actions.run('undo', {});
    expect(spots()).toEqual([]);
    expect(label()).toBe('Rellenar por mí');
  });

  test('the second time fills at once, and a flat PDF asks only for what is missing', async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: ANA.d_name, dni: ANA.d_dni, address: ANA.d_address, email: ANA.d_email, phone: '', iban: '' }));
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
    expect($('#layer .modal')).toBeNull();

    await open(await flatPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    expect(await answerDetails(ANA)).toEqual(['phone', 'iban']);
    // the alumno's line stays empty; the solicitante's name is filled
    await vi.waitFor(() => expect(spots().map(s => s[0])).toEqual(['name', 'dni', 'phone', 'iban', 'name']));
    const filled = Object.fromEntries(spots());
    expect(filled).toMatchObject({ dni: ANA.d_dni, phone: ANA.d_phone, iban: ANA.d_iban });
    expect($$('#pages .fillspot')).toHaveLength(5);
  });

  test('saved details never go in silently: the box shows them first and fills only after Usar', async () => {
    autoUse = false;
    try {
      localStorage.setItem('clipito.details', JSON.stringify({ name: 'Persona De Prueba', dni: ANA.d_dni, address: 'Calle Ficticia 1', email: 'a@b.es', phone: '', iban: '' }));
      await open(await formPdf());
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toBe(`Voy a usar Persona De Prueba, ${ANA.d_dni}, Calle Ficticia 1, a@b.es. ¿Vale?`));
      await new Promise(r => setTimeout(r, 400));
      expect(spots()).toEqual([]);
      expect(label()).toBe('Rellenar por mí');
      // Cambiar: each saved one in turn, a new value typed or kept
      detailChip('Cambiar').click();
      await vi.waitFor(() => expect(detailQuestion()).toBe('Nombre: Persona De Prueba'));
      typeInBox(ANA.d_name);
      await vi.waitFor(() => expect(detailQuestion()).toBe(`DNI / NIE: ${ANA.d_dni}`));
      expect(spots()).toEqual([]);
      detailChip('Dejar').click();
      await vi.waitFor(() => expect(detailQuestion()).toBe('Domicilio: Calle Ficticia 1'));
      typeInBox(ANA.d_address);
      await vi.waitFor(() => expect(detailQuestion()).toBe('Correo: a@b.es'));
      detailChip('Dejar').click();
      await vi.waitFor(() => expect(spots()).toEqual([['name', ANA.d_name], ['dni', ANA.d_dni], ['address', ANA.d_address], ['email', 'a@b.es']]));
      expect(await savedDetails(d => d?.name === ANA.d_name && d?.address === ANA.d_address)).toMatchObject({ name: ANA.d_name, address: ANA.d_address });
    } finally { autoUse = true; }
  });

  test('a request typed while a detail is asked is never written in a blank; a real name is', async () => {
    autoUse = false;
    try {
      await open(await formPdf());
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/Tu nombre y apellidos|necesito/));
      if (detailChip('Uno a uno')) detailChip('Uno a uno').click();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/Tu nombre y apellidos/));
      typeInBox('rellénalo y fírmalo');
      await new Promise(r => setTimeout(r, 300));
      expect(spots().filter(([, v]) => /rell|firm/i.test(v))).toEqual([]);
      expect(detailQuestion()).toMatch(/Tu nombre y apellidos/);
      typeInBox(ANA.d_name);
      await vi.waitFor(() => expect(spots()).toContainEqual(['name', ANA.d_name]));
    } finally {
      autoUse = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
  });

  // A question to the box earlier in the chat, the name still asked, then a date order: the date goes in and the reply is not
  // «Your full name?» (the question used to come back as the only answer to the order, in the chat's new language).
  const replyWith = toolCalls => vi.fn(async () => ({ status: 200, json: async () => ({ blocked: false, message: '', model: 'claude-haiku-5-5', route: 'rules', tool_calls: toolCalls }) }));
  for (const order of ['add date', 'añade la fecha']) {
    test(`«${order}» typed while the name is asked adds the date and ends the questions, also after chatting`, async () => {
      autoUse = false;
      try {
        await open(await makePdf({ pages: 1, fields: [{ name: 'nombre' }] }));
        await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
        await press();
        await vi.waitFor(() => expect(detailQuestion()).toBe('¿Tu nombre y apellidos?'));
        vi.stubGlobal('fetch', replyWith([{ name: 'answer', input: { text: 'Es un formulario.' } }]));
        typeInBox('¿qué es esto?');
        await vi.waitFor(() => expect($('#askOut').textContent).toContain('Es un formulario.'));
        await vi.waitFor(() => expect(detailQuestion()).toBe('¿Tu nombre y apellidos?')); // a question: the detail comes back under it
        const dates = $$('#pages .pl-date').length;
        vi.stubGlobal('fetch', replyWith([{ name: 'add_item', input: { type: 'date' } }]));
        typeInBox(order);
        await vi.waitFor(() => expect($$('#pages .pl-date')).toHaveLength(dates + 1), { timeout: 4000 });
        await vi.waitFor(() => expect($('#askOut .waiting')).toBeNull());
        await new Promise(r => setTimeout(r, 400));
        expect(detailQuestion()).toBe('');
        expect($('#askOut').textContent).not.toMatch(/Your full name|Tu nombre y apellidos/);
        expect($('#askIn').placeholder).not.toMatch(/nombre|name/i);
        expect(spots().filter(([, v]) => v)).toEqual([]); // the order is never written as the name
      } finally {
        autoUse = true;
        vi.unstubAllGlobals();
      }
    });
  }

  test('«pon la fecha» typed while «¿Pongo la fecha de hoy?» is asked puts today\'s date', async () => {
    autoUse = false;
    try {
      const now = new Date();
      await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/^¿Pongo la fecha de hoy\?/));
      typeInBox('pon la fecha');
      await vi.waitFor(() => expect(spots()).toEqual([['date', String(now.getDate())], ['date', now.toLocaleDateString('es-ES', { month: 'long' })]]));
    } finally { autoUse = true; }
  });

  test('a request typed while the name is asked goes to the box as any request: its answer shows and the dots end', async () => {
    autoUse = false;
    try {
      await open(await makePdf({ pages: 1, fields: [{ name: 'nombre' }] }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toBe('¿Tu nombre y apellidos?'));
      expect($('#askIn').placeholder).toBe('Escribe tu nombre y apellidos');
      const fake = replyWith([{ name: 'answer', input: { text: 'Un formulario con tu nombre.' } }]);
      vi.stubGlobal('fetch', fake);
      typeInBox('resume lo que estoy firmando');
      await vi.waitFor(() => expect($('#askOut').textContent).toContain('Un formulario con tu nombre.'), { timeout: 4000 });
      expect(JSON.parse(fake.mock.calls[0][1].body).request).toBe('resume lo que estoy firmando');
      await new Promise(r => setTimeout(r, 400));
      expect($('#askOut .waiting')).toBeNull();
      expect($('#askOut .typing')).toBeNull();
      expect(detailQuestion()).toBe('');
      expect($$('.convo-req').map(p => p.textContent)).toContain('resume lo que estoy firmando');
      expect(spots().filter(([, v]) => v)).toEqual([]);
    } finally {
      autoUse = true;
      vi.unstubAllGlobals();
    }
  });

  test('details typed in one message with the role are saved and filled at once, without asking again', async () => {
    autoUse = false;
    try {
      localStorage.setItem('clipito.details', JSON.stringify({ name: '', dni: '', address: 'Calle Vieja 9', email: '', phone: '', iban: '' }));
      await open(await formPdf());
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      typeInBox(`Soy el cliente. Nombre ${ANA.d_name}, DNI ${ANA.d_dni}, domicilio ${ANA.d_address}, correo ${ANA.d_email}`);
      await vi.waitFor(() => expect(spots()).toEqual([['name', ANA.d_name], ['dni', ANA.d_dni], ['address', ANA.d_address], ['email', ANA.d_email]]));
      expect(detailQuestion()).toBe('');
      expect(await savedDetails(d => d?.name === ANA.d_name && d?.email === ANA.d_email)).toMatchObject({ name: ANA.d_name, dni: ANA.d_dni, address: ANA.d_address, email: ANA.d_email });
      expect($('.toast')?.textContent ?? '').not.toContain('¿Cambiar');
    } finally { autoUse = true; }
  });

  test('details left with Terminar show as missing and the button says how many', async () => {
    await open(await flatPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await answerDetails({ d_name: 'Ana', d_dni: null });
    await vi.waitFor(() => expect(label()).toBe('Faltan 3 datos'));
    expect($$('#pages .fillspot.missing').map(b => b.dataset.k)).toEqual(['dni', 'phone', 'iban']);
  });

  test('pasting more details than the document asks for: Guardar keeps all of them in Tus datos', async () => {
    autoUse = false;
    try {
      const lines = [['Nombre:', 700], ['DNI/NIE:', 680]];
      await open(await makePdf({ pages: 1, size: [595, 842], lines: lines.map(([text, y]) => ({ text, x: 60, y, size: 10 })) }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/Tu nombre y apellidos|necesito/));
      typeInBox('Lucía Gómez Pardo, DNI 11111111H, Calle Mayor 3, 28013 Madrid, lucia@correo.es, 600123456, ES91 2100 0418 4502 0005 1332');
      await vi.waitFor(() => expect(detailQuestion()).toBe('¿Lo guardo para la próxima vez?'));
      detailChip('Guardar').click();
      expect(await savedDetails(d => d?.name === 'Lucía Gómez Pardo')).toMatchObject({ name: 'Lucía Gómez Pardo', dni: '11111111H', email: 'lucia@correo.es' });
      const saved = await savedDetails();
      expect(saved.phone.replace(/\s/g, '')).toBe('600123456');
      expect(saved.iban.replace(/\s/g, '')).toBe('ES9121000418450200051332');
      expect(saved.address).toMatch(/Calle Mayor 3/);
    } finally { autoUse = true; localStorage.removeItem('clipito.details'); }
  });

  test('a detail skipped with Saltar stays blank on purpose: no «Falta», no mark, «He dejado … en blanco» and the next step', async () => {
    await open(await flatPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await answerDetails({ d_name: 'Ana', d_dni: ANA.d_dni, d_phone: '600123456', d_iban: '' });
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    expect($$('#pages .fillspot.missing')).toHaveLength(0);
    expect($('#pages .fillspot[data-k="iban"]').textContent).toBe('');
    expect(document.activeElement?.dataset?.k).not.toBe('iban');
    await vi.waitFor(() => expect($('.ask').textContent).toContain('He dejado el IBAN en blanco.'));
    await vi.waitFor(() => expect($('#nextStep').hidden).toBe(false));
    // typing in it later is still possible, and emptying it again keeps it blank on purpose
    const iban = $('#pages .fillspot[data-k="iban"]');
    iban.textContent = 'ES00 0000 0000 0000 0000 0000';
    iban.dispatchEvent(new Event('input', { bubbles: true }));
    expect(Object.fromEntries(spots()).iban).toBe('ES00 0000 0000 0000 0000 0000');
  });

  test('with details missing, Firmar por mí shows next to Faltan N datos and signs', async () => {
    const lines = [['Nombre:', 700], ['DNI/NIE:', 680], ['Teléfono:', 660], ['Firmado:', 300], ['______________________', 270]];
    await open(await makePdf({ pages: 1, size: [595, 842], lines: lines.map(([text, y]) => ({ text, x: 60, y, size: 10 })) }));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    expect($('#signToo').hidden).toBe(true);
    await press();
    await answerDetails({ d_name: 'Ana', d_dni: null });
    await vi.waitFor(() => expect(label()).toBe('Faltan 2 datos'));
    expect($('#signToo').hidden).toBe(false);
    expect($('#signToo').getAttribute('aria-label')).toBe('Firmar por mí');
    await new Promise(r => setTimeout(r, 500)); // the buttons ignore clicks closer than 450 ms
    $('#signToo').click();
    // without a saved signature the signature window asks for it first
    await vi.waitFor(() => {
      if ($('#layer #mp')) drawSignature();
      expect($$('#pages .pl-sig')).toHaveLength(1);
    });
    // signed with blanks still empty: not «Firmado» as if done; Rellenar por mí stays beside the button
    await vi.waitFor(() => expect($('#signToo').getAttribute('aria-label')).toBe('Rellenar por mí'));
    expect($('#signToo').hidden).toBe(false);
    expect($('#nextStep').textContent).not.toContain('Firmado');
    await actions.run('undo', {});
    await vi.waitFor(() => expect($('#signToo').getAttribute('aria-label')).toBe('Firmar por mí'));
    await vi.waitFor(() => expect(label()).toBe('Faltan 2 datos'));
    expect($('#signToo').hidden).toBe(false);
    localStorage.removeItem('clipito.signing'); // the next tests start with nothing saved
  });

  test('a document whose only blanks are dates opens on Rellenar por mí and writes today\'s date', async () => {
    const now = new Date();
    await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
    // PRD 96 and 104: today's date is fill work, so the button does not skip to Firmar por mí
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots()).toEqual([['date', String(now.getDate())], ['date', now.toLocaleDateString('es-ES', { month: 'long' })]]));
    expect($('#layer .modal')).toBeNull(); // no detail is asked for: only the date
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    // a date blank emptied by hand is a missing detail again
    const day = $('#pages .fillspot[data-k="date"]');
    day.textContent = '';
    day.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(label()).toBe('Falta 1 dato'));
    await actions.run('undo', {});
    await actions.run('undo', {});
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
  });

  test('pon la fecha writes today\'s date in its blank, as part of the fill, and only once', async () => {
    const now = new Date();
    await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    expect(await actions.run('add_item', { type: 'date' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(spots()).toEqual([['date', String(now.getDate())], ['date', now.toLocaleDateString('es-ES', { month: 'long' })]]));
    expect($$('#pages .pl')).toHaveLength(0);
    expect(toast()).toContain('Fecha puesta');
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    // already dated: nothing changes and no undo step is added
    await actions.run('add_item', { type: 'date' });
    expect(spots()).toHaveLength(2);
    await actions.run('undo', {});
    expect(spots()).toEqual([]);
    expect(label()).toBe('Rellenar por mí');
  });

  test('pon la fecha without a date blank adds a date to place, as before', async () => {
    await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'Sin hueco de fecha.', x: 60, y: 400, size: 11 }] }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await actions.run('add_item', { type: 'date' });
    expect($$('#pages .pl-date')).toHaveLength(1);
    expect(spots()).toEqual([]);
    await actions.run('undo', {});
  });

  test('a document with nothing to fill says so and does not open a window', async () => {
    await open(await makePdf({ pages: 1 }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await actions.run('fill', {});
    expect(toast()).toBe('No hay nada que rellenar');
    expect($('#layer .modal')).toBeNull();
  });

  test('a date blank is never filled silently: «¿Pongo la fecha de hoy?» with today under it; Otra fecha takes a typed one, asked again when it is not a date', async () => {
    autoUse = false;
    try {
      const now = new Date();
      await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toBe(`¿Pongo la fecha de hoy?\n${now.getDate()} de ${now.toLocaleDateString('es-ES', { month: 'long' })} de ${now.getFullYear()}`));
      expect(spots().filter(([, v]) => v)).toEqual([]); // nothing written before she answers
      detailChip('Otra fecha').click();
      await vi.waitFor(() => expect(detailQuestion()).toBe('¿Qué fecha pongo?'));
      typeInBox('el martes que viene quizá');
      await vi.waitFor(() => expect(detailQuestion()).toBe('¿Qué fecha pongo?\nEscríbela como 20/01/2027.'));
      typeInBox('el 20 de enero');
      await vi.waitFor(() => expect(spots()).toEqual([['date', '20'], ['date', 'enero']]));
      await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    } finally { autoUse = true; }
  });

  test('«¿Pongo la fecha de hoy?» with Saltar leaves the date blank on purpose, said under «Rellenado.»', async () => {
    autoUse = false;
    try {
      await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/^¿Pongo la fecha de hoy\?/));
      detailChip('Saltar').click();
      await vi.waitFor(() => expect($$('#pages .fillspot.missing')).toHaveLength(0));
      expect(spots().filter(([, v]) => v)).toEqual([]);
      await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    } finally { autoUse = true; }
  });

  test('«¿Pongo la fecha de hoy?» answered by typing a date: 20/01/2027 goes in the blanks\' own format', async () => {
    autoUse = false;
    try {
      await open(await makePdf({ pages: 1, size: [595, 842], lines: [{ text: 'En Madrid, a ____ de ______________ de 2026.', x: 60, y: 400, size: 11 }] }));
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await vi.waitFor(() => expect(detailQuestion()).toMatch(/^¿Pongo la fecha de hoy\?/));
      typeInBox('20/01/2027');
      await vi.waitFor(() => expect(spots()).toEqual([['date', '20'], ['date', 'enero']]));
    } finally { autoUse = true; }
  });

  test('typing in a filled spot changes its value and Deshacer brings the old one back', async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: ANA.d_dni, address: 'x', email: 'a@b.es', phone: '', iban: '' }));
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
    const spot = $('#pages .fillspot[data-k="name"]');
    spot.textContent = 'Ana María';
    spot.dispatchEvent(new Event('input', { bubbles: true }));
    expect(Object.fromEntries(spots()).name).toBe('Ana María');
    spot.textContent = '';
    spot.dispatchEvent(new Event('input', { bubbles: true }));
    expect(spot.classList.contains('missing')).toBe(true);
    expect(label()).toBe('Falta 1 dato');
    await actions.run('undo', {});
    expect(Object.fromEntries(spots()).name).toBe('Ana');
  });

  test('the download carries the filled form fields', async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: ANA.d_dni, address: 'Calle 1', email: 'a@b.es', phone: '', iban: '' }));
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
    await actions.run('download', { format: 'pdf' });
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    const fields = await readFields(new Uint8Array(await downloads[0].blob.arrayBuffer()));
    expect(Object.fromEntries(fields.map(f => [f.name, f.value]))).toEqual({ nombre: 'Ana', dni: ANA.d_dni, domicilio: 'Calle 1', correo: 'a@b.es', alumno: undefined });
  });
});

describe('Tus datos', () => {
  const stubFetch = status => {
    const fake = vi.fn(async () => (status === 'down' ? Promise.reject(new TypeError('network')) : { status }));
    vi.stubGlobal('fetch', fake);
    return fake;
  };

  test('shows the six details, saves them and forgets them with DELETE /api/me', async () => {
    const fake = stubFetch(204);
    // the documents of the tests above are saved files, which Olvidar deletes too: they go first, so nothing is saved
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
    fake.mockClear();
    $('#myData').click();
    await vi.waitFor(() => expect($('#layer h2').textContent).toBe('Tus datos'));
    expect($$('#layer .field input')).toHaveLength(6);
    expect($('#dForget')).toBeNull();
    await fillWindow(ANA);
    expect((await savedDetails(d => d?.iban === ANA.d_iban)).iban).toBe(ANA.d_iban);
    expect(toast()).toContain('Datos guardados en este navegador');

    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(fake).toHaveBeenCalledTimes(1));
    const [url, init] = fake.mock.calls[0];
    expect(url).toMatch(/\/api\/me$/);
    expect(init.method).toBe('DELETE');
    expect(init.headers['X-Client-Id']).toBe(localStorage.getItem('clipito.client-id'));
    expect(localStorage.getItem('clipito.details')).toBeNull();
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados en este navegador'));
    expect(localStorage.getItem('clipito.forget-pending')).toBeNull();
    vi.unstubAllGlobals();
  });

  test('Tus datos enlaza la privacidad en cada idioma', async () => {
    const link = () => $('#layer a[href^="/privacidad"]');
    $('#myData').click();
    await vi.waitFor(() => expect($('#layer h2').textContent).toBe('Tus datos'));
    expect(link().getAttribute('href')).toBe('/privacidad');
    expect(link().textContent).toBe('Privacidad');
    $('#dx').click();

    document.documentElement.lang = 'en';
    try {
      $('#myData').click();
      await vi.waitFor(() => expect(link()).not.toBeNull());
      expect(link().getAttribute('href')).toBe('/privacidad?lang=en');
      $('#dx').click();
    } finally {
      document.documentElement.lang = 'es';
    }
    const { FILL_EN } = await import('./fill/index.js');
    expect(FILL_EN.Privacidad).toBe('Privacy');
  });

  test('Rellenar por mí asks for the details in the box and opens no window', async () => {
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(detailQuestion()).toBe('Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto, como lo tengas.'));
    expect($('#layer .modal')).toBeNull();
    escape();
  });

  test('if the server cannot delete, the data is gone here, a warning shows and Olvidar stays', async () => {
    stubFetch('down');
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: '', address: '', email: '', phone: '', iban: '' }));
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('No se ha podido borrar en el servidor'));
    expect(localStorage.getItem('clipito.details')).toBeNull();
    expect(localStorage.getItem('clipito.forget-pending')).toBe('1');
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    vi.unstubAllGlobals();
  });

  test('changing a detail also changes the spots of this document that had the old value', async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: ANA.d_dni, address: 'x', email: 'a@b.es', phone: '', iban: '' }));
    await open(await formPdf());
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
    $('#myData').click();
    await vi.waitFor(() => expect($('#d_name')).not.toBeNull());
    await fillWindow({ ...ANA, d_name: 'Ana Pérez' });
    await vi.waitFor(() => expect(Object.fromEntries(spots()).name).toBe('Ana Pérez'));
    expect(toast()).toContain('Datos cambiados también en este documento');
  });

  const savedFiles = async () => (await import('./files/index.js')).listFiles();
  const goStart = () => $('[data-go="start"]').click();
  const wipe = (...keys) => keys.forEach(k => localStorage.setItem(k, '') || localStorage.removeItem(k));
  const forgetNow = async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: '', address: '', email: '', phone: '', iban: '' }));
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
  };

  test('Olvidar borra los archivos, sus originales y sus tarjetas', async () => {
    stubFetch(204);
    await open(await formPdf());
    await vi.waitFor(async () => expect((await savedFiles()).length).toBeGreaterThan(0));
    const [rec] = await savedFiles();
    const { findSource } = await import('./files/index.js');
    expect(await findSource(rec.sources[0])).toBeDefined();
    goStart();
    expect($('.files').hidden).toBe(false);
    await forgetNow();
    expect(await savedFiles()).toEqual([]);
    expect(await findSource(rec.sources[0])).toBeUndefined();
    expect($$('[data-open]').filter(c => !c.hidden)).toHaveLength(0);
    expect($('.files').hidden).toBe(true);
    vi.unstubAllGlobals();
  });

  test('Olvidar cancela el guardado pendiente', async () => {
    stubFetch(204);
    await open(await formPdf());
    await vi.waitFor(async () => expect((await savedFiles()).length).toBeGreaterThan(0));
    await actions.run('rotate_pages', { pages: [1], degrees: 90 }); // its save is still waiting
    await forgetNow();
    await new Promise(r => setTimeout(r, 900));
    expect(await savedFiles()).toEqual([]);
    expect($('#fname').textContent).toMatch(/^doc\d+$/); // the open document stays on screen
    vi.unstubAllGlobals();
  });

  test('Tus datos se muestra solo con algo guardado y Olvidar lo oculta', async () => {
    stubFetch(204);
    wipe('clipito.details', 'clipito.signing', 'clipito.forget-pending');
    goStart();
    expect($('#myData').hidden).toBe(true);
    await open(await formPdf());
    await press(); // Rellenar por mí asks for the missing details
    await answerDetails(ANA);
    goStart();
    expect($('#myData').hidden).toBe(false);
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
    expect($('#myData').hidden).toBe(true);
    vi.unstubAllGlobals();
  });

  test('si el servidor no borra, Tus datos sigue visible y los archivos se quitan', async () => {
    stubFetch('down');
    wipe('clipito.details', 'clipito.signing');
    await open(await formPdf());
    await vi.waitFor(async () => expect((await savedFiles()).length).toBeGreaterThan(0));
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: '', address: '', email: '', phone: '', iban: '' }));
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('No se ha podido borrar en el servidor'));
    expect(await savedFiles()).toEqual([]);
    goStart();
    expect($('#myData').hidden).toBe(false);
    expect(localStorage.getItem('clipito.forget-pending')).toBe('1');
    vi.unstubAllGlobals();
  });

  test('with only a saved file, Tus datos and Olvidar show and Olvidar removes it', async () => {
    stubFetch(204);
    await forgetNow(); // nothing left from the tests above
    wipe('clipito.details', 'clipito.signing', 'clipito.forget-pending', 'clipito.sends', 'clipito.own-key');
    goStart();
    expect($('#myData').hidden).toBe(true);
    await open(await formPdf());
    await vi.waitFor(async () => expect((await savedFiles()).length).toBe(1));
    goStart();
    expect($('#myData').hidden).toBe(false);
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    expect(localStorage.getItem('clipito.details')).toBeNull();
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
    expect(await savedFiles()).toEqual([]);
    expect($('#myData').hidden).toBe(true);
    expect($$('[data-open]').filter(c => !c.hidden)).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  test('Olvidar also shows with only a saved send or an own key', async () => {
    stubFetch(204);
    const kept = [['clipito.sends', JSON.stringify({ f1: { signer: 'Laura', status: 'waiting', sentAt: 1 } })], ['clipito.own-key', 'sk-ant-123']];
    for (const [key, value] of kept) {
      goStart();
      expect($('#myData').hidden).toBe(true);
      localStorage.setItem(key, value);
      goStart();
      expect($('#myData').hidden, key).toBe(false);
      $('#myData').click();
      await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
      $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
      await vi.waitFor(() => expect(localStorage.getItem(key)).toBeNull());
      await vi.waitFor(() => expect($('#myData').hidden).toBe(true));
    }
    vi.unstubAllGlobals();
  });

  test('Olvidar aparece con solo una firma y la borra', async () => {
    stubFetch(204);
    localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' } }));
    try {
      $('#myData').click();
      await vi.waitFor(() => expect($('#layer h2').textContent).toBe('Tus datos'));
      expect(localStorage.getItem('clipito.details')).toBeNull();
      expect($('#dForget')).not.toBeNull();
      $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
      await vi.waitFor(() => expect(localStorage.getItem('clipito.signing')).toBeNull());
      await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
    } finally {
      localStorage.removeItem('clipito.signing');
      vi.unstubAllGlobals();
    }
  });

  test('Olvidar asks first in the same window; Cancelar keeps everything and Borrar forgets', async () => {
    const fake = stubFetch(204);
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: '', address: '', email: '', phone: '', iban: '' }));
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click();
    expect($('.forgetask p').textContent).toBe('¿Borrar tus datos, archivos y envíos de este navegador y del servidor?');
    expect($$('.forgetask button').map(b => b.textContent)).toEqual(['Cancelar', 'Borrar']);
    expect($('#ds').closest('[hidden]')).not.toBeNull();
    expect(document.activeElement).toBe($('#dForgetNo'));
    // Enter in a field presses nothing while the question shows
    $('#d_name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect($('.forgetask')).not.toBeNull();
    expect(fake).not.toHaveBeenCalled();
    $('#dForgetNo').click();
    expect($('.forgetask')).toBeNull();
    expect($('#ds').closest('[hidden]')).toBeNull();
    expect((await savedDetails(d => d?.name === 'Ana')).name).toBe('Ana');
    expect(fake).not.toHaveBeenCalled();
    $('#dForget').click();
    $('#dForgetYes').click();
    await vi.waitFor(() => expect(toast()).toContain('Datos olvidados'));
    expect(localStorage.getItem('clipito.details')).toBeNull();
    expect(fake.mock.calls.some(([url, init]) => String(url).endsWith('/api/me') && init?.method === 'DELETE')).toBe(true);
  });

});

describe('actions', () => {
  test('set_detail saves a detail and rejects an empty or too long value', async () => {
    expect(await actions.run('set_detail', { key: 'id', value: '12345678Z' })).toEqual({ ok: true });
    expect((await savedDetails(d => d?.dni === '12345678Z')).dni).toBe('12345678Z');
    expect(await actions.run('set_detail', { key: 'name', value: '' })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(await actions.run('set_detail', { key: 'name', value: 'a'.repeat(201) })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(await actions.run('set_detail', { key: 'color', value: 'x' })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(await actions.run('set_detail', { key: 'phone', value: '{{phone_1}}' })).toEqual({ ok: false, reason: 'invalid_input' });
  });

  test('ask_user with details opens Tus datos; the other windows stay as they were', async () => {
    expect(actions.registered()).toEqual(expect.arrayContaining(['fill', 'set_detail', 'replace_text', 'find_text', 'ask_user']));
    await actions.run('ask_user', { window: 'details' });
    expect($('#layer h2').textContent).toBe('Tus datos');
    $('#dx').click();
    await actions.run('ask_user', { window: 'signature' });
    await vi.waitFor(() => expect($('#layer h2').textContent).not.toBe('Tus datos'));
  });
});

describe('texts of a real page', () => {
  const HOLA = [{ text: 'Hola mundo', x: 20, y: 300, size: 12 }];

  test('replace_text covers and rewrites the text, find_text marks it and Deshacer undoes it', async () => {
    await open(await makePdf({ pages: 1, lines: HOLA }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await actions.run('find_text', { text: 'mundo' });
    await vi.waitFor(() => expect($$('#pages mark.hit')).toHaveLength(1));
    expect(toast()).toBe('1 resultado');
    await actions.run('replace_text', { find: 'mundo', replace: 'amigos' });
    expect($$('#pages .filllayer .edited').map(e => e.textContent)).toEqual(['Hola amigos']);
    expect($$('#pages .filllayer .cover')).toHaveLength(1);
    // a text that is not there: the request says so, it is not a change
    expect(await actions.run('replace_text', { find: 'inexistente', replace: 'x' })).toEqual({ ok: false, reason: 'not_available', message: 'No encuentro ese texto. No he cambiado nada.' });
    expect($$('#pages .filllayer .edited')).toHaveLength(1);
    await actions.run('undo', {});
    expect($$('#pages .filllayer .edited')).toHaveLength(0);
  });

  test('replace_text changes a text already changed, by its words now or by its original ones, and says when it finds neither', async () => {
    await open(await makePdf({ pages: 1, lines: HOLA }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    const edited = () => $$('#pages .filllayer .edited').map(e => e.textContent);
    expect(await actions.run('replace_text', { find: 'Hola mundo', replace: 'Hola amigos' })).toEqual({ ok: true });
    expect(edited()).toEqual(['Hola amigos']);
    expect(await actions.run('replace_text', { find: 'hola  AMIGOS', replace: 'Hola todos' })).toEqual({ ok: true });
    expect(edited()).toEqual(['Hola todos']);
    expect(await actions.run('replace_text', { find: 'Hola mundo', replace: 'Hola gente' })).toEqual({ ok: true });
    expect(edited()).toEqual(['Hola gente']);
    expect($$('#pages .filllayer .cover')).toHaveLength(1);
    expect((await actions.run('replace_text', { find: 'Hola amigos', replace: 'x' })).ok).toBe(false);
    expect(edited()).toEqual(['Hola gente']);
    // the next step never says «Firmado» while nothing is signed
    expect(label()).toBe('Firmar por mí');
    expect($('#nextStep').textContent).not.toMatch(/Firmado/);
  });

  test('a click on a text edits it in place: Intro keeps it and Escape cancels', async () => {
    await open(await makePdf({ pages: 1, lines: HOLA }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await actions.run('find_text', { text: 'Hola' }); // reads the page
    const pageId = $('#rail .thumb').dataset.id;
    const items = await (await import('./pdf/index.js')).findPageText({ src: pageId.slice(0, pageId.lastIndexOf(':')), n: 0 });
    const item = items.findIndex(i => i.str === 'Hola mundo');
    expect(item).toBeGreaterThanOrEqual(0);
    const textSpan = () => $('#pages .pdftext span');
    const mountLayer = () => {
      $('#pages .pdftext')?.remove();
      $('#pages .sheet .content > div').insertAdjacentHTML('beforeend', `<div class="pdftext"><span data-item="${item}">Hola mundo</span></div>`);
    };
    const click = () => textSpan().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    const key = k => textSpan().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

    mountLayer();
    click();
    expect(textSpan().hasAttribute('contenteditable')).toBe(true);
    textSpan().textContent = 'Nada';
    key('Escape');
    expect($$('#pages .filllayer .edited')).toHaveLength(0);

    mountLayer();
    click();
    textSpan().textContent = 'Adiós';
    key('Enter');
    await vi.waitFor(() => expect($$('#pages .filllayer .edited').map(e => e.textContent)).toEqual(['Adiós']));
    expect(toast()).toContain('Texto cambiado');
  });
});

describe('real sample documents and downloads', () => {
  const sample = name => new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples', name)));
  const SAVED = { name: ANA.d_name, dni: ANA.d_dni, address: ANA.d_address, email: ANA.d_email, phone: ANA.d_phone, iban: ANA.d_iban };
  const textOfPdf = async bytes => {
    const { loadPdf, readText } = await import('./pdf/reader.js');
    const { pdf } = await loadPdf(bytes, {});
    const out = [];
    for (let n = 0; n < pdf.numPages; n++) out.push(...(await readText(pdf, n)).map(i => i.str));
    return out.join(' ');
  };
  const pageCount = async bytes => (await (await import('./pdf/reader.js')).loadPdf(bytes.slice(), {})).pdf.numPages;
  const download = async () => {
    await actions.run('download', { format: 'pdf' });
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 3000 });
    return new Uint8Array(await downloads[0].blob.arrayBuffer());
  };

  test('the flat contract fills only your gaps and the download carries their text', async () => {
    localStorage.setItem('clipito.details', JSON.stringify(SAVED));
    await actions.run('set_detail', { key: 'dni', value: SAVED.dni }); // the app's own copy of the details, which decides the side, follows the stored ones
    const bytes = sample('contrato-servicios.pdf');
    await open(bytes, await pageCount(bytes));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await chooseSide('profesional');
    await vi.waitFor(() => expect(spots().length).toBeGreaterThan(0));
    expect($('#layer .modal')).toBeNull();
    expect(spots().filter(([k]) => k !== 'date').every(([k, v]) => v === SAVED[k])).toBe(true);
    // the date of the signature goes on its blanks: «a __ de ____ de 2026»
    const now = new Date();
    expect(spots().filter(([k]) => k === 'date').map(([, v]) => v)).toEqual([String(now.getDate()), now.toLocaleDateString('es-ES', { month: 'long' })]);
    const text = await textOfPdf(await download());
    for (const [, v] of spots()) expect(text).toContain(v);
  });

  test('the AcroForm sample fills your fields and leaves the alumno empty', async () => {
    localStorage.setItem('clipito.details', JSON.stringify(SAVED));
    const bytes = sample('formulario-domiciliacion.pdf');
    await open(bytes, await pageCount(bytes));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await vi.waitFor(() => expect(spots().length, document.querySelector('#askOut').textContent).toBeGreaterThan(0));
    const byName = Object.fromEntries((await readFields(await download())).map(f => [f.name, f.value]));
    expect(Object.keys(byName).some(n => /alumno/i.test(n))).toBe(true);
    for (const [n, v] of Object.entries(byName)) if (/alumno/i.test(n)) expect(v ?? '').toBe('');
    expect(Object.values(byName).filter(Boolean)).toHaveLength(spots().length);
  });

  test('a text edited on the page is in the downloaded PDF', async () => {
    await open(await makePdf({ pages: 1, lines: [{ text: 'Hola mundo', x: 20, y: 300, size: 12 }] }));
    await vi.waitFor(() => expect(label()).toBe('Firmar por mí'));
    await actions.run('replace_text', { find: 'mundo', replace: 'amigos' });
    await vi.waitFor(() => expect($$('#pages .filllayer .edited')).toHaveLength(1));
    expect(await textOfPdf(await download())).toContain('Hola amigos');
  });

  test('un domicilio largo baja de tamaño hasta caber', async () => {
    const LONG = 'Calle del Pez 14, 28004 Madrid';
    localStorage.setItem('clipito.details', JSON.stringify({ ...SAVED, address: LONG }));
    await actions.run('set_detail', { key: 'dni', value: SAVED.dni }); // the app's own copy of the details, which decides the side, follows the stored ones
    const bytes = sample('contrato-servicios.pdf');
    await open(bytes, await pageCount(bytes));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await chooseSide('profesional');
    await vi.waitFor(() => expect(spots().length).toBeGreaterThan(0));
    const size = k => parseFloat($$('#pages .fillspot').find(b => b.dataset.k === k).style.fontSize);
    expect(Object.fromEntries(spots()).address).toBe(LONG);
    expect(size('address')).toBeLessThan(size('name'));
    const { loadPdf, readText } = await import('./pdf/reader.js');
    const { pdf } = await loadPdf(await download(), {});
    const items = await readText(pdf, 0);
    const sizeOf = text => items.find(i => i.str.includes(text)).size;
    expect(sizeOf('Calle del Pez')).toBeLessThan(sizeOf(SAVED.name));
    expect(sizeOf('Calle del Pez')).toBeGreaterThanOrEqual(7);
  });

  test('un domicilio de 146 caracteres sale en varias líneas, enteras en pantalla y en el PDF, a 7 pt o más', async () => {
    const LONG = 'Calle del Doctor Fernández de la Vega número catorce, escalera izquierda, tercero B, 28004 Madrid, junto a la plaza mayor del barrio viejo, España';
    expect(LONG).toHaveLength(146);
    localStorage.setItem('clipito.details', JSON.stringify({ ...SAVED, address: LONG }));
    await actions.run('set_detail', { key: 'dni', value: SAVED.dni }); // the app's own copy of the details, which decides the side, follows the stored ones
    const bytes = sample('contrato-servicios.pdf');
    await open(bytes, await pageCount(bytes));
    await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
    await press();
    await chooseSide('profesional');
    await vi.waitFor(() => expect(spots().length).toBeGreaterThan(0));
    const box = $$('#pages .fillspot').find(b => b.dataset.k === 'address');
    expect(box.textContent).toBe(LONG);
    expect(box.classList.contains('multi')).toBe(true);
    const one = $$('#pages .fillspot').find(b => b.dataset.k === 'name');
    expect(parseFloat(box.style.height)).toBeGreaterThan(parseFloat(one.style.height));
    const { loadPdf, readText } = await import('./pdf/reader.js');
    const { pdf } = await loadPdf(await download(), {});
    const items = (await readText(pdf, 0)).filter(i => LONG.includes(i.str.trim()) && i.str.trim().length > 3);
    expect(items.length).toBeGreaterThan(1);
    for (const i of items) expect(i.size).toBeGreaterThanOrEqual(7);
  });

  test('without usable localStorage the fill still works for the visit', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    try {
      await open(await formPdf());
      await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
      await press();
      await answerDetails(ANA);
      await vi.waitFor(() => expect(spots()).toHaveLength(4));
      expect(toast()).not.toBe('');
    } finally { spy.mockRestore(); }
  });
});
