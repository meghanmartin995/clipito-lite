import { beforeEach, describe, expect, test, vi } from 'vitest';
import { findSaved, saveSignature, saveInitials, saveStamp, forgetSaved, SIGNING_KEY } from './saved.js';

beforeEach(() => localStorage.clear());

describe('saved signing', () => {
  test('keeps the signature, the initials and the stamp together', () => {
    saveSignature({ text: 'Laura', ink: '#1f2a6b' });
    saveInitials('LM');
    saveStamp({ name: 'Estudio', cif: 'B1', city: 'Madrid' });
    expect(findSaved()).toEqual({ signature: { text: 'Laura', png: null, ink: '#1f2a6b' }, initials: 'LM', stamp: { shape: 'rect', ink: 'blue', name: 'Estudio', cif: 'B1', address: '', city: 'Madrid', phone: '' } });
  });

  test('forget removes everything', () => {
    saveInitials('LM');
    forgetSaved();
    expect(findSaved()).toBeNull();
  });

  test('an unreadable value is nothing saved', () => {
    localStorage.setItem(SIGNING_KEY, '{no');
    expect(findSaved()).toBeNull();
  });

  test('a browser that refuses to save makes the save throw', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(() => saveInitials('LM')).toThrow();
    vi.restoreAllMocks();
  });
});
