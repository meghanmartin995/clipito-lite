import { describe, expect, test } from 'vitest';
import { channelOf, cleanPhone, cleanEmail, codeDestination, codeWords, codeDigits, codeRows } from './code.js';

describe('the destination of the code', () => {
  test.each([
    ['612345678', '+34612345678'],
    ['612 34 56 78', '+34612345678'],
    ['+34 712-345-678', '+34712345678'],
    ['0034612345678', '+34612345678'],
    ['+44 7700 900123', '+447700900123'],
    ['912345678', null],
    ['hola', null],
  ])('%s is %s', (raw, phone) => expect(cleanPhone(raw)).toBe(phone));

  test('an address with @ is an email', () => {
    expect(channelOf('laura@example.com')).toBe('email');
    expect(channelOf('600 000 000')).toBe('sms');
    expect(cleanEmail(' laura@example.com ')).toBe('laura@example.com');
    expect(cleanEmail('laura@')).toBeNull();
  });

  test('only the channels the API has', () => {
    expect(codeDestination('612345678', ['sms', 'email'])).toEqual({ channel: 'sms', to: '+34612345678' });
    expect(codeDestination('laura@example.com', ['sms'])).toBeNull();
    expect(codeDestination('612345678', ['email'])).toBeNull();
    expect(codeDestination('912345678', ['sms'])).toBeNull();
  });

  test('the words follow the channels', () => {
    expect(codeWords(['sms', 'email']).label).toBe('Móvil o correo');
    expect(codeWords(['sms']).tip).toContain('por SMS.');
    expect(codeWords(['email'])).toMatchObject({ label: 'Correo' });
  });
});

test('the code field keeps six digits', () => {
  expect(codeDigits('12 34-56 78')).toBe('123456');
  expect(codeDigits('abc')).toBe('');
});

test('the record lines of the code', () => {
  expect(codeRows([
    { type: 'code_sent', at: '2026-12-16T10:00:00+00:00', channel: 'sms', to: '···678' },
    { type: 'code_verified', at: '2026-12-16T10:01:00+00:00', channel: 'sms', to: '···678' },
    { type: 'other', at: 'x', channel: 'sms', to: 'x' },
  ])).toEqual([
    { label: 'Código enviado', time: '2026-12-16T10:00:00+00:00', via: 'SMS a ···678' },
    { label: 'Código verificado', time: '2026-12-16T10:01:00+00:00', via: 'SMS a ···678' },
  ]);
  expect(codeRows(undefined)).toEqual([]);
});
