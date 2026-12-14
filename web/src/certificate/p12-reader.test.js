import { describe, expect, test } from 'vitest';
import { readCertificate } from './p12-reader.js';
import { makeTestCertificate } from '../test-support/test-certificate.js';

const codeOf = fn => { try { fn(); } catch (e) { return e.code; } return null; };

describe('p12 reader', () => {
  test('reads holder, issuer, validity, key and chain', () => {
    const made = makeTestCertificate({ cn: 'Ada Prueba' });
    const read = readCertificate(made.bytes, made.password);
    expect(read.holder).toBe('Ada Prueba');
    expect(read.issuer).toBe('Ada Prueba');
    expect(read.notAfter.getTime()).toBeGreaterThan(Date.now());
    expect(read.notBefore.getTime()).toBeLessThan(Date.now());
    expect(read.key.n.toString(16)).toBe(made.key.n.toString(16));
    expect(read.chain).toHaveLength(1);
  });

  test('puts the certificate of the key first and follows the issuers', () => {
    const made = makeTestCertificate({ cn: 'Ada Prueba', chain: 3, keySlot: 3 });
    const read = readCertificate(made.bytes, made.password);
    expect(read.holder).toBe('Ada Prueba');
    expect(read.issuer).toBe('Intermedia de prueba');
    expect(read.chain.map(c => c.subject.getField('CN').value)).toEqual(['Ada Prueba', 'Intermedia de prueba', 'Raiz de prueba']);
  });

  test('a wrong password is wrong_password and keeps the cause', () => {
    const made = makeTestCertificate();
    let error;
    try { readCertificate(made.bytes, 'otra'); } catch (e) { error = e; }
    expect(error.code).toBe('wrong_password');
    expect(error.cause).toBeInstanceOf(Error);
    expect(error.message).not.toContain('otra');
  });

  test('a file with only the certificate is no_private_key', () => {
    const made = makeTestCertificate({ withKey: false });
    expect(codeOf(() => readCertificate(made.bytes, made.password))).toBe('no_private_key');
  });

  test('bytes that are not a PKCS#12 are not_certificate', () => {
    expect(codeOf(() => readCertificate(new TextEncoder().encode('hola, esto no es un certificado'), 'x'))).toBe('not_certificate');
    expect(codeOf(() => readCertificate(new Uint8Array(), 'x'))).toBe('not_certificate');
    const made = makeTestCertificate();
    expect(codeOf(() => readCertificate(made.bytes.slice(0, 40), made.password))).toBe('not_certificate');
  });

  test('neither the password nor the file end up in the error', () => {
    const made = makeTestCertificate();
    let error;
    try { readCertificate(made.bytes, 'clave-que-no-debe-salir'); } catch (e) { error = e; }
    expect(JSON.stringify([error.message, error.code])).not.toContain('clave-que-no-debe-salir');
  });
});
