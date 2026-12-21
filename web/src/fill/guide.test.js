import 'fake-indexeddb/auto';
import { describe, expect, test, vi } from 'vitest';
import { createGuide } from './guide.js';
import { createContactsStore } from './contacts-store.js';
import { createFieldsClient } from './fields-client.js';

const E = (id, field, owner, label = '', party = null, extra = {}) => ({ id, field, owner, label, party, confidence: 0.9, question: '', ...extra });
const entries = () => [
  E('n', 'name', 'other_party', 'Huésped principal (nombre y apellidos)', 'huésped'),
  E('d', 'dni', 'other_party', 'Documento identificativo', 'huésped'),
  E('i', 'checkin', 'booking', 'Entrada'),
  E('o', 'checkout', 'booking', 'Salida'),
  E('ni', 'nights', 'booking', 'Número de noches'),
  E('p', 'price', 'booking', 'Precio por noche (€)'),
  E('t', 'total', 'booking', 'Precio total de la estancia (€)'),
];

function setup(extra = {}) {
  const asked = [];
  const said = [];
  const applied = {};
  const remembered = [];
  const host = {
    ask: vi.fn((text, buttons) => asked.push({ text, buttons })),
    say: vi.fn(text => said.push(text)),
    apply: vi.fn(values => Object.assign(applied, values)),
    remember: vi.fn((contact, template) => remembered.push({ contact, template })),
    today: () => new Date(2026, 11, 16),
    ...extra,
  };
  return { guide: createGuide(host), host, asked, said, applied, remembered, last: () => asked.at(-1) };
}

describe('guided questions', () => {
  test('a blank the document got since the start (the date asked after the details) is not asked again', async () => {
    const doc = {};
    const { guide, asked, applied } = setup({ values: () => ({ ...doc }) });
    const list = [E('r', 'name', 'other_party', 'Nombre del representante', 'representante'), E('f1', 'date', 'doc', 'a ____'), E('f2', 'date', 'doc', 'de ____')];
    guide.start({ entries: list });
    expect(asked.at(-1).text).toMatch(/representante/);
    Object.assign(doc, { f1: '17', f2: 'diciembre' }); // «¿Pongo la fecha de hoy?» answered meanwhile
    await guide.take('Pablo Ferrer Gómez');
    expect(asked.map(a => a.text).filter(t => /fecha/i.test(t))).toEqual([]);
    expect(applied).toEqual({ r: 'Pablo Ferrer Gómez' });
    expect(guide.active()).toBe(false);
  });

  test('asks one short question at a time, fills each answer at once with the derived fields, and saves the contact', async () => {
    const { guide, asked, applied, said, remembered, last } = setup();
    expect(guide.start({ entries: entries() })).toBe(true);
    expect(last().text).toBe('¿Quién es el huésped? (nombre y DNI)');
    expect(last().buttons.map(b => b.label)).toEqual(['Saltar', 'Parar']);
    expect(await guide.take('Ana López, 12345678Z')).toBe(true);
    expect(applied).toEqual({ n: 'Ana López', d: '12345678Z' });
    expect(last().text).toBe('¿Fechas de entrada y salida?');
    await guide.take('del 23 al 27 de diciembre');
    expect(applied).toMatchObject({ i: '23/12/2026', o: '27/12/2026', ni: '4' });
    expect(last().text).toBe('¿Precio por noche?');
    await guide.take('90 € la noche');
    expect(applied).toMatchObject({ p: '90,00', t: '360,00' });
    expect(guide.active()).toBe(false);
    expect(said.at(-1)).toBe('Rellenado. Ana López queda en Contactos.');
    expect(remembered).toEqual([{ contact: { name: 'Ana López', dni: '12345678Z' }, template: { price: '90,00' } }]);
    expect(asked).toHaveLength(3);
  });

  test('one answer in one go fills everything it says', async () => {
    const { guide, applied, said } = setup();
    guide.start({ entries: entries() });
    await guide.take('es para Ana López, 12345678Z, del 23 al 27 de diciembre a 90 la noche');
    expect(applied).toEqual({ n: 'Ana López', d: '12345678Z', i: '23/12/2026', o: '27/12/2026', ni: '4', p: '90,00', t: '360,00' });
    expect(said.at(-1)).toMatch(/^Rellenado/);
  });

  test('Saltar skips a question, Parar stops, and the box takes nothing after that', async () => {
    const { guide, last, said } = setup();
    guide.start({ entries: entries() });
    await guide.take('saltar');
    expect(last().text).toBe('¿Fechas de entrada y salida?');
    last().buttons.find(b => b.label === 'Parar').fn();
    expect(said.at(-1)).toBe('Vale, lo dejo aquí.');
    expect(await guide.take('Ana López')).toBe(false);
  });

  test('an answer the rules cannot read goes to the API; nothing found asks again', async () => {
    const answer = vi.fn(async () => ({ ok: true, values: { n: 'Ana López', d: 'bad', p: 'Ana' } }));
    const { guide, applied, last } = setup({ answer });
    guide.start({ entries: entries() });
    await guide.take('la de siempre, la de Bilbao');
    expect(answer).toHaveBeenCalledTimes(1);
    expect(answer.mock.calls[0][1].map(f => f.id)).toEqual(['n', 'd', 'i', 'o', 'p']);
    expect(applied).toEqual({ n: 'Ana López' });
    const failing = setup({ answer: async () => ({ ok: false }) });
    failing.guide.start({ entries: entries() });
    await failing.guide.take('mmm');
    expect(failing.last().text).toBe('No lo he entendido. ¿Quién es el huésped? (nombre y DNI)');
    expect(last().text).toBe('¿DNI del huésped?');
  });

  test('a saved contact is offered first; «sí» or «rellénalo para Juan» fills from it', async () => {
    const contacts = [{ id: '1', name: 'Ana López', dni: '12345678Z', savedAt: 2 }, { id: '2', name: 'Juan Pérez', dni: 'X1234567L', savedAt: 1 }];
    const { guide, last, applied } = setup();
    guide.start({ entries: entries(), contacts });
    expect(last().text).toBe('¿Es para Ana López?');
    expect(last().buttons.map(b => b.label)).toEqual(['Sí', 'Juan Pérez', 'Otra persona', 'Parar']);
    await guide.take('rellénalo para Juan');
    expect(applied).toEqual({ n: 'Juan Pérez', d: 'X1234567L' });
    expect(last().text).toBe('¿Fechas de entrada y salida?');
    const yes = setup();
    yes.guide.start({ entries: entries(), contacts });
    await yes.guide.take('sí');
    expect(yes.applied).toEqual({ n: 'Ana López', d: '12345678Z' });
  });

  test('the side question comes first when the map does not know whose spots are the person\'s', async () => {
    const onSide = vi.fn(() => entries().slice(2));
    const { guide, last } = setup();
    guide.start({ entries: entries(), roles: ['titular', 'huésped'], onSide });
    expect(last().text).toBe('¿Eres el titular o el huésped?');
    await guide.take('soy el titular');
    expect(onSide).toHaveBeenCalledWith('titular');
    expect(last().text).toBe('¿Fechas de entrada y salida?');
  });

  test('a template\'s price is filled before asking', () => {
    const { guide, applied, asked } = setup();
    guide.start({ entries: entries(), template: { price: '90,00' } });
    expect(applied).toEqual({ p: '90,00' });
    expect(asked.map(a => a.text)).toEqual(['¿Quién es el huésped? (nombre y DNI)']);
  });
});

describe('the guide and the ask box', () => {
  test('a question or a request while a question waits goes to the ask box; the question is shown once more after it', async () => {
    const { guide, last, asked, applied } = setup();
    guide.start({ entries: entries() });
    for (const text of ['rellénalo', '¿Y quiénes son las partes del contrato?', 'quién firma esto', 'resume el documento', 'y el precio total?']) {
      expect(await guide.take(text), text).toBe(false);
    }
    expect(applied).toEqual({});
    expect(guide.active()).toBe(true);
    expect(guide.reask()).toBe(true);
    expect(last()).toMatchObject({ text: '¿Quién es el huésped? (nombre y DNI)' });
    expect(asked.at(-1).buttons.map(b => b.label)).toEqual(['Saltar', 'Parar']);
    expect(guide.reask()).toBe(false); // once only
    expect(await guide.take('Ana López, 12345678Z')).toBe(true);
    expect(applied).toEqual({ n: 'Ana López', d: '12345678Z' });
  });

  test('while the side question waits, a message that names no side goes to the ask box instead of the side question again', async () => {
    const { guide, asked } = setup();
    guide.start({ entries: entries(), roles: ['titular', 'huesped'], onSide: () => entries() });
    expect(asked.map(a => a.text)).toEqual(['¿Eres el titular o el huésped?']);
    expect(asked[0].buttons.map(b => b.label)).toEqual(['Titular', 'Huésped', 'Parar']);
    expect(await guide.take('¿De qué trata el documento?')).toBe(false);
    expect(await guide.take('hola, gracias')).toBe(false);
    expect(asked).toHaveLength(1);
  });

  test('the end of the guide is told to the host: done or stopped, so the document keeps it', async () => {
    const ended = vi.fn();
    const stopped = setup({ ended });
    stopped.guide.start({ entries: entries() });
    stopped.guide.stop();
    expect(ended).toHaveBeenLastCalledWith('stopped');
    const done = setup({ ended });
    done.guide.start({ entries: entries().slice(0, 2) });
    await done.guide.take('Ana López, 12345678Z');
    expect(ended).toHaveBeenLastCalledWith('done');
    const reset = setup({ ended: vi.fn() });
    reset.guide.start({ entries: entries() });
    reset.guide.reset();
    expect(reset.guide.active()).toBe(false);
  });
});

describe('contacts in this browser', () => {
  test('saved in IndexedDB, updated by DNI, listed latest first and cleared by Olvidar', async () => {
    let now = 1;
    const store = createContactsStore({ idb: indexedDB, now: () => ++now });
    await store.saveContact({ name: 'Ana López', dni: '12345678Z' });
    await store.saveContact({ name: 'Juan Pérez' });
    await store.saveContact({ name: 'Ana López', dni: '12345678z', email: 'ana@example.com' });
    const again = createContactsStore({ idb: indexedDB });
    expect((await again.contacts()).map(c => [c.name, c.email])).toEqual([['Ana López', 'ana@example.com'], ['Juan Pérez', undefined]]);
    await again.saveTemplate('h1', { price: '90,00' });
    await again.saveMap('h1', 1, { spots: [] });
    expect(await again.template('h1')).toEqual({ price: '90,00' });
    expect(await again.map('h1', 1)).toEqual({ spots: [] });
    expect(await again.map('h1', 2)).toBeNull();
    await again.forget();
    expect(await store.contacts()).toEqual([]);
    expect(await store.template('h1')).toBeNull();
  });

  test('without IndexedDB they last for the visit', async () => {
    const store = createContactsStore({ idb: undefined });
    await store.saveContact({ name: 'Ana López' });
    expect((await store.contacts()).map(c => c.name)).toEqual(['Ana López']);
    expect(await store.saveContact({ email: 'x@y.z' })).toBeNull();
  });
});

describe('fields client', () => {
  const ok = body => ({ status: 200, json: async () => body });
  test('posts the map request and reads the map; failures are results', async () => {
    const fetch = vi.fn(async () => ok({ map: { parties: [], me: null, spots: [{ id: 'a' }] }, model: 'claude-sonnet-5-5' }));
    const client = createFieldsClient({ baseUrl: 'http://api/', fetch, clientId: () => 'c1' });
    const result = await client.map({ pageCount: 1, pages: [], spots: [{ id: 'a' }] });
    expect(result).toEqual({ ok: true, map: { parties: [], me: null, spots: [{ id: 'a' }] }, model: 'claude-sonnet-5-5' });
    expect(fetch.mock.calls[0][0]).toBe('http://api/api/fields/map');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ page_count: 1, pages: [], spots: [{ id: 'a' }] });
    expect(fetch.mock.calls[0][1].headers['X-Client-Id']).toBe('c1');
    const limited = createFieldsClient({ baseUrl: 'x', fetch: async () => ({ status: 429, json: async () => ({ error: 'limit_reached' }) }), clientId: () => 'c' });
    expect(await limited.map({ pageCount: 1, pages: [], spots: [] })).toEqual({ ok: false, reason: 'limited' });
    const down = createFieldsClient({ baseUrl: 'x', fetch: async () => { throw new Error('down'); }, clientId: () => 'c' });
    expect(await down.answer({ answer: 'x', fields: [] })).toEqual({ ok: false, reason: 'unavailable' });
  });

  test('reads the values of an answer', async () => {
    const client = createFieldsClient({ baseUrl: 'x', fetch: async () => ok({ values: [{ id: 'a', value: '1' }, { id: 2 }] }), clientId: () => 'c' });
    expect(await client.answer({ answer: 'x', fields: [{ id: 'a' }] })).toEqual({ ok: true, values: { a: '1' }, model: null });
  });
});

describe('a contract between a studio and its client', () => {
  const studio = () => [
    E('day', 'date', 'booking', 'En Móstoles, a ____', null, { question: '¿Día de la firma del contrato?', part: 'day', sep: 'de', run: '0:704' }),
    E('mon', 'date', 'booking', 'de ______________', null, { question: '¿Mes de la firma del contrato?', part: 'month', sep: 'de', run: '0:704' }),
    E('yr', 'date', 'booking', 'de 20___', null, { part: 'year', sep: 'de', century: true, run: '0:704' }),
    E('rep', 'dni', 'other_party', 'Actúa en su nombre D./Dña. ____, con DNI ____', 'el estudio', { question: '¿DNI de quien actúa en nombre del estudio?' }),
  ];

  test('the side question and the next one have one article each, and the studio\'s signer is asked as such', async () => {
    const { guide, asked, last } = setup();
    guide.start({ entries: studio(), roles: ['el estudio', 'la clienta'] });
    expect(last().text).toBe('¿Eres el estudio o la clienta?');
    expect(last().buttons.map(b => b.label)).toEqual(['Estudio', 'Clienta', 'Parar']);
    last().buttons[1].fn();
    expect(asked.at(-1).text).toBe('¿Fecha de la firma del contrato?');
    await guide.take('hoy');
    expect(last().text).toBe('¿DNI de quien firma por el estudio?');
  });

  test('«hoy» fills the day, the month and the two digits after «20» at once, never the word or a whole date in one blank', async () => {
    const { guide, applied } = setup();
    guide.start({ entries: studio() });
    await guide.take('hoy');
    expect(applied).toEqual({ day: '16', mon: 'diciembre', yr: '26' });
  });

  test('a date in words fills its parts too', async () => {
    const { guide, applied } = setup();
    guide.start({ entries: studio() });
    await guide.take('el 20 de diciembre de 2026');
    expect(applied).toEqual({ day: '20', mon: 'diciembre', yr: '26' });
  });
});
