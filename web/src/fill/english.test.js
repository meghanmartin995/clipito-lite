/* The fill chat in English: answers and commands typed in English are read like the Spanish ones, and its lines have English text. */
import { describe, expect, test } from 'vitest';
import { commandKind, pickOption, replyKind } from '../replies.js';
import { readDetails } from './details-chat.js';
import { findDates, parseAnswer } from './fieldmap.js';
import { readDate } from './service.js';
import { FILL_EN, FILL_PATTERNS, DATE_ASK, GUIDE_SKIP, GUIDE_YES, questionEn } from './strings.js';
import { leftBlank } from './strings.js';
import { askMany as askManyLines, putLine as putLineOf } from './details-chat.js';

const tr = text => FILL_EN[text] ?? FILL_PATTERNS.reduce((out, [re, rp]) => out ?? (re.test(text) ? text.replace(re, rp) : null), null);

describe('fill chat in English', () => {
  test.each([
    ['yes', 'yes'], ['yeah', 'yes'], ['go ahead', 'yes'], ['skip', 'skip'], ["I don't know", 'skip'], ['next', 'skip'],
    ['stop', 'stop'], ["that's it", 'stop'], ['no thanks', 'no'], ['change', 'change'],
  ])('%s is a %s reply', (text, kind) => {
    expect(replyKind(text)).toBe(kind);
  });

  test('English commands are commands, a name or an address is not', () => {
    expect(commandKind('fill this in for me')).toBe('fill');
    expect(commandKind('please sign it')).toBe('other');
    expect(commandKind('now download it')).toBe('other');
    expect(commandKind('Lucía Gómez Pardo')).toBe('');
    expect(commandKind('I live at Calle Mayor 3')).toBe('');
  });

  test('a party named in English picks its chip', () => {
    expect(pickOption("I'm the tenant", ['Arrendador', 'Arrendatario'])).toBe(1);
    expect(pickOption('the landlord', ['Arrendador', 'Arrendatario'])).toBe(0);
  });

  test('details labelled in English', () => {
    expect(readDetails('My name is Lucía Gómez Pardo, my DNI is 48392716A', 'name').values).toEqual({ name: 'Lucía Gómez Pardo', dni: '48392716A' });
    expect(readDetails('email: lucia.gomez@ejemplo.es', 'email').values).toEqual({ email: 'lucia.gomez@ejemplo.es' });
  });

  test('dates in English', () => {
    const today = new Date(2026, 11, 17);
    expect(readDate('today', today)).toEqual(new Date(2026, 11, 17));
    expect(readDate('tomorrow', today)).toEqual(new Date(2026, 11, 18));
    expect(readDate('3 January 2027', today)).toEqual(new Date(2027, 0, 3));
    expect(readDate('January 3, 2027', today)).toEqual(new Date(2027, 0, 3));
  });

  test('the questions and chips have English text', () => {
    expect(FILL_EN[DATE_ASK]).toBe("Add today's date?");
    expect(FILL_EN[GUIDE_YES]).toBe('Yes');
    expect(FILL_EN[GUIDE_SKIP]).toBe('Skip');
    expect(tr('17 de diciembre de 2026')).toBe('17 December 2026');
    expect(tr(leftBlank(['iban', 'date']))).toBe('I left the IBAN and the date blank.');
    expect(tr(askManyLines(['dni', 'email']).split('\n')[0])).toBe('I still need your DNI or NIE and your email.');
    expect(tr(putLineOf(['name', 'dni'], { name: 'Lucía Gómez Pardo', dni: '48392716A' }))).toBe('Got Lucía Gómez Pardo and 48392716A.');
    expect(askManyLines(['name', 'dni', 'email']).split('\n').map(line => tr(line) ?? line)).toEqual([
      'To fill it in I need:', '· Full name', '· DNI or NIE', '· Email', 'Paste it all together, however you have it.',
    ]);
  });

  test('questions of the guided fill', () => {
    expect(questionEn('¿Quién es el arrendatario?')).toBe('Who is the tenant?');
    expect(questionEn('¿DNI del arrendatario?')).toBe("The tenant's DNI?");
    expect(questionEn('¿Correo y teléfono de la huésped?')).toBe("The guest's email and phone?");
    expect(questionEn('¿Eres el arrendador o el arrendatario?')).toBe('Are you the landlord or the tenant?');
    expect(questionEn('¿Fechas de entrada y salida?')).toBe('Check-in and check-out dates?');
    expect(tr('No lo he entendido. ¿Precio por noche?')).toBe("I didn't get that. Price per night?");
  });

  test('booking answers in English', () => {
    const today = new Date(2026, 11, 17);
    expect(findDates('from 23 to 27 December', today).map(d => d.value)).toEqual(['23/12/2026', '27/12/2026']);
    expect(findDates('December 23rd to December 27th', today).map(d => d.value)).toEqual(['23/12/2026', '27/12/2026']);
    const entries = [{ id: 'c', field: 'count', label: 'Número total de huéspedes (xA + xM = xT)' }, { id: 'p', field: 'price', label: 'Precio' }, { id: 'n', field: 'nights', label: 'Noches' }];
    expect(parseAnswer('2 adults and 1 child', entries, { today, current: ['c'] }).values).toEqual({ c: '2A + 1M = 3T' });
    expect(parseAnswer('90 a night, 4 nights', entries, { today, current: ['p'] }).values).toEqual({ p: '90,00', n: '4' });
  });
});
