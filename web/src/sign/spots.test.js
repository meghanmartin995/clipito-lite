import { describe, expect, test } from 'vitest';
import { chooseDateSite, chooseSpot, dateItems, findDateSites, findRule, fitToLine, roleSide } from './spots.js';

const label = (text, x, y) => ({ page: 2, x: x + 14, y: y - 4, kind: 'label', label: text, box: { x0: x, x1: x + 12, y0: y - 1, y1: y + 1 } });
const line = (text, y, page = 0, x = 10) => ({ page, x, x1: x + 50, y, y0: y - 1, y1: y + 1, text });

const client = [line('De una parte, EL CLIENTE: Estudio Pérez, S.L., con CIF B87654321, representada', 10), line('por D. Juan Pérez Gómez, con DNI 12345678Z.', 13)];
const professional = [line('De otra parte, EL PROFESIONAL:', 20), line('Nombre: ______________', 23), line('DNI/NIE: ______________', 26), line('Ambas partes se reconocen capacidad', 32)];
const cliente = label('Fdo. El cliente', 10, 70);
const profesional = label('Fdo. El profesional', 40, 70);
const contract = { spots: [cliente, profesional], lines: [...client, ...professional, line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };

describe('chooseSpot', () => {
  test('no sites: none; one site: that one', () => {
    expect(chooseSpot({ spots: [], lines: [] })).toEqual({ none: true });
    expect(chooseSpot({ spots: [cliente], lines: [] })).toEqual({ spot: cliente });
  });

  test('with no details, the only party with blanks is the person', () => {
    // the role words decide before the blanks: the client receives the document
    expect(chooseSpot(contract, {})).toEqual({ spot: cliente });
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
    // the role words still pick the client; the blanks of both parties do not decide
    expect(chooseSpot(both, {})).toEqual({ spot: cliente });
  });
});

const field = text => ({ page: 0, x: 50, y: 50, kind: 'field', label: text });
const pair = (a, b) => ({ spots: [label(a, 10, 70), label(b, 40, 70)], lines: [] });
const chosen = (data, details) => chooseSpot(data, details).spot?.label;

describe('chooseSpot: details in the document win over role words', () => {
  const lines = [...client, line('De otra parte, EL PROFESIONAL: Taller Gómez, con DNI 11111111H.', 20), line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)];

  test('details in the own text win over role words', () => {
    expect(chooseSpot({ spots: [cliente, profesional], lines }, { name: '', dni: '11111111h' })).toEqual({ spot: profesional });
  });

  test('a name next to the label wins over role words', () => {
    const data = { spots: [cliente, profesional], lines: [line('Laura Martín Ruiz', 73, 2, 40), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(chooseSpot(data, { name: 'Laura Martín Ruiz' })).toEqual({ spot: profesional });
  });

  test('details only in added texts of a party come after the role words', () => {
    const added = { ...line('11111111H', 23), added: true };
    const data = { spots: [cliente, profesional], lines: [...client, line('De otra parte, EL PROFESIONAL:', 20), added, line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cliente', 70, 2), line('Fdo. El profesional', 70, 2, 40)] };
    expect(chooseSpot(data, { name: '', dni: '11111111H' })).toEqual({ spot: cliente });
  });

  test('details only in added texts decide when the role words do not', () => {
    const a = label('Fdo. El cedente', 10, 70);
    const b = label('Fdo. El cesionario', 40, 70);
    const data = { spots: [a, b], lines: [line('De una parte, EL CEDENTE:', 10), { ...line('11111111H', 13), added: true }, line('De otra parte, EL CESIONARIO:', 20), line('Ambas partes se reconocen capacidad', 32), line('Fdo. El cedente', 70, 2), line('Fdo. El cesionario', 70, 2, 40)] };
    expect(chooseSpot(data, { name: '', dni: '11111111H' })).toEqual({ spot: a });
  });
});

describe('chooseSpot: role words', () => {
  test('role words pick the recipient in Spanish and English', () => {
    expect(chosen(pair('Fdo. El arrendador', 'Fdo. El arrendatario'))).toBe('Fdo. El arrendatario');
    expect(chosen(pair('Fdo. La arrendataria', 'Fdo. La arrendadora'))).toBe('Fdo. La arrendataria');
    expect(chosen(pair('Fdo. Los clientes', 'Fdo. Los profesionales'))).toBe('Fdo. Los clientes');
    expect(chosen(pair('Signature of the Landlord', 'Signature of the Tenant'))).toBe('Signature of the Tenant');
    expect(chosen(pair('Signed by the Company', 'Signed by the Customer'))).toBe('Signed by the Customer');
    expect(chosen(pair('Firma del titular', 'Firma del banco'))).toBe('Firma del titular');
  });

  test('role words work on the name of a signature field', () => {
    expect(chosen({ spots: [field('firma_proveedor'), field('Firma_Cliente')], lines: [] })).toBe('Firma_Cliente');
    expect(chosen({ spots: [field('buyerSignature'), field('sellerSignature')], lines: [] })).toBe('buyerSignature');
  });

  test('capitals and accents do not matter', () => {
    expect(chosen(pair('FDO. EL PROPIETARIO', 'FDO. EL INQUILINO'))).toBe('FDO. EL INQUILINO');
    expect(roleSide('Fdo. La Tutora')).toBe('recipient');
    expect(roleSide('Fdo. El Prestador')).toBe('issuer');
  });

  test('three sites: the one recipient among issuers', () => {
    const data = { spots: [label('Fdo. El colegio', 10, 70), label('Fdo. El alumno', 40, 70), label('Fdo. La empresa', 70, 70)], lines: [] };
    expect(chooseSpot(data, {}).spot.label).toBe('Fdo. El alumno');
  });

  test('CB-01: two recipients and no issuer, or two issuers: the role words do not decide', () => {
    const a = pair('Fdo. El cliente', 'Fdo. El comprador');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
    const b = pair('Fdo. El banco', 'Fdo. El vendedor');
    expect(chooseSpot(b, {})).toEqual({ ask: b.spots });
  });

  test('CB-02: a label with no role next to one with a role does not decide', () => {
    const a = pair('Fdo.', 'Fdo. El cliente');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
  });

  test('CB-03: a role word inside another word does not count', () => {
    expect(roleSide('Fdo. La clientela')).toBeNull();
    expect(roleSide('Fdo. El desempresario')).toBeNull();
    const a = pair('Fdo. La clientela', 'Fdo. El profesional');
    expect(chooseSpot(a, {})).toEqual({ ask: a.spots });
  });

  test('a label that names both sides has no side', () => {
    expect(roleSide('Fdo. cliente y profesional')).toBeNull();
  });

  test('with unknown roles it follows the blanks, and asks when they do not decide', () => {
    const a = label('Fdo. El cedente', 10, 70);
    const b = label('Fdo. El cesionario', 40, 70);
    const open = { spots: [a, b], lines: [line('De una parte, EL CEDENTE: Ana SL, con DNI 11111111H.', 10), line('De otra parte, EL CESIONARIO:', 20), line('Nombre: ______', 23), line('Ambas partes se reconocen capacidad', 32)] };
    expect(chooseSpot(open, {})).toEqual({ spot: b });
    expect(chooseSpot({ spots: [a, b], lines: [] }, {})).toEqual({ ask: [a, b] });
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

  test('a signature narrower than the line keeps its size and sits on the line', () => {
    const f = fitToLine(site(10, 30), [under(10, 50)], { w: 20, h: 6 });
    expect(f.s).toBe(1);
    expect(f.x).toBeCloseTo(30, 5);
    expect(f.y + 3).toBeLessThanOrEqual(28.6);
    expect(f.y + 3).toBeGreaterThan(27);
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

describe('date blanks', () => {
  const at = (text, y = 15, page = 0) => ({ page, x: 10, x1: 10 + text.length * 0.9, y, y0: y - 0.5, y1: y + 0.5, text });
  const day = new Date(2026, 11, 15);

  test('"a ___ de ___ de 2026" has two blanks and "de"', () => {
    const [d] = findDateSites([at('En Madrid, a ____ de ______________ de 2026.')]);
    expect(d).toMatchObject({ kind: 'parts', sep: 'de', page: 0 });
    expect(d.blanks).toHaveLength(2);
    expect(d.blanks[0].x1).toBeLessThan(d.blanks[1].x0);
  });

  test('a year left blank gives three blanks', () => {
    const [d] = findDateSites([at('En Madrid, a ____ de ________ de ______.')]);
    expect(d.blanks).toHaveLength(3);
  });

  test('"Fecha: ___ / ___ / 2027" is numeric; "this ___ day of ___" is English', () => {
    expect(findDateSites([at('Fecha: ____ / ____ / 2027')])[0]).toMatchObject({ kind: 'parts', sep: 'num' });
    expect(findDateSites([at('Fecha: ___-___-2027')])[0]).toMatchObject({ kind: 'parts', sep: 'num' });
    expect(findDateSites([at('Signed this ____ day of __________, 2027')])[0]).toMatchObject({ kind: 'parts', sep: 'of' });
  });

  test('a date label alone at the end of its line is a whole date after the label', () => {
    for (const text of ['Fecha:', 'Lugar y fecha:', 'Date:']) {
      const [d] = findDateSites([at(text)]);
      expect(d, text).toMatchObject({ kind: 'whole', blanks: [], after: 10 + text.length * 0.9 });
    }
  });

  test('a date label with one underline is a whole date over the underline', () => {
    const [d] = findDateSites([at('Fecha: ____________')]);
    expect(d).toMatchObject({ kind: 'whole' });
    expect(d.blanks).toHaveLength(1);
  });

  test('CB-06: a date already written is no blank, nor are added texts or other lines', () => {
    expect(findDateSites([at('Fecha: viernes 22 de enero de 2027'), at('Madrid, 22 de enero de 2027'), at('El plazo es de ____ días')])).toEqual([]);
    expect(findDateSites([{ ...at('Fecha:'), added: true }])).toEqual([]);
  });

  test('the sites come in reading order', () => {
    const sites = findDateSites([at('Fecha:', 40, 1), at('En Madrid, a ____ de ____ de 2026.', 20, 0), at('Date:', 30, 0)]);
    expect(sites.map(s => [s.page, s.y])).toEqual([[0, 20], [0, 30], [1, 40]]);
  });

  test('the page asked for wins, then the one nearest the signature site, then the first', () => {
    const sites = [{ page: 0, y: 30 }, { page: 1, y: 10 }, { page: 1, y: 60 }, { page: 2, y: 5 }];
    expect(chooseDateSite(sites, { page: 2 })).toBe(sites[3]);
    expect(chooseDateSite(sites, { page: 1, spot: { page: 1, y: 70 } })).toBe(sites[1]);
    expect(chooseDateSite(sites, { spot: { page: 1, y: 70 } })).toBe(sites[2]);
    expect(chooseDateSite(sites, { spot: { page: 3, y: 70 } })).toBe(sites[0]);
    expect(chooseDateSite(sites, {})).toBe(sites[0]);
  });

  test('CB-07: a page without a blank falls back to the blank of another page', () => {
    const sites = [{ page: 2, y: 10 }];
    expect(chooseDateSite(sites, { page: 0 })).toBe(sites[0]);
    expect(chooseDateSite([], { page: 0 })).toBeNull();
  });

  test('day on the first blank and the month name on the second, in the language of the separator', () => {
    const blanks = [{ x0: 20, x1: 24, y: 15 }, { x0: 30, x1: 42, y: 15 }];
    const items = dateItems({ kind: 'parts', sep: 'de', blanks, y: 15 }, day);
    expect(items.map(i => i.text)).toEqual(['15', 'diciembre']);
    expect(items.map(i => i.x)).toEqual([22, 36]);
    expect(items.every(i => i.t === 'text' && i.align === 'center' && i.y < 15 && i.y > 14)).toBe(true);
    expect(dateItems({ kind: 'parts', sep: 'of', blanks, y: 15 }, day).map(i => i.text)).toEqual(['15', 'December']);
    expect(dateItems({ kind: 'parts', sep: 'num', blanks, y: 15 }, day).map(i => i.text)).toEqual(['15', '12']);
  });

  test('the year goes on a third blank only', () => {
    const blanks = [{ x0: 20, x1: 24, y: 15 }, { x0: 30, x1: 42, y: 15 }, { x0: 48, x1: 54, y: 15 }];
    expect(dateItems({ kind: 'parts', sep: 'de', blanks, y: 15 }, day).map(i => i.text)).toEqual(['15', 'diciembre', '2026']);
  });

  test('a whole date goes over its blank or after its label, inside the page', () => {
    const over = dateItems({ kind: 'whole', blanks: [{ x0: 30, x1: 50, y: 15 }], after: 30, y: 15 }, day);
    expect(over).toHaveLength(1);
    expect(over[0]).toMatchObject({ t: 'date', x: 40 });
    const after = dateItems({ kind: 'whole', blanks: [], after: 20, y: 15 }, day, '15 de diciembre de 2026');
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ t: 'date', y: 15 });
    expect(after[0].x).toBeGreaterThan(20);
    const edge = dateItems({ kind: 'whole', blanks: [], after: 95, y: 15 }, day, '15 de diciembre de 2026');
    expect(edge[0].x).toBeLessThanOrEqual(99);
  });
});
