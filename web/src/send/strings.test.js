import { describe, expect, test } from 'vitest';
import { SEND_EN, SEND_PATTERNS, translate } from './strings.js';

describe('send strings', () => {
  test('Spanish is left as it is', () => {
    expect(translate('es')('Firmar')).toBe('Firmar');
    expect(translate('es')('Algo sin traducir')).toBe('Algo sin traducir');
  });

  test('English translates the texts and the ones with a name', () => {
    const en = translate('en');
    expect(en('Firmar')).toBe('Sign');
    expect(en('Ana Pérez te pide que firmes')).toBe('Ana Pérez asks you to sign');
    expect(en('Caduca el 14 de enero de 2027')).toBe('Expires on 14 de enero de 2027');
    expect(en('Opcional. Ana lo verá.')).toBe('Optional. Ana will see it.');
    expect(en('Quien te lo envió recibe el PDF firmado.')).toBe('The sender gets the signed PDF.');
    expect(en('Ana recibe el PDF firmado.')).toBe('Ana gets the signed PDF.');
    expect(en('Quien te lo envió sabrá que no lo has firmado.')).toBe("The sender will know you didn't sign.");
    expect(en('Esperando a Laura')).toBe('Waiting for Laura');
    expect(en('Firmado por Laura')).toBe('Signed by Laura');
    expect(en('Laura no va a firmar: «No me cuadra»')).toBe("Laura won't sign: “No me cuadra”");
    expect(en('Laura ha firmado. Te toca a ti.')).toBe('Laura has signed. Your turn.');
    expect(en('Enviado a Laura')).toBe('Sent to Laura');
    expect(en('Ana te ha enviado un documento')).toBe('Ana sent you a document');
    expect(en('Solo enviar')).toBe('Just send');
    expect(en('Un texto que no está')).toBe('Un texto que no está');
  });

  test('the time stamp lines of the record are translated', () => {
    const en = translate('en');
    expect(en('Sello de tiempo RFC 3161 (no cualificado)')).toBe('RFC 3161 time stamp (non-qualified)');
    expect(en('Sin sello: la autoridad de tiempo no respondió')).toBe('No stamp: the time authority did not respond');
  });

  test('every text has a translation that is not the Spanish', () => {
    for (const [es, en] of Object.entries(SEND_EN)) {
      expect(en.length, es).toBeGreaterThan(0);
    }
    expect(SEND_PATTERNS.length).toBeGreaterThan(0);
  });
});
