import { describe, expect, test } from 'vitest';
import { askFillSide, askSide, SIGN_PATTERNS } from './strings.js';
import { chooseSpot, findRule, fitAtPoint, fitToLine, partiesOf, partyAreas, partyAt, roleName, roleOfChoice, spotArea, spotUnder } from './spots.js';

const label = (text, x, y) => ({ page: 2, x: x + 14, y: y - 4, kind: 'label', label: text, box: { x0: x, x1: x + 12, y0: y - 1, y1: y + 1 } });
const line = (text, y, page = 0, x = 10) => ({ page, x, x1: x + 50, y, y0: y - 1, y1: y + 1, text });

const client = [line('De una parte, EL CLIENTE: Estudio Pérez, S.L., con CIF B87654321, representada', 10), line('por D. Juan Pérez Gómez, con DNI 12345678Z.', 13)];
const professional = [line('De otra parte, EL PROFESIONAL:', 20), line('Nombre: ______________', 23), line('DNI/NIE: ______________', 26), line('Ambas partes se reconocen capacidad', 32)];
const cliente = label('Fdo. El cliente', 10, 70);
const profesional = label('Fdo. El profesional', 40, 70);
const names = choice => choice.roles?.map(r => r.name);
const contract = { spots: [cliente, profesional], lines: [...client, ...professional, line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };

describe('chooseSpot', () => {
  test('no sites: none; one site: that one', () => {
    expect(chooseSpot({ spots: [], lines: [] })).toEqual({ none: true });
    expect(chooseSpot({ spots: [cliente], lines: [] })).toEqual({ spot: cliente });
  });

  test('with no details it asks, even when only one party still has blanks', () => {
    // the client is already written and the professional has blanks: the person may still be the client
    expect(names(chooseSpot(contract, {}))).toEqual(['cliente', 'profesional']);
  });

  test('a DNI in a party paragraph picks that party, whatever the blanks say', () => {
    expect(chooseSpot(contract, { name: '', dni: '12345678z' })).toEqual({ spot: cliente });
    expect(chooseSpot(contract, { name: 'juan pérez gómez', dni: '' })).toEqual({ spot: cliente });
  });

  test('the name under the label picks the site', () => {
    const data = { spots: [cliente, profesional], lines: [line('Laura Martín Ruiz', 73, 2, 40), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(chooseSpot(data, { name: 'Laura Martin Ruiz' })).toEqual({ spot: profesional });
  });

  test('two bare Fdo. lines and no details: asks with both', () => {
    const a = label('Fdo.', 10, 50);
    const b = label('Fdo.', 10, 80);
    expect(chooseSpot({ spots: [a, b], lines: [] }, {})).toEqual({ ask: [a, b] });
  });

  test('if both parties have blanks it asks', () => {
    const both = { spots: contract.spots, lines: [...professional, line('De una parte, EL CLIENTE:', 10), line('Nombre: _______', 13), ...contract.lines.slice(-2)] };
    expect(chooseSpot(both, {})).toEqual({ ask: [cliente, profesional], roles: [{ role: 'cliente', name: 'cliente', spots: [cliente] }, { role: 'profesional', name: 'profesional', spots: [profesional] }] });
  });
});

const field = text => ({ page: 0, x: 50, y: 50, kind: 'field', label: text });
const pair = (a, b) => ({ spots: [label(a, 10, 70), label(b, 40, 70)], lines: [] });
const asked = (data, details) => names(chooseSpot(data, details));

describe('chooseSpot: details in the document win over role words', () => {
  const lines = [...client, line('De otra parte, EL PROFESIONAL: Taller Gómez, con DNI 11111111H.', 20), line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)];

  test('details in the own text win over role words', () => {
    expect(chooseSpot({ spots: [cliente, profesional], lines }, { name: '', dni: '11111111h' })).toEqual({ spot: profesional });
  });

  test('a name next to the label wins over role words', () => {
    const data = { spots: [cliente, profesional], lines: [line('Laura Martín Ruiz', 73, 2, 40), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(chooseSpot(data, { name: 'Laura Martín Ruiz' })).toEqual({ spot: profesional });
  });

  test('details written over the blanks of a party do not decide: the app may have put them there', () => {
    const added = { ...line('11111111H', 23), added: true };
    const data = { spots: [cliente, profesional], lines: [...client, line('De otra parte, EL PROFESIONAL:', 20), added, line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(asked(data, { name: '', dni: '11111111H' })).toEqual(['cliente', 'profesional']);
  });

  test('a DNI written in the other party\'s own text decides, whatever was filled over the blanks', () => {
    // the client's paragraph has DNI 12345678Z: a person with that DNI is the client, even after Rellenar por mí wrote it over the professional's blanks
    const filled = [{ ...line('Laura Martín Ruiz', 23), added: true }, { ...line('12345678Z', 26), added: true }];
    const data = { spots: contract.spots, lines: [...contract.lines, ...filled] };
    expect(chooseSpot(data, { name: 'Laura Martín Ruiz', dni: '12345678Z' })).toEqual({ spot: cliente });
    expect(chooseSpot(contract, { name: '', dni: '12345678Z' })).toEqual({ spot: cliente });
    // only the name, which is only in what was filled: it asks
    expect(asked(data, { name: 'Laura Martín Ruiz', dni: '' })).toEqual(['cliente', 'profesional']);
  });

  test('a name written under a label by the person (an added text) does not decide either', () => {
    const data = { spots: [cliente, profesional], lines: [{ ...line('Laura Martín Ruiz', 73, 2, 40), added: true }, line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(asked(data, { name: 'Laura Martín Ruiz' })).toEqual(['cliente', 'profesional']);
  });

  test('CB-01: details written over the blanks of two parties: it asks between them', () => {
    const both = [line('De una parte, EL CLIENTE:', 10), { ...line('11111111H', 13), added: true }, line('Nombre: _______', 13),
      line('De otra parte, EL PROFESIONAL:', 20), { ...line('11111111H', 23), added: true }, line('Nombre: _______', 23)];
    const data = { spots: [cliente, profesional], lines: [...both, line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(chooseSpot(data, { name: '', dni: '11111111H' })).toEqual({ ask: [cliente, profesional], roles: [{ role: 'cliente', name: 'cliente', spots: [cliente] }, { role: 'profesional', name: 'profesional', spots: [profesional] }] });
  });

  test('details only in added texts never decide, with any pair of roles', () => {
    const a = label('Fdo. El cedente', 10, 70);
    const b = label('Fdo. El cesionario', 40, 70);
    const data = { spots: [a, b], lines: [line('De una parte, EL CEDENTE:', 10), { ...line('11111111H', 13), added: true }, line('De otra parte, EL CESIONARIO:', 20), line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cedente', 70, 2), line('Fdo. El cesionario', 70, 2, 40)] };
    expect(asked(data, { name: '', dni: '11111111H' })).toEqual(['cedente', 'cesionario']);
  });
});

describe('chooseSpot: the parties to ask about', () => {
  test('with no details, two parties: it asks with the roles as the labels write them, in reading order', () => {
    expect(asked(pair('Fdo. El arrendador', 'Fdo. El arrendatario'))).toEqual(['arrendador', 'arrendatario']);
    expect(asked(pair('Fdo. La arrendataria', 'Fdo. La arrendadora'))).toEqual(['arrendataria', 'arrendadora']);
    expect(asked(pair('Fdo. Los clientes', 'Fdo. Los profesionales'))).toEqual(['clientes', 'profesionales']);
    expect(asked(pair('Signature of the Landlord', 'Signature of the Tenant'))).toEqual(['landlord', 'tenant']);
    expect(asked(pair('Signed by the Company', 'Signed by the Customer'))).toEqual(['company', 'customer']);
    expect(asked(pair('Firma del titular', 'Firma del banco'))).toEqual(['titular', 'banco']);
    expect(asked(pair('Fdo. El cedente', 'Fdo. El cesionario'))).toEqual(['cedente', 'cesionario']);
  });

  test('the receiving party is no default: the ask keeps every site', () => {
    const data = pair('Fdo. El arrendador', 'Fdo. El arrendatario');
    const choice = chooseSpot(data, {});
    expect(choice.spot).toBeUndefined();
    expect(choice.ask).toEqual(data.spots);
    expect(choice.roles.map(r => r.spots)).toEqual([[data.spots[0]], [data.spots[1]]]);
  });

  test('roles on the names of signature fields', () => {
    expect(asked({ spots: [field('firma_proveedor'), field('Firma_Cliente')], lines: [] })).toEqual(['proveedor', 'cliente']);
    expect(asked({ spots: [field('buyerSignature'), field('sellerSignature')], lines: [] })).toEqual(['buyer', 'seller']);
  });

  test('capitals do not matter and accents stay as written', () => {
    expect(asked(pair('FDO. EL PROPIETARIO', 'FDO. EL INQUILINO'))).toEqual(['propietario', 'inquilino']);
    expect(roleName('Fdo. La Tutora:')).toBe('tutora');
    expect(roleName('El arrendatario/a ____________')).toBe('arrendatario/a');
    expect(roleName('Firmado por la persona solicitante')).toBe('persona solicitante');
    expect(roleName('Fdo. Padre, madre o tutor')).toBe('padre, madre o tutor');
    expect(roleName('Firmante:')).toBe('firmante');
  });

  test('three parties, and one party with two sites', () => {
    const data = { spots: [label('Fdo. El colegio', 10, 70), label('Fdo. El alumno', 40, 70), label('Fdo. La empresa', 70, 70)], lines: [] };
    expect(asked(data)).toEqual(['colegio', 'alumno', 'empresa']);
    const a = label('Fdo. El arrendador', 10, 70);
    const b = { ...label('Fdo. El arrendatario', 40, 70) };
    const c = { ...label('Fdo. El arrendatario', 40, 70), page: 3 };
    expect(chooseSpot({ spots: [c, a, b], lines: [] }, {}).roles).toEqual([{ role: 'arrendador', name: 'arrendador', spots: [a] }, { role: 'arrendatario', name: 'arrendatario', spots: [b, c] }]);
  });

  test('one party on every site: it asks where, with no roles', () => {
    const a = pair('Fdo. El cliente', 'Fdo. El cliente');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
  });

  test('CB-02: a site with no role next to one with a role: it asks where, with no roles', () => {
    const a = pair('Fdo.', 'Fdo. El cliente');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
    const b = pair('Fdo.: Juan Pérez', 'Fdo. El cliente');
    expect(chooseSpot(b, {})).toEqual({ ask: b.spots });
  });

  test('CB-03: a role word inside another word does not count', () => {
    expect(roleName('Fdo. La clientela')).toBe('');
    expect(roleName('Fdo. El desempresario')).toBe('');
    const a = pair('Fdo. La clientela', 'Fdo. El profesional');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
  });

  test('details that decide still sign without asking', () => {
    const data = { spots: [label('Fdo. El arrendador', 10, 70), label('Fdo. El arrendatario', 40, 70)], lines: [line('Laura Martín Ruiz', 73, 2, 40)] };
    expect(chooseSpot(data, { name: 'Laura Martín Ruiz' }).spot.label).toBe('Fdo. El arrendatario');
    expect(asked(data, { name: 'Otra Persona' })).toEqual(['arrendador', 'arrendatario']);
  });
});

const under = (x, x1, y = 28) => ({ page: 2, x, x1, y0: y - 0.6, y1: y + 0.6, y, text: '_________' });
const site = (x0, x1, extra = {}) => ({ page: 2, x: (x0 + x1) / 2, y: 26, w: 20, h: 6, s: 1, kind: 'label', label: 'Fdo. A', box: { x0, x1, y0: 19, y1: 21 }, ...extra });

describe('findRule and fitToLine', () => {
  test('the line below the label, in its column, nearest its centre', () => {
    const far = under(60, 90);
    const near = under(8, 40);
    expect(findRule(site(10, 30), [far, near]).line).toBe(near);
    expect(findRule(site(10, 30), [far])).toBeNull();
  });

  test('CB-05: with the blanks on the label line the rule is the underlined part after the label', () => {
    const own = { page: 2, x: 10, x1: 40, y0: 19, y1: 21, y: 20, text: 'Firma: ____________' };
    const spot = site(10, 40, { kind: 'label' });
    const rule = findRule(spot, [own]);
    expect(rule.x).toBeCloseTo(10 + 30 * 7 / 19, 5);
    expect(rule.x1).toBe(40);
    const fitted = fitToLine(spot, [own], { w: 30, h: 6 });
    expect(fitted.x).toBeCloseTo((rule.x + 40) / 2, 5);
    expect(30 * fitted.s).toBeLessThanOrEqual(40 - rule.x + 1e-9);
  });

  test('CB-04: a signature far wider than its line shrinks until it fits', () => {
    const f = fitToLine(site(10, 30), [under(10, 30)], { w: 60, h: 6 });
    expect(60 * f.s).toBeLessThanOrEqual(20 + 1e-9);
    expect(f.x).toBeCloseTo(20, 5);
  });

  test('a signature wider than the line shrinks until it fits and is centred on the line', () => {
    const rule = under(10, 30);
    const f = fitToLine(site(10, 30), [rule], { w: 45, h: 6 });
    expect(45 * f.s).toBeLessThanOrEqual(20 + 1e-9);
    expect(f.x).toBeCloseTo(20, 5);
    expect(f.page).toBe(2);
  });

  test('the scale is rounded down: rounding to the nearest hundredth would pass the line', () => {
    // 20 / 33 = 0.6060…, which rounds up to 0.61 and gives a width of 20.13
    const f = fitToLine(site(10, 30), [under(10, 30)], { w: 33, h: 6 });
    expect(33 * f.s).toBeLessThanOrEqual(20);
    expect(f.s).toBe(0.6);
    // the first step and the narrow-line fallback also round down
    for (const [line, w] of [[20, 33], [20, 77], [13, 29], [20, 21], [7, 83]]) {
      const g = fitToLine(site(10, 30), [under(10, 10 + line)], { w, h: 6 });
      expect(w * g.s, `${w} on ${line}`).toBeLessThanOrEqual(line);
    }
  });

  test('a signature narrower than the line grows to its width, up to 2.5, and sits on the line', () => {
    const f = fitToLine(site(10, 30), [under(10, 50)], { w: 20, h: 6 });
    expect(f.s).toBe(2);
    expect(f.x).toBeCloseTo(30, 5);
    expect(f.y + 6).toBeLessThanOrEqual(28.6);
    expect(f.y + 6).toBeGreaterThan(27);
    // a line four times as wide stops at the largest size Cambiar tamaño gives
    expect(fitToLine(site(10, 30), [under(10, 90)], { w: 20, h: 6 }).s).toBe(2.5);
  });

  test('a signature grows only as far as the text above the line lets it', () => {
    const label = { page: 2, x: 10, x1: 30, y0: 19, y1: 21, y: 20, text: 'Fdo. A' };
    const f = fitToLine(site(10, 30), [label, under(10, 50)], { w: 20, h: 6 });
    expect(f.s).toBeGreaterThanOrEqual(1);
    expect(f.s).toBeLessThan(2);
    expect(f.y - 6 * f.s / 2).toBeGreaterThanOrEqual(21);
  });

  test('a signature field fits the signature inside it, smaller or larger, centred', () => {
    const field = box => ({ page: 2, kind: 'field', label: 'Firma1', x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, s: 1, w: 20, h: 6.4, box });
    const small = fitToLine(field({ x0: 10, x1: 25, y0: 40, y1: 44 }), [], { w: 20, h: 6.4 });
    expect(small).toEqual({ page: 2, x: 17.5, y: 42, s: 0.62 });
    expect(20 * small.s).toBeLessThanOrEqual(15);
    expect(6.4 * small.s).toBeLessThanOrEqual(4);
    const large = fitToLine(field({ x0: 10, x1: 50, y0: 40, y1: 56 }), [], { w: 20, h: 6.4 });
    expect(large).toEqual({ page: 2, x: 30, y: 48, s: 2 });
    // CB-02: never under 0.3, never over 2.5
    expect(fitToLine(field({ x0: 10, x1: 11, y0: 40, y1: 41 }), [], { w: 20, h: 6.4 }).s).toBe(0.3);
    expect(fitToLine(field({ x0: 0, x1: 100, y0: 0, y1: 60 }), [], { w: 20, h: 6.4 }).s).toBe(2.5);
  });

  test('without room above the line the signature is centred on it, and never touches the label', () => {
    const text = { page: 2, x: 10, x1: 30, y0: 19, y1: 21, y: 20, text: 'Fdo. A' };
    const f = fitToLine(site(10, 30, { y: 22 }), [text, under(10, 30, 22.5)], { w: 20, h: 8 });
    expect(f.y).toBeCloseTo(22.5, 0);
  });

  test('a label with ":" and no line keeps its site, narrowed to the room left', () => {
    const spot = site(10, 20, { x: 22, y: 20, align: 'start' });
    const fitted = fitToLine(spot, [], { w: 200, h: 6 });
    expect(fitted.x - 200 * fitted.s / 2).toBeGreaterThanOrEqual(22 - 1e-9);
    expect(fitted.x + 200 * fitted.s / 2).toBeLessThanOrEqual(98 + 1e-9);
  });
});

describe('fitAtPoint: a signature placed with a click', () => {
  // OCR lines of a photographed form, in % of the page: «Fecha:» with its value, «Firma:» below it, a note further down
  const ocrLine = (text, x, x1, y) => ({ page: 0, x, x1, y, y0: y - 1.2, y1: y + 1.2, text });
  const form = [ocrLine('Fecha:', 20, 28, 58), ocrLine('16/12/2026', 29, 42, 58), ocrLine('Firma:', 20, 27, 66), ocrLine('Se ruega devolver los libros a tiempo.', 18, 76, 84)];
  const natural = { w: 42, h: 6.4 };
  const box = g => ({ x0: g.x - natural.w * g.s / 2, x1: g.x + natural.w * g.s / 2, y0: g.y - natural.h * g.s / 2, y1: g.y + natural.h * g.s / 2 });
  const touches = (b, l) => l.x < b.x1 && l.x1 > b.x0 && l.y0 < b.y1 && l.y1 > b.y0;

  test('in an empty place its left edge goes on the click, at full size', () => {
    const g = fitAtPoint({ page: 0, x: 30, y: 40 }, form, natural);
    expect(g).toMatchObject({ page: 0, s: 1, y: 40 });
    expect(box(g).x0).toBeCloseTo(30, 5);
  });

  test('a click on «Firma:» puts the signature after the label, touching no line', () => {
    const g = fitAtPoint({ page: 0, x: 23, y: 66 }, form, natural);
    const b = box(g);
    expect(b.x0).toBeGreaterThan(27);
    expect(form.some(l => touches(b, l))).toBe(false);
    expect(g.y).toBeCloseTo(66, 5);
  });

  test('a click just after «Firma:» between close lines shrinks the signature until it touches none', () => {
    const tight = [...form, ocrLine('Lugar: Madrid', 20, 45, 70)];
    const g = fitAtPoint({ page: 0, x: 29, y: 66 }, tight, natural);
    const b = box(g);
    expect(g.s).toBeLessThan(1);
    expect(g.s).toBeGreaterThanOrEqual(0.3);
    expect(b.x0).toBeCloseTo(29, 5);
    expect(tight.some(l => touches(b, l))).toBe(false);
  });

  test('near the right edge it shrinks to stay on the page', () => {
    const g = fitAtPoint({ page: 0, x: 80, y: 40 }, [], natural);
    expect(box(g).x0).toBeCloseTo(80, 5);
    expect(box(g).x1).toBeLessThanOrEqual(99 + 1e-9);
  });

  test('lines of underscores do not count: it is signed on them', () => {
    const g = fitAtPoint({ page: 0, x: 30, y: 40 }, [ocrLine('______________', 28, 70, 41)], natural);
    expect(g).toMatchObject({ s: 1, y: 40 });
  });

  test('lines of other pages do not count', () => {
    const g = fitAtPoint({ page: 1, x: 23, y: 66 }, form, natural);
    expect(g).toMatchObject({ page: 1, s: 1 });
    expect(box(g).x0).toBeCloseTo(23, 5);
  });
});

describe('the areas of the parties, for the blanks of Rellenar por mí', () => {
  test('each party\'s text goes from the line that names it to the next party or a larger gap; the blanks of the professional are in his area', () => {
    const areas = partyAreas(contract);
    expect(areas.map(a => a.role)).toEqual(['cliente', 'profesional']);
    expect(partyAt(areas, { page: 0, y: 13 })).toBe('cliente');
    expect(partyAt(areas, { page: 0, y: 23 })).toBe('profesional'); // Nombre: ____
    expect(partyAt(areas, { page: 0, y: 26 })).toBe('profesional'); // DNI/NIE: ____
    expect(partyAt(areas, { page: 0, y: 60 })).toBe(''); // the clauses belong to no party
    expect(partyAt(areas, { page: 2, y: 23 })).toBe(''); // another page
  });

  test('no areas when the sites do not name two parties, and what was added never makes one', () => {
    expect(partyAreas({ spots: [cliente], lines: contract.lines })).toEqual([]);
    const added = { ...line('EL ARRENDADOR', 40), added: true };
    expect(partyAreas({ spots: contract.spots, lines: [...contract.lines, added] }).map(a => a.role)).toEqual(['cliente', 'profesional']);
  });

  test('a line that names both parties starts the area of neither', () => {
    const both = { spots: contract.spots, lines: [line('Entre EL CLIENTE y EL PROFESIONAL acuerdan', 10), line('Nombre: ____', 13)] };
    expect(partyAreas(both)).toEqual([]);
  });

  test('roleOfChoice: the party of a clear site, or none', () => {
    const roles = partiesOf(contract.spots);
    expect(roleOfChoice(chooseSpot(contract, { dni: '12345678Z' }), roles)).toBe('cliente');
    expect(roleOfChoice(chooseSpot(contract, {}), roles)).toBe('');
  });
});

describe('the side questions', () => {
  const english = text => SIGN_PATTERNS.reduce((t, [re, fn]) => t.replace(re, fn), text);
  test('signing and filling, in Spanish and English, with the roles as the document writes them', () => {
    expect(askSide(['arrendador', 'arrendatario'])).toBe('¿Firmas como arrendador o como arrendatario?');
    expect(askFillSide(['arrendador', 'arrendatario'])).toBe('¿Rellenas como arrendador o como arrendatario?');
    expect(askFillSide(['colegio', 'alumno', 'empresa'])).toBe('¿Rellenas como colegio, como alumno o como empresa?');
    expect(english(askSide(['landlord', 'tenant']))).toBe('Are you signing as landlord or as tenant?');
    expect(english(askFillSide(['colegio', 'alumno', 'empresa']))).toBe('Are you filling in as colegio, as alumno or as empresa?');
  });
});

describe('spotUnder: the signature site under a click', () => {
  // «Fdo. El arrendatario» at y 50, its line of underscores at y 60, as in the demo lease
  const fdo = { page: 1, kind: 'label', label: 'Fdo. El arrendatario', x: 64, y: 56, s: 1, w: 20, h: 6.4, box: { x0: 54, x1: 74, y0: 49, y1: 51 } };
  const rule = { page: 1, x: 54, x1: 80, y: 60, y0: 59, y1: 61, text: '__________________________' };
  const lines = [{ page: 1, x: 54, x1: 74, y: 50, y0: 49, y1: 51, text: 'Fdo. El arrendatario' }, rule];
  const field = { page: 0, kind: 'field', label: 'firma', x: 30, y: 80, s: 1, w: 20, h: 6, box: { x0: 20, x1: 40, y0: 77, y1: 83 } };
  const pad = { x: 2, y: 1.5 };

  test('the area holds the label, the room under it and its line', () => {
    expect(spotArea(fdo, lines)).toEqual({ x0: 54, x1: 80, y0: 49, y1: 61 });
    expect(spotArea(field, lines)).toEqual(field.box);
  });

  test('a click on the label, in the room, on the line or just beside it finds the site; farther it does not', () => {
    for (const at of [{ x: 60, y: 50 }, { x: 64, y: 55 }, { x: 78, y: 60 }, { x: 81.5, y: 62 }]) expect(spotUnder([fdo], lines, { page: 1, ...at }, pad)).toBe(fdo);
    for (const at of [{ x: 64, y: 64 }, { x: 40, y: 55 }, { x: 64, y: 45 }]) expect(spotUnder([fdo], lines, { page: 1, ...at }, pad)).toBeNull();
    expect(spotUnder([fdo], lines, { page: 0, x: 64, y: 55 }, pad)).toBeNull();
  });

  test('a signature field is its own box, and the nearest site wins when two are near', () => {
    expect(spotUnder([fdo, field], lines, { page: 0, x: 21, y: 82 }, pad)).toBe(field);
    const other = { ...fdo, x: 84, box: { x0: 82, x1: 98, y0: 49, y1: 51 }, label: 'Fdo. El arrendador' };
    expect(spotUnder([fdo, other], [lines[0]], { page: 1, x: 80, y: 55 }, pad)).toBe(other);
  });
});
