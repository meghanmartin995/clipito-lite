import { describe, expect, test } from 'vitest';
import { chooseSpot } from './spots.js';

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
    expect(chooseSpot(contract, {})).toEqual({ spot: profesional });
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
    expect(chooseSpot(both, {})).toEqual({ ask: [cliente, profesional] });
  });
});
