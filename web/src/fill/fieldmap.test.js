import { describe, expect, test } from 'vitest';
import {
  defaultQuestion, firstOfTwins, fitForMap, MAX_MAP_SPOTS,
  contactFrom, contactIn, derive, hidesData, fieldOfLabel, fillFromContact, fillFromTemplate, findDates, findName, fits, mapSpots, maskText, mergeMap, needsSide,
  nextQuestion, parseAnswer, pendingEntries, rulesMap, sideQuestion, spreadAnswer, stableMap, templateFrom, textHash, withSide,
} from './fieldmap.js';

const today = new Date(2026, 11, 16);
const E = (id, field, owner, label = '', party = null, extra = {}) => ({ id, field, owner, label, party, confidence: 0.9, question: '', ...extra });
/* A fictitious short-stay booking sheet, with the structure of a real one: the guest's cells and the booking's. */
const booking = () => [
  E('n', 'name', 'other_party', 'Huésped principal (nombre y apellidos)', 'huésped'),
  E('d', 'dni', 'other_party', 'Documento identificativo (DNI / NIE / pasaporte)', 'huésped'),
  E('a', 'address', 'other_party', 'Domicilio habitual y procedencia', 'huésped'),
  E('e', 'email', 'other_party', 'Correo electrónico', 'huésped'),
  E('ph', 'phone', 'other_party', 'Teléfono', 'huésped'),
  E('c', 'count', 'booking', 'Número total de huéspedes adultos y menores (xA + xM = xT)'),
  E('i', 'checkin', 'booking', 'Entrada (dd / mm / aaaa a partir de las xx:xx h)'),
  E('o', 'checkout', 'booking', 'Salida (dd / mm / aaaa antes de las xx:xx h)'),
  E('ni', 'nights', 'booking', 'Número de noches'),
  E('p', 'price', 'booking', 'Precio por noche (€)'),
  E('t', 'total', 'booking', 'Precio total de la estancia (€)'),
  E('s', 'supplement', 'booking', 'Suplementos pactados'),
  E('f', 'total', 'booking', 'Importe total final (€)'),
  E('dl', 'date', 'booking', 'Fecha límite para recibir el pago (dd / mm / aaaa)'),
  E('late', 'supplement', 'booking', 'Llegada entre 21:00 y 24:00 h (suplemento pactado de 15,00 €)'),
  E('dep', 'deposit', 'booking', 'Depósito de daños (€)'),
];

describe('answers', () => {
  test('an amount written with a thousands point, as in Spain, is read («5.445 €», «5.445,00 €»)', () => {
    const invoice = [E('t', 'total', 'doc', 'Importe total')];
    for (const answer of ['5.445 €', '5.445,00 €', '5445 €', '1.200.000 euros']) {
      expect(parseAnswer(answer, invoice, { today, current: ['t'] }).values.t).toBe(answer.startsWith('1.200') ? '1200000,00' : '5445,00');
    }
    expect(fits('total', '5.445,00')).toBe(true);
    expect(fits('total', '5.44.5')).toBe(false);
  });

  test('one natural answer fills the guest, the dates and the price', () => {
    const { values } = parseAnswer('es para Ana López, 12345678Z, del 23 al 27 de diciembre a 90 la noche', booking(), { today });
    expect(values).toEqual({ n: 'Ana López', d: '12345678Z', i: '23/12/2026', o: '27/12/2026', p: '90,00' });
  });

  test('dates: «del 23 al 27 de diciembre» and across the new year', () => {
    expect(findDates('del 23 al 27 de diciembre', today).map(d => d.value)).toEqual(['23/12/2026', '27/12/2026']);
    expect(findDates('del 30 de diciembre al 2 de enero', today).map(d => d.value)).toEqual(['30/12/2026', '02/01/2027']);
    expect(findDates('23/12 - 27/12/2027', today).map(d => d.value)).toEqual(['23/12/2026', '27/12/2027']);
    // a day already gone this year is next year's
    expect(findDates('el 3 de marzo', today).map(d => d.value)).toEqual(['03/03/2027']);
  });

  test('entry and exit with their hours, as the labels ask for them', () => {
    const { values } = parseAnswer('entrada el 23 de diciembre a partir de las 16:00 y salida el 27 antes de las 11', booking(), { today });
    expect(values.i).toBe('23/12/2026 a partir de las 16:00 h');
    expect(values.o).toBe('27/12/2026 antes de las 11:00 h');
  });

  test('name and DNI with a comma; a wrong DNI letter is not taken', () => {
    expect(parseAnswer('Ana López, 12345678Z', booking(), { today }).values).toEqual({ n: 'Ana López', d: '12345678Z' });
    expect(parseAnswer('Ana López, 12345678A', booking(), { today }).values).toEqual({ n: 'Ana López' });
    expect(findName('para ana lópez garcía, dni')).toBe('Ana López García');
    expect(findName('Laura Martínez de la Fuente')).toBe('Laura Martínez de la Fuente');
    expect(findName('es Juan')).toBeNull();
  });

  test('price, deposit, people and contact details', () => {
    expect(parseAnswer('90 € la noche', booking(), { today }).values).toEqual({ p: '90,00' });
    expect(parseAnswer('fianza 200', booking(), { today }).values).toEqual({ dep: '200,00' });
    expect(parseAnswer('somos 2 adultos y 1 niño', booking(), { today }).values).toEqual({ c: '2A + 1M = 3T' });
    expect(parseAnswer('ana@example.com y 600 111 222', booking(), { today }).values).toEqual({ e: 'ana@example.com', ph: '600 111 222' });
    expect(parseAnswer('Calle Mayor 10, 28013 Madrid', booking(), { today, current: ['a'] }).values).toEqual({ a: 'Calle Mayor 10, 28013 Madrid' });
  });

  test('a bare number or a yes only answers the question asked', () => {
    expect(parseAnswer('120', booking(), { today, current: ['p'] }).values).toEqual({ p: '120,00' });
    expect(parseAnswer('120', booking(), { today, current: ['dep'] }).values).toEqual({ dep: '120,00' });
    expect(parseAnswer('120', booking(), { today }).values).toEqual({});
    expect(parseAnswer('sí', booking(), { today, current: ['late'] }).values).toEqual({ late: 'Sí' });
  });

  test('free text goes whole into the block asked', () => {
    const entries = [E('why', 'text', 'booking', 'Causa concreta del desplazamiento temporal')];
    expect(parseAnswer('trabajo de temporada en la estación', entries, { today, current: ['why'] }).values).toEqual({ why: 'Trabajo de temporada en la estación' });
  });

  test('a value never goes into a spot of another type', () => {
    expect(fits('price', 'Ana López')).toBe(false);
    expect(fits('checkin', '23 de diciembre')).toBe(false);
    expect(fits('name', '12345678Z')).toBe(false);
    expect(fits('email', '600111222')).toBe(false);
    expect(fits('name', '{{person_1}}')).toBe(false);
  });
});

describe('derived fields', () => {
  test('nights from the dates, the stay from nights × price and the final total with the supplements', () => {
    const values = { i: '23/12/2026 a partir de las 16:00 h', o: '27/12/2026', p: '90,00', s: 'Cuna: 10 €', late: 'Sí' };
    expect(derive(booking(), values)).toEqual({ ni: '4', t: '360,00', f: '385,00' });
  });

  test('without supplements the final total is the stay', () => {
    expect(derive(booking(), { i: '23/12/2026', o: '25/12/2026', p: '100' })).toEqual({ ni: '2', t: '200,00', f: '200,00' });
  });

  test('nothing is computed without what it comes from, and a value already there stays', () => {
    expect(derive(booking(), { p: '90,00' })).toEqual({});
    expect(derive(booking(), { i: '23/12/2026', o: '27/12/2026', ni: '5' })).toEqual({});
  });
});

describe('questions', () => {
  test('a combined question names each detail once, and one answer fills every entry of the same detail', () => {
    const entries = [
      E('a1', 'address', 'other_party', 'Domicilio habitual', 'arrendatario'),
      E('e', 'email', 'other_party', 'Email', 'arrendatario'),
      E('a2', 'address', 'other_party', 'Domicilio habitual de cada ocupante', 'arrendatario'),
    ];
    const q = nextQuestion(entries, {});
    expect(q.text).toBe('¿Domicilio y correo del arrendatario?');
    const values = { a1: 'Calle Mayor 10, 28013 Madrid', e: 'ana@example.com' };
    expect(spreadAnswer(entries, q.ids, values)).toEqual({ a2: 'Calle Mayor 10, 28013 Madrid' });
    expect(nextQuestion(entries, { ...values, a2: values.a1 })).toBeNull();
  });

  test('roles keep their accent and the map comes out the same whatever order the model lists the parties in', () => {
    const spots = [E('n', 'name', 'other_party', 'Nombre', 'huesped'), E('t', 'name', 'other_party', 'Titular', 'titular')];
    const one = stableMap({ parties: [{ role: 'Titular', printed: true }, { role: 'huesped', printed: false }], me: null, spots });
    const two = stableMap({ parties: [{ role: 'huésped', printed: false }, { role: 'titular', printed: true }, { role: 'titular', printed: true }], me: null, spots });
    expect(one.parties.map(p => p.role)).toEqual(['huésped', 'titular']);
    expect(two).toEqual(one);
    expect(one.spots[0].party).toBe('huésped');
    expect(nextQuestion(one.spots, {}).text).toBe('¿Quién es el huésped?');
    expect(sideQuestion(['titular', 'huesped'])).toBe('¿Eres el titular o el huésped?');
  });

  test('one at a time: who, contact, people, dates, price; nights and totals are not asked', () => {
    const entries = booking();
    const values = {};
    const asked = [];
    for (let q = nextQuestion(entries, values); q; q = nextQuestion(entries, values)) {
      asked.push(q.text);
      q.ids.forEach(id => { values[id] = 'x'; });
    }
    expect(asked).toEqual([
      '¿Quién es el huésped? (nombre y DNI)',
      '¿Domicilio, correo y teléfono del huésped?',
      '¿Cuántas personas? (adultos y menores)',
      '¿Fechas de entrada y salida?',
      '¿Precio por noche?',
      '¿Suplementos?',
      '¿Qué fecha?',
      '¿Suplementos?',
      '¿Depósito?',
    ]);
  });

  test('a skipped question is not asked again, and the map\'s question is used', () => {
    const entries = [E('why', 'text', 'booking', 'Causa', null, { question: '¿Por qué viene?' })];
    expect(nextQuestion(entries, {}).text).toBe('¿Por qué viene?');
    expect(nextQuestion(entries, {}, new Set(['why']))).toBeNull();
  });

  test('the person\'s own spots are asked only when the map was not sure', () => {
    const entries = [E('m', 'name', 'me', 'Nombre'), E('u', 'name', 'me', 'Nombre', null, { confidence: 0.3 })];
    expect(pendingEntries(entries, {}).map(e => e.id)).toEqual(['u']);
  });

  test('the side question', () => {
    expect(sideQuestion(['titular', 'huésped'])).toBe('¿Eres el titular o el huésped?');
    expect(sideQuestion(['arrendador', 'arrendataria'])).toBe('¿Eres el arrendador o la arrendataria?');
  });
});

describe('the map', () => {
  const spots = [
    { id: 'p1:cell::400:610', label: 'Huésped principal (nombre y apellidos)', heading: '2. FICHA PARTICULAR DE LA RESERVA', kind: 'cell' },
    { id: 'p1:cell::400:590', label: 'Correo electrónico', heading: '2. FICHA PARTICULAR DE LA RESERVA', kind: 'cell' },
    { id: 'p1:cell::400:570', label: 'Precio por noche (€)', heading: '2. FICHA PARTICULAR DE LA RESERVA', kind: 'cell' },
    { id: 'p1:cell::400:550', label: 'N.º Registro de Turismo de Andalucía (RTA)', heading: '1. DATOS', kind: 'cell' },
    { id: 'p2:gap:x:1:2', label: 'Nombre', heading: '', kind: 'gap' },
  ];

  test('rules: a label that names a party is theirs, prices are the booking\'s, a register number is skipped, a detail label is mine', () => {
    const map = rulesMap(spots, new Map([['p1:cell::400:590', 'email'], ['p2:gap:x:1:2', 'name']]));
    expect(map.spots.map(s => [s.owner, s.field])).toEqual([
      ['other_party', 'name'], ['me', 'email'], ['booking', 'price'], ['skip', 'text'], ['me', 'name'],
    ]);
    expect(map.spots[0].party).toBe('huésped'); // the role as Spanish writes it, with its accent
    // a keyed detail stays the person's even next to a party's word
    expect(rulesMap(spots, new Map([['p1:cell::400:610', 'name']])).spots[0]).toMatchObject({ owner: 'me', field: 'name' });
    // without a key, a detail in the section of a party is that party's
    expect(rulesMap(spots).spots[1]).toMatchObject({ owner: 'other_party', party: 'huésped' });
  });

  test('labels name their field', () => {
    expect(fieldOfLabel('Entrada (dd / mm / aaaa a partir de las xx:xx h)')).toBe('checkin');
    expect(fieldOfLabel('Importe total final (€)')).toBe('total');
    expect(fieldOfLabel('Depósito de daños (€)')).toBe('deposit');
    expect(fieldOfLabel('Documento identificativo (DNI / NIE / pasaporte)')).toBe('dni');
    expect(fieldOfLabel('Causa concreta del desplazamiento temporal')).toBe('text');
  });

  test('the AI map wins, except a detail its label clearly names otherwise', () => {
    const rules = rulesMap(spots);
    const ai = { parties: [{ role: 'titular', printed: true }, { role: 'huésped', printed: false }], me: null, spots: [
      { id: 'p1:cell::400:590', owner: 'other_party', party: 'huésped', field: 'phone', question: '', formula: null, confidence: 0.9 },
    ] };
    const merged = mergeMap(ai, rules);
    expect(merged.spots[1].field).toBe('email');
    expect(merged.spots[1].confidence).toBe(0.5);
    expect(merged.parties).toHaveLength(2);
  });

  test('the side turns the party\'s spots into the person\'s', () => {
    const map = { parties: [{ role: 'arrendador', printed: true }, { role: 'arrendatario', printed: false }], me: null, spots: [
      { id: 'a', owner: 'other_party', party: 'arrendatario', field: 'name', confidence: 0.9 },
      { id: 'b', owner: 'booking', party: null, field: 'text', confidence: 0.9 },
    ] };
    expect(needsSide(map)).toBe(true);
    expect(withSide(map, 'arrendatario').spots.map(s => s.owner)).toEqual(['me', 'booking']);
    expect(withSide(map, 'arrendador').spots.map(s => s.owner)).toEqual(['other_party', 'booking']);
  });

  test('spots for the map: blanks by their id and page; a gap on the row of a cell is left out', () => {
    const items = [{ str: 'Huésped principal', x: 50, y: 610, w: 100, size: 10 }, { str: '2. FICHA PARTICULAR DE LA RESERVA', x: 50, y: 650, w: 200, size: 12 }];
    const cell = { id: 'cell::400:610', kind: 'cell', key: null, label: 'Huésped principal', heading: '', x: 400, y: 605, w: 150, h: 14, base: 609 };
    const gap = { id: 'gap::160:610', kind: 'gap', key: 'name', x: 160, y: 606, w: 100, h: 12, base: 610, size: 10 };
    const other = { id: 'gap::160:400', kind: 'gap', key: 'email', x: 160, y: 396, w: 100, h: 12, base: 400, size: 10 };
    const { spots: out, lookup } = mapSpots([{ n: 2, items, spots: [gap, other], blanks: [cell] }]);
    expect(out.map(s => s.id)).toEqual(['p2:cell::400:610', 'p2:gap::160:400']);
    expect(out[0].heading).toBe('2. FICHA PARTICULAR DE LA RESERVA');
    expect(out[1].label).toBe('Correo');
    expect(lookup['p2:cell::400:610'].spot).toBe(cell);
  });

  test('the person\'s details are masked before the map reads them; the hash is stable', () => {
    expect(maskText('Arrendador: Ana  López, 12345678Z', { name: 'Ana López', dni: '12345678Z' })).toBe('Arrendador: {{name}}, {{dni}}');
    expect(hidesData('Titular: Ana López', { name: 'Ana López' })).toBe(true);
    expect(hidesData('con DNI 11111111H, en adelante')).toBe(true);
    expect(hidesData('Teléfono: 611 222 333.')).toBe(true);
    expect(hidesData('Precio por noche (€)')).toBe(false);
    expect(hidesData('En Cercedilla, a 15/10/2026')).toBe(false);
    expect(textHash('a')).toBe(textHash('a'));
    expect(textHash('a')).not.toBe(textHash('b'));
  });
});

describe('contacts and templates', () => {
  const contacts = [
    { id: 'dni:1', name: 'Ana López', dni: '12345678Z', email: 'ana@example.com', savedAt: 2 },
    { id: 'dni:2', name: 'Ana Ruiz', dni: '00000000T', savedAt: 1 },
    { id: 'dni:3', name: 'Juan Pérez', dni: 'X1234567L', savedAt: 3 },
  ];

  test('«rellénalo para Ana López» and «para Juan» find the contact; a bare «Ana» picks the latest Ana', () => {
    expect(contactIn('rellénalo para Ana López', contacts).id).toBe('dni:1');
    expect(contactIn('es para Juan', contacts).id).toBe('dni:3');
    expect(contactIn('Ana', contacts).id).toBe('dni:1');
    expect(contactIn('para Pedro', contacts)).toBeNull();
  });

  test('a contact from the guest\'s values, and back into the next document', () => {
    const values = { n: 'Ana López', d: '12345678Z', e: 'ana@example.com', p: '90,00' };
    const contact = contactFrom(booking(), values);
    expect(contact).toEqual({ name: 'Ana López', dni: '12345678Z', email: 'ana@example.com' });
    expect(fillFromContact(booking(), contact)).toEqual({ n: 'Ana López', d: '12345678Z', e: 'ana@example.com' });
  });

  test('price per night and deposit repeat per template', () => {
    const saved = templateFrom(booking(), { p: '90,00', dep: '200,00', n: 'Ana' });
    expect(saved).toEqual({ price: '90,00', deposit: '200,00' });
    expect(fillFromTemplate(booking(), saved, { p: '95,00' })).toEqual({ dep: '200,00' });
  });
});

describe('party wording', () => {
  test('«otra parte» takes «la»: «¿IBAN de la otra parte?», never «del otra parte»', async () => {
    const { nextQuestion } = await import('./fieldmap.js');
    const entries = [{ id: 'i', owner: 'other_party', party: 'otra parte', field: 'iban', label: 'IBAN' }];
    expect(nextQuestion(entries, {}, new Set()).text).toBe('¿IBAN de la otra parte?');
  });
});

describe('iban answers', () => {
  test('an IBAN answer fills the IBAN asked, in groups or all together, and is never read as a phone', () => {
    const e = [{ id: 'i', owner: 'other_party', party: 'otra parte', field: 'iban', label: 'IBAN' }, { id: 'p', owner: 'other_party', party: 'otra parte', field: 'phone', label: 'Teléfono' }];
    expect(parseAnswer('ES91 2100 0418 4502 0005 1332', e, { current: ['i'] }).values).toEqual({ i: 'ES91 2100 0418 4502 0005 1332' });
    expect(parseAnswer('es9121000418450200051332', e, { current: ['i'] }).values).toEqual({ i: 'ES9121000418450200051332' });
  });
});

/* A W-9 and a 20-page contract were refused whole («El documento es demasiado largo»). */
describe('fitForMap', () => {
  const line = (y, n = 120) => ({ y, text: 'x'.repeat(n) });
  const spot = (page, y, i = 0) => ({ id: `p${page}:s${i}`, page, kind: 'gap', label: 'Nombre', heading: '', x: 60, y, w: 100, h: 12 });

  test('a document that fits goes as it is', () => {
    const pages = [{ page: 1, lines: [line(700), line(680)] }];
    const spots = [spot(1, 690)];
    expect(fitForMap(pages, spots)).toEqual({ pages, spots });
  });

  test('a long document keeps the lines nearest its spots, in their order, under the limit', () => {
    const pages = Array.from({ length: 6 }, (_, i) => ({ page: i + 1, lines: Array.from({ length: 60 }, (_, k) => line(780 - k * 12)) }));
    const spots = [spot(2, 300), spot(5, 600)];
    const { pages: sent } = fitForMap(pages, spots);
    const chars = sent.flatMap(p => p.lines).reduce((n, l) => n + l.text.length + 10, 0) + 2 * 206;
    expect(chars).toBeLessThanOrEqual(21000);
    const kept = p => sent[p - 1].lines.map(l => l.y);
    expect(kept(2)).toContain(300);
    expect(kept(5)).toContain(600);
    expect(kept(2)).toEqual([...kept(2)].sort((a, b) => b - a));
    expect(kept(1).length).toBeLessThan(kept(2).length);
  });

  test('no more than 150 spots go', () => {
    const spots = Array.from({ length: 200 }, (_, i) => spot(1, 700 - i, i));
    expect(fitForMap([{ page: 1, lines: [] }], spots).spots).toHaveLength(MAX_MAP_SPOTS);
  });
});

/* Real contracts asked «¿Distribuidos en?» and «¿Fecha de la fecha del contrato?» (22 Dec). */
describe('questions of blanks inside a sentence', () => {
  test('the words before a blank are asked with the blank after them', () => {
    expect(defaultQuestion({ field: 'text', label: 'distribuidos en' })).toBe('¿Qué va en «distribuidos en …»?');
    expect(defaultQuestion({ field: 'text', label: 'De la tesis doctoral titulada' })).toBe('¿Qué va en «De la tesis doctoral titulada …»?');
  });

  test('a label of its own is still its own question', () => {
    expect(defaultQuestion({ field: 'text', label: 'Matrícula:' })).toBe('¿Matrícula?');
    expect(defaultQuestion({ field: 'text', label: 'Social security number' })).toBe('¿Social security number?');
  });

  test('the parts of a date are asked as one date, without «fecha» twice', () => {
    const parts = ['day', 'month', 'year'].map((part, i) => E(`d${i}`, 'date', 'me', 'fecha del contrato', null, { part, run: '0:700', question: '¿Año de la fecha del contrato?', confidence: 0.5 }));
    expect(nextQuestion(parts, {}).text).toBe('¿Fecha del contrato?');
  });
});

/* A lease asked «¿Precio por noche?» for its monthly rent (22 Dec). */
test('a price that is not a night\'s is asked with the map\'s words', () => {
  expect(nextQuestion([E('p', 'price', 'other_party', 'renta mensual', null, { question: '¿Renta mensual?' })], {}).text).toBe('¿Renta mensual?');
  expect(nextQuestion([E('p', 'price', 'other_party', 'renta', null)], {}).text).toBe('¿Precio?');
  expect(nextQuestion([E('p', 'price', 'booking', 'precio por noche', null, { question: '¿Cuánto por noche?' })], {}).text).toBe('¿Precio por noche?');
});

/* The Gibobs arras (22 Dec): two buyers in a row, and the person's details went into both. */
describe('a party written twice in a row', () => {
  const set = (n, y) => [E(`n${n}`, 'name', 'me', 'D./D.ª'), E(`d${n}`, 'dni', 'me', 'DNI/NIE'), E(`a${n}`, 'address', 'me', 'domicilio'), E(`e${n}`, 'email', 'me', 'correo')]
    .map((e, i) => [e, { page: 2, y: y - [0, 0, 16, 32][i] }]);
  const build = (...sets) => {
    const pairs = sets.flat();
    return { entries: pairs.map(([e]) => e), places: Object.fromEntries(pairs.map(([e, p]) => [e.id, p])) };
  };

  test('the second set close below the first is left blank', () => {
    const { entries, places } = build(set(1, 524), set(2, 471));
    const owners = Object.fromEntries(firstOfTwins(entries, places).map(e => [e.id, e.owner]));
    expect(owners).toEqual({ n1: 'me', d1: 'me', a1: 'me', e1: 'me', n2: 'skip', d2: 'skip', a2: 'skip', e2: 'skip' });
  });

  test('a set far below (a signature block) is the person\'s again', () => {
    const { entries, places } = build(set(1, 700), set(2, 150));
    expect(firstOfTwins(entries, places).every(e => e.owner === 'me')).toBe(true);
  });

  test('two sellers in a row: the second is not the first again, and a buyer below is not a twin of a seller', () => {
    const as = (pairs, party) => pairs.map(([e, p]) => [{ ...e, id: `${party[0]}${e.id}`, owner: 'other_party', party }, p]);
    const { entries, places } = build(as(set(1, 700), 'vendedora'), as(set(2, 647), 'vendedora'), as(set(3, 594), 'compradora'));
    const owners = firstOfTwins(entries, places).map(e => e.owner);
    expect(owners).toEqual([...Array(4).fill('other_party'), ...Array(4).fill('skip'), ...Array(4).fill('other_party')]);
  });

  /* The UK tenancy (22 Dec): the person's name went in all eight rows of tenants. */
  test('rows of a name and an email, one under another: the person in the first only', () => {
    const rows = [1, 2, 3].flatMap(n => [[E(`n${n}`, 'name', 'me', '[name]'), { page: 2, y: 467 - 31 * n }], [E(`m${n}`, 'email', 'me', '[e-mail address]'), { page: 2, y: 467 - 31 * n }]]);
    const { entries, places } = build(rows);
    expect(firstOfTwins(entries, places).map(e => e.owner)).toEqual(['me', 'me', 'skip', 'skip', 'skip', 'skip']);
  });

  test('withSide applies it when it has the places', () => {
    const map = { me: null, parties: [{ role: 'parte compradora' }, { role: 'parte vendedora' }], spots: build(set(1, 524), set(2, 471)).entries.map(e => ({ ...e, owner: 'other_party', party: 'parte compradora' })) };
    const { places } = build(set(1, 524), set(2, 471));
    expect(withSide(map, 'parte compradora', places).spots.map(e => e.owner)).toEqual(['me', 'me', 'me', 'me', 'skip', 'skip', 'skip', 'skip']);
  });
});

test('the address of what is sold is asked with the map\'s words', () => {
  expect(nextQuestion([E('a', 'address', 'booking', 'Dirección', null, { question: '¿Dirección de la vivienda?' })], {}).text).toBe('¿Dirección de la vivienda?');
});

/* The Mapfre arras asked «¿Depósito?» for three different amounts (22 Dec). */
test('an amount asked more than once is asked with the map\'s words', () => {
  const entries = [E('a', 'deposit', 'booking', 'cantidad A', null, { question: '¿Cantidad A entregada?' }), E('b', 'deposit', 'booking', 'cantidad B', null, { question: '¿Cantidad B entregada hoy?' })];
  expect(nextQuestion(entries, {}).text).toBe('¿Cantidad A entregada?');
  expect(nextQuestion(entries, { a: '750' }).text).toBe('¿Cantidad B entregada hoy?');
  expect(nextQuestion([E('d', 'deposit', 'booking', 'fianza', null, { question: '¿Fianza?' })], {}).text).toBe('¿Depósito?');
});

/* The SEPE contract asked «¿DNI de la empresa?» (22 Dec). */
test('a company is asked its NIF', () => {
  expect(nextQuestion([E('d', 'dni', 'other_party', 'CIF/NIF', 'empresa')], {}).text).toBe('¿NIF de la empresa?');
  expect(nextQuestion([E('n', 'name', 'other_party', 'Razón social', 'empresa'), E('d', 'dni', 'other_party', 'CIF/NIF', 'empresa')], {}).text).toBe('¿Quién es la empresa? (nombre y NIF)');
  expect(nextQuestion([E('d', 'dni', 'other_party', 'DNI', 'arrendador')], {}).text).toBe('¿DNI del arrendador?');
});
