import { describe, expect, test } from 'vitest';
import { CERT_EN, ERROR_TEXT, SIGNED_NO_TIMESTAMP, SIGNED_NOT_SAVED_NO_TIMESTAMP, ADD_SHORT, ADD_ANOTHER, CERTIFICATES, REMOVE, REMOVED, UNDO } from './strings.js';
import { exportSteps } from './service.js';

describe('certificate strings', () => {
  test('every export step and error message has an English text', () => {
    for (const text of [...exportSteps('mac'), ...exportSteps('windows'), ...Object.values(ERROR_TEXT)]) expect(CERT_EN[text]).toBeTruthy();
  });
  test('the no-timestamp notices have an English text', () => {
    for (const text of [SIGNED_NO_TIMESTAMP, SIGNED_NOT_SAVED_NO_TIMESTAMP]) expect(CERT_EN[text]).toBeTruthy();
  });
  test('the labels of the list of certificates have an English text', () => {
    for (const text of [ADD_SHORT, ADD_ANOTHER, CERTIFICATES, REMOVE, REMOVED, UNDO]) expect(CERT_EN[text]).toBeTruthy();
  });
});
