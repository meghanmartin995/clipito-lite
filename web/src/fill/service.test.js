import { describe, expect, test } from 'vitest';
import { readDate, longDate,
  LINE_GAP, MIN_FIELD_SIZE, MIN_FILL_SIZE, ONE_LINE_SIZE, applyEdits, blankSpots, classifyBlank, cleanDetail, detailKey, fillSpots, findMatches, fitFill, fitLines, fitSize, findSpots, linesBox, matchBox, missingKeys, neededKeys, placeOnSheet, realignFills, shifted,
  layLine, lineLayouts, replaceMatches, toMarks, underEdit, updateFills, validId,
} from './service.js';

const item = (str, x, y, w = str.length * 5, size = 10) => ({ str, x, y, w, h: size, size });
const keysOf = spots => spots.map(s => s.key);
const field = (name, y, extra = {}) => ({ name, n: 0, x: 200, y, w: 200, h: 20, kind: 'text', value: '', readOnly: false, ...extra });

describe('gaps next to a label', () => {
  test('every known label gets a gap to its right, in the same line', () => {
    const labels = ['Nombre:', 'Nombre y apellidos', 'Apellidos y nombre:', 'NOMBRE COMPLETO', 'DNI', 'NIE:', 'dni/nie', 'NIF', 'Domicilio', 'Dirección:', 'Correo', 'Correo electrónico:', 'Email', 'Teléfono', 'Móvil:', 'IBAN'];
    const text = labels.map((label, i) => item(label, 50, 700 - i * 20));
    const spots = findSpots({ text });
    expect(spots).toHaveLength(labels.length);
    spots.forEach((s, i) => {
      expect(s.kind).toBe('gap');
      expect(s.base).toBe(700 - i * 20);
      expect(s.x).toBeGreaterThan(50 + labels[i].length * 5);
    });
    expect(new Set(keysOf(spots))).toEqual(new Set(['name', 'dni', 'address', 'email', 'phone', 'iban']));
  });

  test('a label and its underscores in one text: the gap is the underscores', () => {
    const [spot] = findSpots({ text: [item('Nombre: ________', 60, 600, 80)] });
    expect(spot.key).toBe('name');
    expect(spot.x).toBeCloseTo(60 + 8 * 5 + 2);
    expect(spot.x + spot.w).toBeCloseTo(60 + 16 * 5);
  });

  test('a label split in two texts is one label', () => {
    expect(keysOf(findSpots({ text: [item('Correo', 50, 600), item('electrónico:', 82, 600)] }))).toEqual(['email']);
  });

  test('a gap stops at the next text of the line', () => {
    const [spot] = findSpots({ text: [item('Nombre:', 50, 600), item('DNI/NIE:', 300, 600)] });
    expect(spot.x + spot.w).toBeLessThanOrEqual(296);
  });

  test('a label with no room on its line gets the gap below', () => {
    const [spot] = findSpots({ text: [item('Teléfono:', 50, 600), item('algo', 120, 600)], size: { w: 612, h: 792 } });
    expect(spot.key).toBe('phone');
    expect(spot.base).toBeLessThan(600);
    expect(spot.x).toBe(50);
  });

  test('no gap below when something is there', () => {
    const text = [item('Teléfono:', 50, 600), item('algo', 120, 600), item('ocupado', 50, 584, 100)];
    expect(findSpots({ text })).toEqual([]);
  });

  test('only your gaps: a complement that names someone else is skipped', () => {
    const text = ['Nombre del alumno:', 'DNI del cónyuge', 'Domicilio de la empresa', 'Nombre de la empresa'].map((t, i) => item(t, 50, 700 - i * 20));
    expect(findSpots({ text })).toEqual([]);
  });

  test('a complement that says what the detail is for is yours: «IBAN para la tasa»', () => {
    const labels = ['IBAN para la tasa:', 'IBAN para el reembolso', 'Correo para notificaciones:'];
    const text = labels.map((t, i) => item(t, 50, 700 - i * 20));
    expect(keysOf(findSpots({ text }))).toEqual(['iban', 'iban', 'email']);
    expect(findSpots({ text: [item('IBAN parado', 50, 700)] })).toEqual([]);
  });

  test('complements that name the person who fills in are yours', () => {
    const own = ['del solicitante', 'del interesado/a', 'del interesado', 'del titular', 'del declarante', 'del firmante'];
    const text = own.map((c, i) => item(`Nombre ${c}:`, 50, 700 - i * 20));
    expect(findSpots({ text })).toHaveLength(own.length);
  });

  test('a label inside a sentence or followed by a value is not a gap', () => {
    const text = [item('por D. Juan, con DNI 12345678Z.', 60, 700), item('Nombre: Juan', 60, 680), item('El DNI', 60, 660)];
    expect(findSpots({ text })).toEqual([]);
  });

  test('empty texts are ignored', () => {
    expect(findSpots({ text: [{ str: '', x: 60, y: 600, w: 0, h: 0, size: 11 }, item(' ', 10, 10, 0)] })).toEqual([]);
  });
});

/* The party lines of real contracts found online (22 Dec): their blanks sit inside the sentence, not at the end of a line. */
describe('blanks inside a line', () => {
  const labelled = spots => spots.map(s => [s.key, s.label]);

  test('«ARRENDATARIO/A: ____ (DNI/NIE ____),»: the party with a colon is a name, the bracket a DNI', () => {
    const spots = findSpots({ text: [item('ARRENDATARIO/A: __________________ (DNI/NIE ____________),', 60, 600, 380)] });
    expect(labelled(spots)).toEqual([['name', 'arrendatario a'], ['dni', 'dni nie']]);
    const [name, dni] = spots;
    expect(name.x).toBeGreaterThan(60 + 'ARRENDATARIO/A: '.length * 5 - 5);
    expect(name.x + name.w).toBeLessThan(dni.x);
    expect(spots.every(s => s.base === 600)).toBe(true);
  });

  test('«D./D.ª ......, con DNI/NIE ......, y» and «domicilio a efectos de notificaciones en ......,»: name, DNI and address', () => {
    const text = [
      item('D./D.ª ................................, con DNI/NIE ..................., y', 60, 600, 460),
      item('domicilio a efectos de notificaciones en .................................,', 60, 586, 460),
      item('correo electrónico ......................', 60, 572, 200),
    ];
    expect(findSpots({ text }).map(s => s.key)).toEqual(['name', 'dni', 'address', 'email']);
  });

  test('blanks drawn as lines leave room between the words: «D./D.ª [line], con DNI/NIE [line], y»', () => {
    const text = [item('D./D.ª', 60, 600, 30), item(', con DNI/NIE', 330, 600, 60), item(', y', 500, 600, 10)];
    const spots = findSpots({ text });
    expect(spots.map(s => s.key)).toEqual(['name', 'dni']);
    expect(spots[0].x).toBeGreaterThan(90);
    expect(spots[0].x + spots[0].w).toBeLessThan(330);
    expect(spots[1].x).toBeGreaterThan(390);
  });

  test('titles in their other spellings are a name: «D. / Dña», «D/Dña», «Don/Doña», «Sr./Sra.»', () => {
    for (const title of ['D. / Dña', 'D/Dña', 'Don/Doña', 'Sr./Sra.', 'Dña.']) {
      expect(findSpots({ text: [item(`${title} ____________________, mayor de edad`, 60, 600, 300)] }).map(s => s.key)).toEqual(['name']);
    }
  });

  test('a blank of something else inside a line is free text with its words as the label', () => {
    const spots = findSpots({ text: [item('una superficie de ________ m², distribuidos en ______________.', 60, 600, 400)] });
    expect(labelled(spots)).toEqual([['text', 'una superficie de'], ['text', 'distribuidos en']]);
  });

  test('a note in brackets after the blank names it: «between ______ (name of tenant)»', () => {
    const [spot] = findSpots({ text: [item('and ____________________ (name of tenant), hereinafter', 60, 600, 380)] });
    expect([spot.key, spot.label]).toEqual(['text', 'name of tenant']);
  });

  test('a blank that opens a line takes the end of the line above: «… contacto» / «______.»', () => {
    const text = [item('domicilio ______________________, contacto', 60, 600, 300), item('____________________.', 60, 586, 150)];
    expect(labelled(findSpots({ text }))).toEqual([['address', 'domicilio'], ['text', 'contacto']]);
  });

  test('dots that lead to a page number or to a value already written are no blank', () => {
    const text = [item('Objeto del contrato .................................. 3', 60, 700, 300), item('Nombre ........................ Juan Pérez', 60, 680, 250)];
    expect(findSpots({ text })).toEqual([]);
  });

  test('labels with dot leaders on one line are each a blank: «Calle ...... Nº ...... Piso ......»', () => {
    const spots = findSpots({ text: [item('Calle .................... Nº ........ Piso ........', 60, 700, 300)] });
    expect(spots.map(s => s.label)).toEqual(['Calle', 'Nº', 'Piso']);
  });

  test('a sentence with no blank and a value after a label stay as they were', () => {
    const text = [item('De una parte, D. Juan Pérez, con DNI 12345678Z, y domicilio en Calle Mayor 1.', 60, 700, 420)];
    expect(findSpots({ text })).toEqual([]);
  });
});

/* Templates found online write placeholders where the value goes (Mapfre arras, a Harvard NDA, a UK tenancy, an ING mandate). */
describe('placeholders of a template', () => {
  /* The UK tenancy agreement (22 Dec): «(1) [name]   [e-mail address]» eight times; each name had two spots (the placeholder and the
     room after it), and «e-mail address» was asked as free text. */
  test('a placeholder at the end of a segment is one blank, and «[e-mail address]» is the email', () => {
    const spots = findSpots({ text: [item('(1)', 90, 436, 13), item('[name]', 126, 436, 33), item('[e-mail address]', 234, 436, 74)] });
    expect(spots.map(s => [s.key, s.x])).toEqual([['name', 126], ['email', 234]]);
  });

  /* The Billeo contract (22 Dec): the client's name was drawn twice, once as its value and once inside the line drawn again, because an
     empty fill of the same placeholder came first. */
  test('a placeholder with an empty fill and a filled one is drawn once, as the filled one', () => {
    const spots = findSpots({ text: [item('[nombre o razón social del cliente], NIF [ ], domicilio [ ]. Ambas partes', 54, 601, 360)] });
    const [s] = spots.filter(x => x.line);
    const { marks, at } = lineLayouts([{ ...s, id: 'a', value: '' }, { ...s, id: 'a', key: 'name', value: 'Lucía Gómez Pardo' }], (t, size) => t.length * size * 0.5);
    expect(marks.filter(m => m.kind === 'text').map(m => m.text)).toEqual([', NIF [ ], domicilio [ ]. Ambas partes']);
    expect(at.a.x).toBe(54);
  });

  test('«D/Dña [..], con DNI [DNI] y con domicilio en [Calle y número]»: name, DNI and address over the placeholders', () => {
    const str = 'De una parte, D/Dña [Nombre y apellidos del vendedor], mayor de edad, con DNI [DNI] y con domicilio en [Calle y número].';
    const spots = findSpots({ text: [item(str, 60, 600, str.length * 4)] });
    expect(spots.map(s => [s.key, Boolean(s.line)])).toEqual([['name', true], ['dni', true], ['address', true]]);
    const at = text => 60 + str.indexOf(text) * 4;
    expect(spots[0].x).toBeCloseTo(at('[Nombre'), 0);
    expect(spots[0].w).toBeCloseTo('[Nombre y apellidos del vendedor]'.length * 4, 0);
    expect(spots[0].label).toBe('nombre y apellidos del vendedor');
  });

  test('«En [ciudad] a [día/mes/año]»: a place asked by its words and a date', () => {
    const spots = findSpots({ text: [item('En [ciudad] a [día/mes/año]', 300, 700, 120)] });
    expect(spots.map(s => [s.key, s.label])).toEqual([['text', 'ciudad'], ['date', 'dia mes ano']]);
  });

  test('«<Nombre del acreedor>» and «[insert name of tenant]» are spots; «[ ]», «[x]» and «[1]» are not', () => {
    const text = [item('Acreedor: <Nombre del acreedor>', 60, 700, 160), item('Tenant: [insert name of tenant]', 60, 680, 160), item('[ ] Sí  [x] No  [1]', 60, 660, 90)];
    expect(findSpots({ text }).map(s => s.label)).toEqual(['Nombre del acreedor', 'name of tenant']);
  });

  test('a value longer than its placeholder keeps its size: the rest of the line is covered and drawn again after it', () => {
    const str = 'con DNI [DNI] y con domicilio en [Calle y número]. En adelante, VENDEDORA.';
    const width = (t, size) => t.length * size * 0.5;
    const [, dni, address] = [null, ...findSpots({ text: [{ ...item(str, 60, 600, width(str, 10)), font: 'serif' }], measure: width })];
    expect([dni.key, address.key]).toEqual(['dni', 'address']);
    const page = { id: 'p1', src: 'a' };
    const fills = [{ ...dni, value: '48392716A' }, { ...address, value: 'Calle Mayor 3, 2ºB, 28013 Madrid' }];
    const marks = toMarks({ pages: [page], fills: { p1: fills } }, width).pages.p1;
    const [cover, ...texts] = marks;
    expect(cover.kind).toBe('cover');
    expect(cover.x).toBeLessThanOrEqual(dni.x);
    expect(cover.x + cover.w).toBeGreaterThanOrEqual(60 + width(str, 10));
    const drawn = texts.sort((a, b) => a.x - b.x).map(t => t.text.trim());
    expect(drawn).toEqual(['48392716A', 'y con domicilio en', 'Calle Mayor 3, 2ºB, 28013 Madrid', '. En adelante, VENDEDORA.']);
    expect(texts.map(t => [t.size, t.y])).toEqual(texts.map(() => [10, 600]));
    expect(texts.find(t => t.text.includes('y con')).font).toBe('serif');
    const value = texts.find(t => t.text === '48392716A');
    expect(texts.find(t => t.text.includes('y con')).x).toBeGreaterThanOrEqual(value.x + width('48392716A', 10));
  });

  test('a line with no value is left as printed, and a value never counts as cut', () => {
    const [spot] = findSpots({ text: [item('con DNI [DNI] y con', 60, 600, 80)] });
    expect(toMarks({ pages: [{ id: 'p1', src: 'a' }], fills: { p1: [{ ...spot, value: '' }] } }).pages.p1).toBeUndefined();
    expect(fitFill({ ...spot, value: 'Un valor mucho más largo que el hueco' }, (t, size) => t.length * size * 0.5).cut).toBe(false);
  });

  test('a line that would pass the margin is drawn smaller, never below 70 %', () => {
    const line = { id: 'l', x: 60, x2: 80, base: 600, size: 10, right: 80, pieces: [{ slot: 0, text: '[DNI]', w: 25 }, { text: ' y', w: 15 }] };
    const laid = layLine(line, ['48392716A'], (t, size) => t.length * size * 0.5);
    expect(laid.size).toBeCloseTo(7, 5);
    expect(layLine(line, [''], () => 1)).toBeNull();
  });
});

/* An Onlygal lease asked «¿PRIMERO?», «¿SEGUNDO?»… for its clause headings (22 Dec). */
test('a clause heading ending in «.-» is no blank', () => {
  const text = [item('PRIMERO.-', 60, 700, 45), item('Objeto del contrato', 120, 700, 90), item('2.-', 60, 680, 12), item('Nombre: __', 60, 660, 50)];
  expect(findSpots({ text }).map(s => s.key)).toEqual(['name']);
});

/* The Social Security representation form (22 Dec): its fields are labelled «D./Dª.» and «, DNI/NIE/Pasaporte». */
test('a form field labelled by a title or the end of a sentence', () => {
  const fields = [{ name: '1.1 Nom_ape', kind: 'text', x: 69, y: 644, w: 300, h: 14, value: '' }, { name: '1.1 Dni_pas', kind: 'text', x: 469, y: 644, w: 78, h: 14, value: '' }];
  const text = [item('D./Dª.', 40, 647, 27), item(', DNI/NIE/Pasaporte', 375, 647, 92)];
  expect(findSpots({ fields, text }).filter(s => s.kind === 'field').map(s => [s.name, s.key])).toEqual([['1.1 Nom_ape', 'name'], ['1.1 Dni_pas', 'dni']]);
});

/* The signed copy of the Certicalia lease (22 Dec): the values sit on their blanks as text of their own; the signer's app took the line
   with them for one blank of negative width (the map answered 422) and asked «¿28014 Madrid?». */
describe('a blank with text written over it', () => {
  test('is filled already: no spot, and the value is no label', () => {
    const text = [
      item('Fecha: ____ / ____ / ________', 54, 700, 160), item('15', 92, 700, 10), item('01', 134, 700, 10), item('2027', 175, 700, 20),
      item('domicilio ______________________, contacto ______________', 54, 680, 300), item('Calle Alcalá 20, 28014 Madrid', 106, 680, 140),
    ];
    const spots = findSpots({ text });
    expect(spots.filter(s => s.key === 'date')).toEqual([]);
    expect(spots.map(s => s.label)).toEqual(['contacto']);
    expect(spots.every(s => s.w > 0)).toBe(true);
  });

  test('the same text drawn twice (a bold) leaves its blank open', () => {
    const spots = findSpots({ text: [item('Nombre: ______________', 54, 700, 120), item('Nombre: ______________', 54.4, 700, 120)] });
    expect(spots.map(s => s.key)).toEqual(['name']);
  });
});

/* The Alicante representation form (22 Dec): «En ____, a [room] de [room] de 20__», its day and month left as space. */
test('a date whose day and month are left as room between the words, and the place before it', () => {
  const text = [item('En ____________, a', 54, 242, 90), item('de', 161, 242, 10), item('de 20__', 260, 242, 34)];
  const spots = findSpots({ text });
  expect(spots.filter(s => s.key === 'date').map(s => s.part)).toEqual(['day', 'month', 'year']);
  const [day, month] = spots.filter(s => s.key === 'date');
  expect(day.x).toBeGreaterThanOrEqual(144);
  expect(day.x + day.w).toBeLessThanOrEqual(161);
  expect(month.x).toBeGreaterThanOrEqual(171);
  expect(month.x + month.w).toBeLessThanOrEqual(260);
  expect(spots.filter(s => s.key === 'text').map(s => s.label)).toEqual(['Lugar']);
});

/* The Florida Bar lease (22 Dec): its dates went beside «Date», a line below the line they belong on. */
describe('a label under its line', () => {
  test('«______ / Date»: the date goes on the line above the label', () => {
    const text = [item('_____________________________________', 95, 699, 185), item('__________________________________', 329, 699, 170),
      item("Landlord's Signature", 95, 688, 83), item('Date', 329, 688, 19)];
    const spots = findSpots({ text }).filter(s => s.key === 'date');
    expect(spots).toHaveLength(1);
    expect(spots[0].base).toBe(699);
    expect(spots[0].x).toBeGreaterThan(329);
  });

  test('a label with text above it keeps its gap beside it', () => {
    const text = [item('The parties sign below.', 95, 699, 120), item('Date', 329, 688, 19)];
    expect(findSpots({ text }).filter(s => s.key === 'date').map(s => s.base)).toEqual([688]);
  });
});

describe('form fields', () => {
  test('a field is matched by its internal name', () => {
    const spots = findSpots({ fields: [field('nombre', 600), field('DNI', 560), field('correo_electronico', 520), field('telefono', 480)] });
    expect(keysOf(spots)).toEqual(['name', 'dni', 'email', 'phone']);
    expect(spots.every(s => s.kind === 'field')).toBe(true);
  });

  test('a field is matched by the label to its left or above', () => {
    const left = findSpots({ fields: [field('campo1', 600)], text: [item('Domicilio:', 100, 606)] });
    expect(keysOf(left)).toEqual(['address']);
    const above = findSpots({ fields: [field('campo2', 560)], text: [item('IBAN', 205, 584)] });
    expect(keysOf(above)).toEqual(['iban']);
  });

  test('a field of another person stays empty, by name or by label', () => {
    const fields = [field('alumno', 600), field('nombre_conyuge', 560), field('campo3', 520)];
    const text = [item('Nombre del alumno:', 60, 606), item('Nombre del cónyuge:', 60, 566), item('Nombre del alumno', 60, 526)];
    expect(findSpots({ fields, text })).toEqual([]);
    expect(keysOf(findSpots({ fields: [field('nombre_solicitante', 600)] }))).toEqual(['name']);
  });

  test('a field named for you but labelled for someone else stays empty', () => {
    expect(findSpots({ fields: [field('nombre', 600)], text: [item('Nombre del alumno:', 60, 606)] })).toEqual([]);
  });

  test('fields that already have a value, read-only, signature, check or list are not filled', () => {
    const fields = [
      field('nombre', 600, { value: 'Ana' }), field('dni', 560, { readOnly: true }), field('firma_nombre', 520, { kind: 'sign' }),
      field('correo', 480, { kind: 'check' }), field('telefono', 440, { kind: 'choice' }), field('iban', 400),
    ];
    expect(keysOf(findSpots({ fields }))).toEqual(['iban']);
  });

  test('a page with a text field takes its fields, not the room after a label', () => {
    expect(findSpots({ fields: [field('iban', 600)], text: [item('Nombre:', 50, 700)] }).map(s => s.kind)).toEqual(['field']);
  });

  test('a page with fields also takes the blanks no field covers', () => {
    const fields = [field('nombre', 600), field('dni', 560)];
    const text = [item('Nombre:', 140, 606), item('DNI:', 140, 566), item('Teléfono: ____________', 50, 500, 110), item('Domicilio: ____________', 150, 566, 110)];
    const spots = findSpots({ fields, text });
    expect(spots.map(s => [s.kind, s.key])).toEqual([['field', 'name'], ['field', 'dni'], ['gap', 'phone']]);
    expect(spots.filter(s => s.kind === 'gap').every(g => fields.every(f => g.x >= f.x + f.w || g.x + g.w <= f.x || g.y >= f.y + f.h || g.y + g.h <= f.y))).toBe(true);
  });

  test('a date field takes today\'s date, by name or label; a date of something else does not', () => {
    const spots = findSpots({ fields: [field('fecha', 600), field('campo2', 560), field('fecha_nacimiento', 520)], text: [item('Lugar y fecha:', 100, 566)] });
    expect(spots.map(s => [s.name, s.key, s.lang])).toEqual([['fecha', 'date', 'es'], ['campo2', 'date', 'es']]);
    expect(findSpots({ fields: [field('when', 600)], text: [item('Date:', 150, 606)] })[0]).toMatchObject({ key: 'date', lang: 'en' });
    const day = new Date(2026, 2, 5);
    expect(fillSpots(spots, {}, [], day).map(f => f.value)).toEqual(['05/03/2026', '05/03/2026']);
    expect(fillSpots(findSpots({ fields: [field('date', 600)] }), {}, [], day)[0].value).toBe('5 March 2026');
  });

  test('a check box labelled DNI or NIE (beside it, or by name) is ticked in its field for the saved kind of ID', () => {
    const box = (name, x, extra = {}) => field(name, 600, { kind: 'check', x, w: 14, h: 14, value: 'Off', ...extra });
    const fields = [box('tipo1', 200), box('tipo2', 290), box('tipo3', 380), box('nie', 470), box('dni', 520, { value: 'Yes' })];
    const text = [item('DNI', 220, 603), item('NIE:', 310, 603), item('Pasaporte', 400, 603)];
    const spots = findSpots({ fields, text });
    expect(spots.map(s => [s.kind, s.key, s.name, s.test])).toEqual([['field', 'check', 'tipo1', 'dni'], ['field', 'check', 'tipo2', 'nie'], ['field', 'check', 'nie', 'nie']]);
    expect(fillSpots(spots, { dni: '12345678Z' }).map(f => [f.name, f.value])).toEqual([['tipo1', 'X']]);
    expect(fillSpots(spots, { dni: 'X1234567L' }).map(f => f.name)).toEqual(['tipo2', 'nie']);
    expect(fillSpots(spots, {})).toEqual([]);
    expect(toMarks({ pages: [{ id: 'a:0', src: 'a' }], fills: { 'a:0': fillSpots(spots, { dni: '12345678Z' }) } }).fields).toEqual({ a: { tipo1: 'X' } });
  });
});

describe('English labels', () => {
  test('the six details have English labels, with the complements of the person who fills in', () => {
    const labels = ['Name:', 'Full name', 'Name and surname:', 'ID number:', 'National ID', 'Address:', 'Home address', 'Email address:', 'E-mail', 'Phone:', 'Phone number', 'Telephone', 'Mobile:', 'Bank account:', 'Name of the applicant:', 'Email of the account holder:', 'IBAN for the fee:'];
    const spots = findSpots({ text: labels.map((label, i) => item(label, 50, 700 - i * 20)) });
    expect(keysOf(spots)).toEqual(['name', 'name', 'name', 'dni', 'dni', 'address', 'address', 'email', 'email', 'phone', 'phone', 'phone', 'phone', 'iban', 'name', 'email', 'iban']);
  });

  test('an English label of someone else is skipped', () => {
    expect(findSpots({ text: [item('Name of student:', 50, 700), item('Address of the school:', 50, 680), item('Date of birth:', 50, 660)] })).toEqual([]);
  });
});

describe('details', () => {
  const spots = findSpots({ text: [item('Nombre:', 50, 700), item('DNI:', 50, 680), item('IBAN:', 50, 660), item('Nombre:', 50, 400)] });

  test('needed and missing keys follow the order of the six details', () => {
    expect(neededKeys(spots)).toEqual(['name', 'dni', 'iban']);
    expect(missingKeys(spots, { name: 'Ana', dni: '12345678Z' })).toEqual(['iban']);
  });

  test('an empty saved value counts as missing', () => {
    expect(missingKeys(spots, { name: '  ', dni: '', iban: 'ES00' })).toEqual(['name', 'dni']);
    expect(missingKeys(spots, undefined)).toEqual(['name', 'dni', 'iban']);
  });

  test('a date blank needs no detail and is never missing', () => {
    const dated = findSpots({ text: [item('Nombre:', 50, 700), item('Fecha:', 50, 680)] });
    expect(keysOf(dated)).toEqual(['name', 'date']);
    expect(neededKeys(dated)).toEqual(['name']);
    expect(missingKeys(dated, {})).toEqual(['name']);
  });

  test('fills carry the saved value and keep what the person typed', () => {
    const first = fillSpots(spots, { name: 'Ana', dni: '12345678Z', iban: '' });
    expect(first.map(f => f.value)).toEqual(['Ana', '12345678Z', '', 'Ana']);
    first[0].value = 'Ana M.';
    expect(fillSpots(spots, { name: 'Ana', dni: 'X' }, first)[0].value).toBe('Ana M.');
  });

  test('updateFills changes the fills with the old value or none', () => {
    const fills = { 'a:0': [{ id: '1', key: 'name', value: 'Ana' }, { id: '2', key: 'name', value: 'Otra' }, { id: '3', key: 'iban', value: '' }] };
    const { fills: next, changed } = updateFills(fills, { name: 'Ana' }, { name: 'Ana Ruiz', iban: 'ES00' });
    expect(next['a:0'].map(f => f.value)).toEqual(['Ana Ruiz', 'Otra', 'ES00']);
    expect(changed).toBe(2);
    expect(updateFills(fills, { name: 'Ana' }, { name: 'Ana' }).changed).toBe(0);
  });

  test('updateFills leaves the blanks of another party (theirs) empty', () => {
    const fills = { 'a:0': [{ id: '1', key: 'name', value: '', theirs: true }, { id: '2', key: 'name', value: '' }] };
    const { fills: next, changed } = updateFills(fills, {}, { name: 'Ana' });
    expect(next['a:0'].map(f => f.value)).toEqual(['', 'Ana']);
    expect(changed).toBe(1);
  });

  test('set_detail values: 1 to 200 characters, and id is the dni', () => {
    expect(cleanDetail(' Ana ')).toBe('Ana');
    expect(cleanDetail('')).toBeNull();
    expect(cleanDetail('   ')).toBeNull();
    expect(cleanDetail('a'.repeat(201))).toBeNull();
    expect(cleanDetail('a'.repeat(200))).toHaveLength(200);
    expect(cleanDetail(5)).toBeNull();
    expect(detailKey('id')).toBe('dni');
    expect(detailKey('iban')).toBe('iban');
  });

  test('set_detail rejects a value with a {{…}} marker the API left', () => {
    expect(cleanDetail('{{phone_1}}')).toBeNull();
    expect(cleanDetail(' {{dni}} ')).toBeNull();
    expect(cleanDetail('Calle {{address_1}} 3')).toBeNull();
    expect(cleanDetail('Piso {B}')).toBe('Piso {B}');
  });

  test('the letter of the DNI/NIE is checked', () => {
    expect(validId('12345678Z')).toBe(true);
    expect(validId('x1234567l')).toBe(true);
    expect(validId('12345678A')).toBe(false);
  });
});

describe('placing on a sheet', () => {
  const size = { w: 200, h: 400 };
  const rect = { x: 20, y: 300, w: 40, h: 10 };

  test('an unturned page: percentages from the top left', () => {
    const at = placeOnSheet(rect, size, 0);
    expect(at).toMatchObject({ left: 10, top: 22.5, width: 20, height: 2.5, rotate: 0 });
    expect(at.cqw).toBeCloseTo(0.5);
  });

  test('a turned page keeps the box centre where the person sees it', () => {
    const at = placeOnSheet(rect, size, 90);
    // the sheet is now 400 wide and 200 tall; the centre (40, 95 from the top) goes to (305, 40)
    expect((at.left + at.width / 2) * 4).toBeCloseTo(305);
    expect((at.top + at.height / 2) * 2).toBeCloseTo(40);
    expect(at.rotate).toBe(90);
    expect(placeOnSheet(rect, size, 180).left + placeOnSheet(rect, size, 180).width / 2).toBeCloseTo(((200 - 40) / 200) * 100);
    expect(placeOnSheet(rect, size, 270).rotate).toBe(270);
  });
});

describe('marks', () => {
  const pages = [{ id: 'a:0', src: 'a', n: 0 }, { id: 'sample' }];
  const fills = { 'a:0': [
    { id: '1', kind: 'field', name: 'nombre', key: 'name', value: 'Ana' },
    { id: '2', kind: 'gap', key: 'dni', value: '12345678Z', x: 100, base: 500, size: 11 },
    { id: '3', kind: 'gap', key: 'iban', value: '', x: 100, base: 480, size: 11 },
  ] };
  const pdfEdits = { 'a:0': [{ item: 4, x: 60, y: 700, w: 80, h: 11, size: 11, from: 'viejo', text: 'nuevo' }, { item: 5, x: 60, y: 680, w: 80, h: 11, size: 11, from: 'borrar', text: '' }] };

  test('fields by source and name, text and covers by page, empty values left out', () => {
    const marks = toMarks({ pages, fills, pdfEdits });
    expect(marks.fields).toEqual({ a: { nombre: 'Ana' } });
    expect(marks.pages['a:0']).toEqual([
      { kind: 'text', x: 101, y: 500, size: 11, text: '12345678Z' },
      { kind: 'cover', x: 59, y: 697.14, w: 82, h: 13.86 },
      { kind: 'text', x: 60, y: 700, size: 11, text: 'nuevo' },
      { kind: 'cover', x: 59, y: 677.14, w: 82, h: 13.86 },
    ]);
  });

  test('a cover carries the background read from the page', () => {
    const edits = { 'a:0': [{ ...pdfEdits['a:0'][0], bg: { color: [230, 230, 230] } }, { ...pdfEdits['a:0'][1], bg: { color: [1, 2, 3], patch: 'data:image/png;base64,AA' } }] };
    const covers = toMarks({ pages, pdfEdits: edits }).pages['a:0'].filter(m => m.kind === 'cover');
    expect(covers[0]).toMatchObject({ color: [230, 230, 230] });
    expect(covers[0].patch).toBeUndefined();
    expect(covers[1]).toMatchObject({ color: [1, 2, 3], patch: 'data:image/png;base64,AA' });
  });

  test('a blank inside an edited text is not written, and the text keeps the kind of font of the original', () => {
    const line = { item: 0, x: 60, y: 600, w: 300, h: 11, size: 11, from: 'En Móstoles, a ____ de ______ de 20___.', text: 'En Móstoles, a 17 de diciembre de 2026', font: 'serif' };
    const dated = { 'a:0': [
      { id: 'd1', kind: 'gap', key: 'date', value: '21', x: 140, y: 598, w: 30, h: 12, base: 600, size: 11 },
      { id: 'n1', kind: 'gap', key: 'name', value: 'Lucía Gómez Pardo', x: 140, y: 560, w: 150, h: 12, base: 562, size: 11 },
    ] };
    const marks = toMarks({ pages, fills: dated, pdfEdits: { 'a:0': [line] } }).pages['a:0'];
    expect(marks.filter(m => m.kind === 'text').map(m => m.text)).toEqual(['Lucía Gómez Pardo', 'En Móstoles, a 17 de diciembre de 2026']);
    expect(marks.find(m => m.text === line.text).font).toBe('serif');
  });

  test('a document with nothing filled has empty marks', () => {
    expect(toMarks({ pages })).toEqual({ fields: {}, pages: {} });
  });
});

describe('find and replace in the texts', () => {
  const items = [item('Hola Mundo, hola', 10, 100, 80), item('nada', 10, 80)];

  test('finds every occurrence without caring about case', () => {
    expect(findMatches(items, 'hola')).toEqual([{ item: 0, start: 0, end: 4 }, { item: 0, start: 12, end: 16 }]);
    expect(findMatches(items, 'a.b')).toEqual([]);
    expect(findMatches(items, '')).toEqual([]);
  });

  test('the box of a match is its share of the item', () => {
    const box = matchBox(items[0], { start: 0, end: 4 });
    expect(box.x).toBe(10);
    expect(box.w).toBeCloseTo(80 * (4 / 16));
  });

  test('finds and replaces without caring about accents or the number of spaces, and keeps the rest of the text', () => {
    const line = [item('En Móstoles,  a 17 de Diciembre de 2026', 10, 100, 200)];
    expect(findMatches(line, 'mostoles, a 17')).toEqual([{ item: 0, start: 3, end: 18 }]);
    expect(replaceMatches(line, 'En Mostoles, a 17 de diciembre de 2026', 'En Móstoles, el 20 de diciembre de 2026'))
      .toEqual({ count: 1, edits: [{ item: 0, text: 'En Móstoles, el 20 de diciembre de 2026' }] });
    expect(replaceMatches(line, '   ', 'x')).toEqual({ count: 0, edits: [] });
  });

  test('a text over several items of one line goes into the first, and the others it takes are left empty', () => {
    const pieces = [item('En Móstoles, a', 10, 100, 70), item('____', 82, 100, 20), item('de', 104, 100, 10), item('______ de 20___.', 116, 100, 80), item('Otra línea', 10, 80)];
    expect(replaceMatches(pieces, 'En Móstoles, a ____ de ______ de 20___.', 'En Móstoles, a 17 de diciembre de 2026')).toEqual({
      count: 1,
      edits: [{ item: 0, text: 'En Móstoles, a 17 de diciembre de 2026' }, { item: 1, text: '' }, { item: 2, text: '' }, { item: 3, text: '' }],
    });
    // the start of the first item and the end of the last one stay
    expect(replaceMatches(pieces, 'a ____ de', 'a 17 de').edits).toEqual([{ item: 0, text: 'En Móstoles, a 17 de' }, { item: 1, text: '' }, { item: 2, text: '' }]);
    expect(replaceMatches(pieces, 'línea En', 'x')).toEqual({ count: 0, edits: [] });
  });

  test('a blank lies under an edit when its centre is inside the box the edit covers', () => {
    const edit = { x: 60, y: 600, w: 300, h: 11, size: 11 };
    expect(underEdit({ x: 140, y: 598, w: 30, h: 12 }, [edit])).toBe(true);
    expect(underEdit({ x: 140, y: 580, w: 30, h: 12 }, [edit])).toBe(false);
    expect(underEdit({ x: 400, y: 598, w: 30, h: 12 }, [edit])).toBe(false);
    expect(underEdit({ x: 140, y: 598, w: 30, h: 12 }, [])).toBe(false);
  });

  test('replaces in the items that have the text and counts the changes', () => {
    expect(replaceMatches(items, 'hola', 'adiós')).toEqual({ count: 2, edits: [{ item: 0, text: 'adiós Mundo, adiós' }] });
    expect(replaceMatches(items, 'zzz', 'y')).toEqual({ count: 0, edits: [] });
    expect(replaceMatches(items, 'nada', '$&').edits[0].text).toBe('$&');
  });

  test('edits already made count as the text of their item', () => {
    expect(applyEdits(items, [{ item: 1, text: 'algo' }]).map(i => i.str)).toEqual(['Hola Mundo, hola', 'algo']);
  });
});

describe('fitSize', () => {
  const measure = (text, size) => text.length * size * 0.5;
  test('a value that fits keeps the size of the spot', () => {
    expect(fitSize('abc', 10, 100, measure)).toBe(10);
  });
  test('a long value gets the size that fits, never under the minimum', () => {
    const size = fitSize('Calle del Pez 14, 28004', 10, 100, measure);
    expect(size).toBeLessThan(10);
    expect(measure('Calle del Pez 14, 28004', size)).toBeLessThanOrEqual(100);
  });
  test('a value too long for one line at the minimum gets the minimum', () => {
    expect(fitSize('x'.repeat(500), 10, 20, measure)).toBe(MIN_FILL_SIZE);
  });
});

describe('fitLines', () => {
  const measure = (text, size) => text.length * size * 0.5;
  const address = 'Calle del Doctor Fernández de la Vega número 14, 3.º B, 28004 Madrid, España, junto a la plaza mayor del barrio';
  // A blank at base 500, 10 pt, with free room from 470 to 530.
  const room = { top: 530, bottom: 470 };
  const inside = (fitted, base, r) => {
    const first = base + fitted.lift;
    expect(first + fitted.size).toBeLessThanOrEqual(r.top + 1e-6);
    expect(first - (fitted.lines.length - 1) * LINE_GAP * fitted.size - 0.2 * fitted.size).toBeGreaterThanOrEqual(r.bottom - 1e-6);
  };

  test('the legible minimum is 5 pt; a value shrinks in one line down to 7 pt before it takes more lines', () => {
    expect(MIN_FILL_SIZE).toBe(5);
    expect(ONE_LINE_SIZE).toBe(7);
  });
  test('before cutting, a long value shrinks under 7 pt, down to the minimum, and takes the free lines of its room', () => {
    // 112 characters in 100 pt take 6 lines at 7 pt (50.4 pt); the room has 24
    const fitted = fitLines(address, 10, 100, measure, { room: { top: 512, bottom: 488 }, base: 500 });
    expect(fitted.cut).toBe(false);
    expect(fitted.size).toBeLessThan(ONE_LINE_SIZE);
    expect(fitted.size).toBeGreaterThanOrEqual(MIN_FILL_SIZE);
    expect(fitted.lines.join(' ')).toBe(address);
    inside(fitted, 500, { top: 512, bottom: 488 });
  });
  test('without a room a value shrinks in one line down to the minimum before it is cut', () => {
    expect(fitLines('x'.repeat(30), 10, 90, measure)).toEqual({ size: 6, lines: ['x'.repeat(30)], lift: 0, cut: false });
  });
  test('one line under 7 pt wins over more lines at a smaller size', () => {
    const value = 'x'.repeat(30);
    // 2 lines need 2.4 sizes of room: 12 pt fit them only at 5 pt, one line fits at 6.4 pt
    expect(fitLines(value, 10, 96, measure, { room: { top: 508, bottom: 496 }, base: 500 })).toEqual({ size: 6.4, lines: [value], lift: 0, cut: false });
  });
  test('a value that fits stays in one line, at its size or a smaller one not under the minimum', () => {
    expect(fitLines('abc', 10, 100, measure)).toEqual({ size: 10, lines: ['abc'], lift: 0, cut: false });
    const fitted = fitLines('Calle del Pez 14, 28004', 10, 100, measure, { room, base: 500 });
    expect(fitted.lines).toHaveLength(1);
    expect(fitted.size).toBeGreaterThanOrEqual(MIN_FILL_SIZE);
    expect(measure(fitted.lines[0], fitted.size)).toBeLessThanOrEqual(100);
  });
  test('a long value wraps inside the free room, lifted only as needed', () => {
    const fitted = fitLines(address, 10, 100, measure, { room, base: 500 });
    expect(fitted.cut).toBe(false);
    expect(fitted.size).toBeGreaterThanOrEqual(MIN_FILL_SIZE);
    expect(fitted.lines.length).toBeGreaterThan(1);
    for (const line of fitted.lines) expect(measure(line, fitted.size)).toBeLessThanOrEqual(100);
    expect(fitted.lines.join(' ')).toBe(address);
    inside(fitted, 500, room);
    // with room enough below the blank, the lines start on its baseline
    const low = fitLines(address, 10, 100, measure, { room: { top: 510, bottom: 300 }, base: 500 });
    expect(low.lift).toBe(0);
    expect(low.size).toBe(10);
  });
  test('the largest size whose lines fit is taken, from the size of the blank down', () => {
    // 3 lines at 9 pt need 32.4 pt of room; at 9.5 pt the value takes 3 lines too, which need 34.2 pt
    const value = 'x'.repeat(10) + ' ' + 'y'.repeat(10) + ' ' + 'z'.repeat(10);
    const fitted = fitLines(value, 10, 60, measure, { room: { top: 520, bottom: 487.5 }, base: 500 });
    expect(fitted).toMatchObject({ size: 9, cut: false });
    expect(fitted.lines).toEqual(['x'.repeat(10), 'y'.repeat(10), 'z'.repeat(10)]);
  });
  test('a value that does not fit is cut with an ellipsis and never leaves its room', () => {
    const tight = { top: 508, bottom: 496 };
    const fitted = fitLines(address, 10, 100, measure, { room: tight, base: 500 });
    expect(fitted.cut).toBe(true);
    expect(fitted.size).toBe(MIN_FILL_SIZE);
    expect(fitted.lines.at(-1).endsWith('…')).toBe(true);
    expect(fitted.lines.length).toBe(Math.floor(12 / (LINE_GAP * MIN_FILL_SIZE)));
    for (const line of fitted.lines) expect(measure(line, fitted.size)).toBeLessThanOrEqual(100);
    inside(fitted, 500, tight);
  });
  test('without a room a long value stays in one line, cut with an ellipsis', () => {
    const fitted = fitLines(address, 10, 100, measure);
    expect(fitted).toMatchObject({ size: MIN_FILL_SIZE, lift: 0, cut: true });
    expect(fitted.lines).toHaveLength(1);
    expect(fitted.lines[0].endsWith('…')).toBe(true);
    expect(measure(fitted.lines[0], MIN_FILL_SIZE)).toBeLessThanOrEqual(100);
  });
  test('a word wider than the width is cut by characters', () => {
    const { size, lines } = fitLines('x'.repeat(40), 10, 20, measure, { room: { top: 600, bottom: 300 }, base: 500 });
    expect(size).toBeGreaterThanOrEqual(MIN_FILL_SIZE);
    for (const line of lines) expect(measure(line, size)).toBeLessThanOrEqual(20);
    expect(lines.join('')).toBe('x'.repeat(40));
  });
  test('a gap with a long value gets its lines; a form field shrinks in one line; a fill without value is the same fill', () => {
    const gap = { kind: 'gap', value: address, size: 10, w: 102, base: 500, room };
    expect(fitFill(gap, measure).lines.length).toBeGreaterThan(1);
    expect(fitFill({ ...gap, value: 'Ana' }, measure)).toMatchObject({ size: 10, lines: ['Ana'] });
    const empty = { kind: 'gap', value: '', size: 10, w: 102 };
    expect(fitFill(empty, measure)).toBe(empty);
    const field = { kind: 'field', value: 'Calle del Pez 14, 28004 Madrid', size: 10, w: 104 };
    const shrunk = fitFill(field, measure);
    expect(shrunk).toMatchObject({ lines: [field.value], cut: false, full: 10 });
    expect(shrunk.size).toBeLessThan(10);
    expect(measure(field.value, shrunk.size)).toBeLessThanOrEqual(100);
    expect(fitFill({ ...field, value: address }, measure)).toMatchObject({ size: MIN_FIELD_SIZE, cut: true });
  });
  test('a fitted value written again starts from the size of its blank', () => {
    const once = fitFill({ kind: 'gap', value: address, size: 10, w: 102, base: 500, room }, measure);
    expect(fitFill({ ...once, value: 'Ana' }, measure)).toMatchObject({ size: 10, lines: ['Ana'], cut: false });
  });
  test('linesBox is the blank itself for one line and the block of the lines otherwise', () => {
    const spot = { kind: 'gap', x: 100, y: 498, w: 102, h: 12, base: 500, size: 10 };
    expect(linesBox({ ...spot, lines: ['Ana'], lift: 0, cut: false })).toEqual({ x: 100, y: 498, w: 102, h: 12 });
    const fitted = fitFill({ ...spot, value: address, room }, measure);
    const box = linesBox(fitted);
    expect(box.y + box.h).toBeCloseTo(500 + fitted.lift + fitted.size);
    expect(box.h).toBeCloseTo(fitted.lines.length * LINE_GAP * fitted.size);
    expect(box.y).toBeGreaterThanOrEqual(room.bottom - 1e-6);
  });
  test('a long value is written as one text mark per line, as the screen shows it, inside its room', () => {
    const pages = [{ id: 'a:0', src: 'a', n: 0 }];
    const fill = { id: '1', kind: 'gap', key: 'address', value: address, x: 100, base: 500, size: 10, w: 102, room };
    const fitted = fitFill(fill, measure);
    const texts = toMarks({ pages, fills: { 'a:0': [fill] } }, measure).pages['a:0'];
    expect(texts.length).toBe(fitted.lines.length);
    texts.forEach((mark, i) => {
      expect(mark).toMatchObject({ kind: 'text', x: 101, size: fitted.size, text: fitted.lines[i] });
      expect(mark.y).toBeCloseTo(500 + fitted.lift - i * LINE_GAP * fitted.size);
      expect(mark.y + mark.size).toBeLessThanOrEqual(room.top + 1e-6);
      expect(mark.y - 0.2 * mark.size).toBeGreaterThanOrEqual(room.bottom - 1e-6);
    });
    expect(texts.map(m => m.text).join(' ')).toBe(address);
  });
});

describe('the room of a blank', () => {
  const lines = [
    item('DNI/NIE: ____________', 60, 612, 110, 10.5),
    item('Domicilio: ____________', 60, 593.5, 110, 10.5),
    item('Correo: ____________', 60, 575, 110, 10.5),
  ];
  test('goes from the foot of the text above to the head of the text below', () => {
    const address = findSpots({ text: lines }).find(s => s.key === 'address');
    expect(address.room.top).toBeCloseTo(612 - 0.2 * 10.5);
    expect(address.room.bottom).toBeCloseTo(575 + 10.5);
  });
  test('text that does not overlap the blank across does not limit it, and the page margin does', () => {
    const [spot] = findSpots({ text: [item('Domicilio: ________', 60, 400, 95), item('nota al margen', 400, 390, 60)], size: { w: 612, h: 792 } });
    expect(spot.room).toEqual({ top: 792 - 36, bottom: 36 });
  });
  test('is never less than the line of the blank', () => {
    const [spot] = findSpots({ text: [item('Domicilio: ________', 60, 400, 95), item('pegado', 60, 394, 95)] });
    expect(spot.room.bottom).toBeLessThanOrEqual(400 - 0.2 * 10);
    expect(spot.room.top).toBeGreaterThanOrEqual(400 + 10);
  });
  test('a value too long for the room of the storage contract never reaches «Correo» or «DNI/NIE»', () => {
    const measure = (text, size) => text.length * size * 0.5;
    const address = 'Calle de la Reina Mercedes de las Nieves y del Valle de los Gnomos Encantados número 123, bloque 4, escalera B, piso 5º puerta C, 47008 Valladolid';
    const [spot] = findSpots({ text: lines }).filter(s => s.key === 'address');
    const fitted = fitFill({ ...spot, value: address }, measure);
    expect(fitted.size).toBeGreaterThanOrEqual(MIN_FILL_SIZE);
    const first = spot.base + fitted.lift;
    expect(first + fitted.size).toBeLessThanOrEqual(612 - 0.2 * 10.5 + 1e-6);
    expect(first - (fitted.lines.length - 1) * LINE_GAP * fitted.size - 0.2 * fitted.size).toBeGreaterThanOrEqual(575 + 10.5 - 1e-6);
  });
});


describe('realignFills', () => {
  const page = { w: 595, h: 842 };
  const text = [
    { str: 'Nombre: ______________________', x: 64, y: 620.8, w: 284, size: 11 },
    { str: 'DNI/NIE: _____________________', x: 64, y: 601.6, w: 283, size: 11 },
  ];
  const spots = () => findSpots({ text, size: page });

  test('a fill saved one line below its blank (an older build) goes back onto the line of its label, with its value', () => {
    const [name, dni] = spots();
    const old = [{ ...name, id: 'gap:name:64:603', x: 64, base: name.base - 1.6 * 11, y: name.y - 1.6 * 11, label: undefined, room: undefined, value: 'Meghan Martin' },
      { ...dni, id: 'gap:dni:64:584', x: 64, base: dni.base - 1.6 * 11, y: dni.y - 1.6 * 11, value: '12345678Z', theirs: true }];
    const { fills, moved } = realignFills(old, spots());
    expect(moved).toBe(true);
    expect(fills.map(f => [f.id, f.base, f.value, f.theirs])).toEqual([[name.id, 620.8, 'Meghan Martin', undefined], [dni.id, 601.6, '12345678Z', true]]);
  });

  test('fills already in place do not move, and a fill with no spot of its key stays where it was', () => {
    const now = spots().map(s => ({ ...s, value: 'x' }));
    expect(realignFills(now, spots()).moved).toBe(false);
    const lone = { id: 'gap:email:64:500', key: 'email', kind: 'gap', x: 64, y: 498, w: 200, h: 13, size: 11, base: 500, value: 'a@b.es' };
    expect(realignFills([lone], spots())).toEqual({ fills: [lone], moved: false });
  });

  test('a saved label must match the label of the spot', () => {
    const [name] = spots();
    const other = { ...name, id: 'old', base: 400, y: 398, label: 'nombre del alumno', value: 'Ana' };
    expect(realignFills([other], spots()).fills[0]).toBe(other);
  });
});

describe('blanks drawn as table cells, boxes and titled blocks', () => {
  const measure = (text, size) => text.length * size * 0.5;
  const cell = (label, x, y, w, h, extra = {}) => ({ kind: 'cell', label, heading: 'Ficha', x, y, w, h, size: 10, multiline: h >= 24, ...extra });

  test('the label of a blank names a detail by its words, by its note in brackets or after a prefix', () => {
    expect(classifyBlank('Huésped principal (nombre y apellidos)')).toBe('name');
    expect(classifyBlank('Documento identificativo (DNI / NIE / pasaporte)')).toBe('dni');
    expect(classifyBlank('DNI/NIE/pasaporte')).toBe('dni');
    expect(classifyBlank('ARRENDATARIO/A: Nombre y apellidos')).toBe('name');
    expect(classifyBlank('Domicilio habitual y procedencia')).toBe('address');
    expect(classifyBlank('Domicilio habitual')).toBe('address');
    expect(classifyBlank('Correo electrónico')).toBe('email');
    expect(classifyBlank('Email')).toBe('email');
    expect(classifyBlank('Teléfono')).toBe('phone');
    for (const other of ['Entrada (dd / mm / aaaa a partir de las xx:xx h)', 'Precio por noche (€)', 'Fecha límite para recibir el pago (dd / mm / aaaa)',
      'Número de noches', 'Domicilio habitual de cada ARRENDATARIO y municipio de residencia', 'Nombre del arrendador']) expect(classifyBlank(other), other).toBeNull();
  });

  test('blankSpots keeps every blank, with key null when the label names no detail; findSpots keeps only the ones with a detail', () => {
    const blanks = [cell('Huésped principal (nombre y apellidos)', 300, 500, 230, 30), cell('Precio por noche (€)', 300, 460, 230, 18)];
    const all = blankSpots({ blanks });
    expect(all.map(s => [s.kind, s.key, s.label, s.heading])).toEqual([['cell', 'name', 'Huésped principal (nombre y apellidos)', 'Ficha'], ['cell', null, 'Precio por noche (€)', 'Ficha']]);
    expect(all[0].id).not.toBe(all[1].id);
    expect(blankSpots({ blanks })[0].id).toBe(all[0].id);
    const spots = findSpots({ text: [], blanks });
    expect(spots.map(s => [s.kind, s.key])).toEqual([['cell', 'name']]);
  });

  test('a gap next to a label never crosses a cell border, and never lies over a blank', () => {
    const text = [item('Correo electrónico', 55, 600, 90), item('lucia@example.com', 300, 600, 90), item('Teléfono', 55, 560, 40)];
    const cells = [{ x: 50, y: 590, w: 240, h: 25 }, { x: 290, y: 590, w: 240, h: 25 }, { x: 50, y: 550, w: 240, h: 25 }, { x: 290, y: 550, w: 240, h: 25 }];
    const blanks = [cell('Teléfono', 293, 551.5, 234, 22)];
    const spots = findSpots({ text, cells, blanks });
    expect(spots.map(s => [s.kind, s.key])).toEqual([['cell', 'phone']]);
    expect(findSpots({ text }).filter(s => s.kind === 'gap').map(s => s.key)).toEqual(['email', 'phone']);
  });

  test('a value in a cell is centred in it, and a long one shrinks or wraps without leaving it', () => {
    const [short, tall] = blankSpots({ blanks: [cell('Teléfono', 300, 400, 100, 18), cell('Domicilio habitual y procedencia', 300, 300, 100, 40)] });
    const inside = (f, s) => {
      const box = linesBox(f);
      expect(box.x).toBeGreaterThanOrEqual(s.x - 1e-6);
      expect(box.x + box.w).toBeLessThanOrEqual(s.x + s.w + 1e-6);
      expect(box.y).toBeGreaterThanOrEqual(s.y - 1e-6);
      expect(box.y + box.h).toBeLessThanOrEqual(s.y + s.h + 1e-6);
      for (const line of f.lines) expect(measure(line, f.size)).toBeLessThanOrEqual(s.w + 1e-6);
    };
    const one = fitFill({ ...short, value: '600 111 222' }, measure);
    expect(one.lines).toEqual(['600 111 222']);
    expect(one.size).toBe(10);
    const centre = one.base + one.lift + 0.3 * one.size;
    expect(centre).toBeCloseTo(short.y + short.h / 2, 5);
    inside(one, short);

    const shrunk = fitFill({ ...short, value: 'correo.largo@example.com' }, measure);
    expect(shrunk.lines).toHaveLength(1);
    expect(shrunk.size).toBeLessThan(10);
    inside(shrunk, short);

    const wrapped = fitFill({ ...tall, value: 'Calle de la Sierra Alta 12, 3.º izquierda, 28470 Cercedilla, Madrid, España' }, measure);
    expect(wrapped.lines.length).toBeGreaterThan(1);
    expect(wrapped.cut).toBe(false);
    inside(wrapped, tall);

    const cut = fitFill({ ...short, value: 'x'.repeat(400) }, measure);
    expect(cut.cut).toBe(true);
    inside(cut, short);
  });

  test('a block is written from its top; the marks of a cell are drawn inside it', () => {
    const [block] = blankSpots({ blanks: [{ kind: 'block', label: 'Causa concreta del desplazamiento', heading: '', x: 56, y: 400, w: 480, h: 35, size: 10, multiline: true }] });
    const fitted = fitFill({ ...block, value: 'Trabajo' }, measure);
    expect(fitted.base + fitted.lift + 1 * fitted.size).toBeCloseTo(block.y + block.h, 5);
    const [c] = blankSpots({ blanks: [cell('Teléfono', 300, 400, 100, 18)] });
    const marks = toMarks({ pages: [{ id: 'p', src: 's' }], fills: { p: [{ ...c, value: '600 111 222' }] } }, measure);
    const [mark] = marks.pages.p;
    expect(mark.x).toBeGreaterThan(c.x);
    expect(mark.y).toBeGreaterThan(c.y);
    expect(mark.y + mark.size).toBeLessThan(c.y + c.h);
  });
});

describe('readDate', () => {
  const T = new Date(2026, 11, 17);
  const day = text => readDate(text, T)?.toDateString() ?? null;
  test('reads the ways a date is typed, and nothing else', () => {
    expect(day('20/01/2027')).toBe(new Date(2027, 0, 20).toDateString());
    expect(day('20-1-27')).toBe(new Date(2027, 0, 20).toDateString());
    expect(day('el 20 de enero')).toBe(new Date(2026, 0, 20).toDateString());
    expect(day('3 de marzo de 2027')).toBe(new Date(2027, 2, 3).toDateString());
    expect(day('hoy')).toBe(T.toDateString());
    expect(day('mañana')).toBe(new Date(2026, 11, 18).toDateString());
    expect(day('31/02')).toBeNull();
    expect(day('no sé')).toBeNull();
    expect(longDate(T)).toBe('17 de diciembre de 2026');
  });
  test('a date spot stays empty with no date', () => {
    expect(fillSpots([{ id: 'd', key: 'date', part: 'day' }], {}, [], null)[0].value).toBe('');
  });
});

describe('a value the person dragged', () => {
  const page = { w: 595, h: 842 };
  const text = [{ str: 'Nombre: ______________________', x: 64, y: 620.8, w: 284, size: 11 }];
  const spot = () => findSpots({ text, size: page })[0];

  test('is drawn and downloaded where she put it, and a value never moved stays on its spot', () => {
    const fill = { ...spot(), value: 'Meghan Martin' };
    expect(shifted(fill)).toBe(fill);
    const moved = shifted({ ...fill, shift: { x: 10, y: -4 } });
    expect([moved.x, moved.y, moved.base]).toEqual([fill.x + 10, fill.y - 4, fill.base - 4]);
    if (fill.room) expect([moved.room.top, moved.room.bottom]).toEqual([fill.room.top - 4, fill.room.bottom - 4]);
    const [mark] = toMarks({ pages: [{ id: 'a:0', src: 'a' }], fills: { 'a:0': [{ ...fill, shift: { x: 10, y: -4 } }] } }).pages['a:0'];
    expect([mark.x, mark.y, mark.text]).toEqual([fill.x + 11, fill.base - 4, 'Meghan Martin']);
  });

  test('stays where she put it when the page is read again or filled again', () => {
    const fill = { ...spot(), value: 'Meghan Martin', shift: { x: 5, y: 2 } };
    expect(realignFills([fill], [spot()]).fills[0].shift).toEqual({ x: 5, y: 2 });
    expect(fillSpots([spot()], { name: 'Otra' }, [fill])[0]).toMatchObject({ value: 'Meghan Martin', shift: { x: 5, y: 2 } });
  });
});
