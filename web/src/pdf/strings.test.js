import { describe, expect, test } from 'vitest';
import { CONVERTING, CONVERTER_WAKING, CONVERT_MESSAGES, PDF_EN } from './strings.js';
import { CONVERT_CODES, FILE_TOO_LARGE, UNSUPPORTED_TYPE, LIMIT_REACHED, CONVERSION_FAILED, CONVERTER_UNAVAILABLE, convertError } from './errors.js';

describe('conversion texts', () => {
  test('the error codes are the ones of the API contract', () => {
    expect([FILE_TOO_LARGE, UNSUPPORTED_TYPE, LIMIT_REACHED, CONVERSION_FAILED, CONVERTER_UNAVAILABLE]).toEqual([
      'file_too_large', 'unsupported_type', 'limit_reached', 'conversion_failed', 'converter_unavailable',
    ]);
    expect([...CONVERT_CODES].sort()).toEqual(['conversion_failed', 'converter_unavailable', 'file_too_large', 'limit_reached', 'unsupported_type']);
  });

  test.each(CONVERT_CODES)('%s has a Spanish message and an English translation', code => {
    expect(CONVERT_MESSAGES[code]).toEqual(expect.any(String));
    expect(CONVERT_MESSAGES[code].length).toBeGreaterThan(0);
    expect(PDF_EN[CONVERT_MESSAGES[code]]).toEqual(expect.any(String));
    expect(PDF_EN[CONVERT_MESSAGES[code]]).not.toBe(CONVERT_MESSAGES[code]);
  });

  test('the converting and waking notices are translated', () => {
    expect(PDF_EN[CONVERTING]).toBe('Converting…');
    expect(PDF_EN[CONVERTER_WAKING]).toContain('minute');
    expect(CONVERTER_WAKING).toContain('minuto');
  });

  test('convertError carries the code and keeps the cause', () => {
    const cause = new Error('red');
    const e = convertError(LIMIT_REACHED, cause);
    expect(e.name).toBe('PdfError');
    expect(e.code).toBe('limit_reached');
    expect(e.cause).toBe(cause);
  });
});
