import { describe, expect, test } from 'vitest';
import { CERT_EN, ERROR_TEXT } from './strings.js';
import { exportSteps } from './service.js';

describe('certificate strings', () => {
  test('every export step and error message has an English text', () => {
    for (const text of [...exportSteps('mac'), ...exportSteps('windows'), ...Object.values(ERROR_TEXT)]) expect(CERT_EN[text]).toBeTruthy();
  });
});
