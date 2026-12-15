import { beforeEach, describe, expect, test } from 'vitest';
import { forgetOwnKey } from './index.js';
import { OWN_KEY } from './own-key-store.js';

describe('forgetOwnKey', () => {
  beforeEach(() => localStorage.clear());

  test('forgetOwnKey clears the stored key', () => {
    localStorage.setItem(OWN_KEY, 'sk-ant-propia-123456');
    localStorage.setItem('clipito.ask-usage', '{"day":"2000-01-01","used":3}');
    forgetOwnKey();
    expect(localStorage.getItem(OWN_KEY)).toBeNull();
    expect(localStorage.getItem('clipito.ask-usage')).not.toBeNull(); // only the key goes
  });

  test('forgetOwnKey with no key saved does nothing and does not throw', () => {
    expect(() => forgetOwnKey()).not.toThrow();
    expect(localStorage.getItem(OWN_KEY)).toBeNull();
  });
});
