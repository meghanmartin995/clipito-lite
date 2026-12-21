import { describe, expect, test } from 'vitest';
import { dateValue, fillSpots, findSpots } from './service.js';

/* A text item 5 pt per character, so a blank's place is its share of the item. */
const item = (str, x = 50, y = 600, size = 10) => ({ str, x, y, w: str.length * 5, h: size, size });
const at = (str, i, x = 50) => x + str.indexOf('_', i) * 5;
const DAY = new Date(2026, 11, 15);
const EARLY = new Date(2026, 2, 5);
const dates = spots => spots.filter(s => s.key === 'date');

describe('date blanks in the text', () => {
  test('«a __ de ____ de 2026»: the day and the month go on their blanks, the printed year stays', () => {
    const text = 'En Madrid, a ____ de ______________ de 2026.';
    const spots = dates(findSpots({ text: [item(text)] }));
    expect(spots.map(s => [s.part, s.sep])).toEqual([['day', 'de'], ['month', 'de']]);
    expect(spots[0].x).toBeCloseTo(at(text, 0));
    expect(spots[1].x).toBeCloseTo(at(text, text.indexOf(' de ')));
    expect(fillSpots(spots, {}, [], DAY).map(f => f.value)).toEqual(['15', 'diciembre']);
    expect(fillSpots(spots, {}, [], EARLY).map(f => f.value)).toEqual(['5', 'marzo']);
  });

  test('«de 20___»: the blank after the printed «20» gets the last two digits, placed after the «20»', () => {
    const text = 'En Móstoles, a ____ de ______________ de 20___.';
    const spots = dates(findSpots({ text: [item(text)] }));
    expect(spots.map(s => s.part)).toEqual(['day', 'month', 'year']);
    expect(spots[2].x).toBeCloseTo(at(text, text.lastIndexOf('20')));
    expect(fillSpots(spots, {}, [], DAY).map(f => f.value)).toEqual(['15', 'diciembre', '26']);
  });

  test('a year left blank gets the year', () => {
    const spots = dates(findSpots({ text: [item('En Madrid, a ____ de ________ de ______.')] }));
    expect(fillSpots(spots, {}, [], DAY).map(f => f.value)).toEqual(['15', 'diciembre', '2026']);
  });

  test('«Fecha: __ / __ / ____» and «__/__/____» at the start of a line are numeric, with a zero in front', () => {
    for (const text of ['Fecha: ____ / ____ / 2026', 'Fecha: __/__/____', '__ / __ / ____', 'Fecha: ___-___-____']) {
      const spots = dates(findSpots({ text: [item(text)] }));
      expect(spots.every(s => s.sep === 'num'), text).toBe(true);
      expect(fillSpots(spots, {}, [], EARLY).map(f => f.value), text).toEqual(['05', '03', '2026'].slice(0, spots.length));
    }
  });

  test('«this __ day of ____» is English', () => {
    const spots = dates(findSpots({ text: [item('Signed this ____ day of __________, 2026')] }));
    expect(fillSpots(spots, {}, [], DAY).map(f => f.value)).toEqual(['15', 'December']);
  });

  test('«Fecha:» alone and «Fecha: ____» take the whole date; «Date:» in English', () => {
    expect(fillSpots(dates(findSpots({ text: [item('Fecha:')] })), {}, [], DAY).map(f => f.value)).toEqual(['15/12/2026']);
    expect(fillSpots(dates(findSpots({ text: [item('Fecha: ______________')] })), {}, [], DAY).map(f => f.value)).toEqual(['15/12/2026']);
    expect(fillSpots(dates(findSpots({ text: [item('Lugar y fecha:')] })), {}, [], DAY).map(f => f.value)).toEqual(['15/12/2026']);
    expect(fillSpots(dates(findSpots({ text: [item('Date: ______________')] })), {}, [], DAY).map(f => f.value)).toEqual(['15 December 2026']);
  });

  test('a label and its date blanks in two texts of one line', () => {
    const spots = dates(findSpots({ text: [item('Fecha:', 50), item('____ / ____ / 2026', 90)] }));
    expect(spots.map(s => s.part)).toEqual(['day', 'month']);
  });

  test('CB-06: a date of something else, a date already written and other blanks are no date', () => {
    const text = ['Fecha de nacimiento: __ / __ / ____', 'Fecha de nacimiento: ____________', 'Date of birth: __/__/____', 'Fecha: viernes 22 de enero de 2027.',
      'Madrid, 22 de enero de 2027', 'El plazo es de ____ días', 'Fecha de inicio:', 'Precio: ____ / mes'].map((t, i) => item(t, 50, 700 - i * 20));
    expect(dates(findSpots({ text }))).toEqual([]);
  });

  test('values by part', () => {
    expect(dateValue({ part: 'day', sep: 'de' }, EARLY)).toBe('5');
    expect(dateValue({ part: 'day', sep: 'num' }, EARLY)).toBe('05');
    expect(dateValue({ part: 'month', sep: 'num' }, EARLY)).toBe('03');
    expect(dateValue({ part: 'month', sep: 'of' }, EARLY)).toBe('March');
    expect(dateValue({ part: 'year', sep: 'de' }, EARLY)).toBe('2026');
    expect(dateValue({}, EARLY)).toBe('05/03/2026');
    expect(dateValue({ lang: 'en' }, EARLY)).toBe('5 March 2026');
  });

  test('a date the person typed stays', () => {
    const [spot] = dates(findSpots({ text: [item('Fecha:')] }));
    expect(fillSpots([spot], {}, [{ id: spot.id, value: '1/1/2027' }], DAY)[0].value).toBe('1/1/2027');
  });
});

describe('checkboxes', () => {
  const line = '[ ] DNI  [ ] NIE  [ ] Pasaporte';
  const checks = spots => spots.filter(s => s.key === 'check');

  test('only a box whose label names the saved DNI or NIE is ticked', () => {
    const spots = findSpots({ text: [item(line)] });
    expect(checks(spots).map(s => s.test)).toEqual(['dni', 'nie']);
    const dni = fillSpots(spots, { dni: '12345678Z' });
    expect(dni.map(f => [f.test, f.value])).toEqual([['dni', 'X']]);
    expect(dni[0].x).toBeCloseTo(50);
    expect(fillSpots(spots, { dni: 'X1234567L' }).map(f => [f.test, f.value])).toEqual([['nie', 'X']]);
    expect(fillSpots(spots, { dni: '' })).toEqual([]);
    expect(fillSpots(spots, { dni: '12345678A' })).toEqual([]); // a wrong letter is no DNI
  });

  test('boxes with any other label are left alone, and they are no detail to ask for', () => {
    const spots = findSpots({ text: [item('Raza: [ ] Común europeo  [ ] Persa  [ ] "No sabe, no contesta"'), item('☐ Acepto las condiciones', 50, 580), item('□ DNI/NIE', 50, 560)] });
    expect(checks(spots)).toEqual([]);
    expect(findSpots({ text: [item('☐ DNI  ☐ NIE')] }).map(s => s.test)).toEqual(['dni', 'nie']);
  });
});
