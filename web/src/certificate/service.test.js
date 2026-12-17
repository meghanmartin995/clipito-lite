import { describe, expect, test } from 'vitest';
import { checkValidity, stampLines, certificateSummary, exportSteps, isCertificateName, stillSigned, issuerShort } from './service.js';
import { CertificateError } from './errors.js';

describe('certificate service', () => {
  test('a certificate in its validity period passes; an expired one throws with its date', () => {
    const now = new Date('2026-12-14T10:00:00');
    expect(() => checkValidity({ notAfter: new Date('2027-01-01') }, now)).not.toThrow();
    try {
      checkValidity({ notAfter: new Date('2026-12-01') }, now);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(CertificateError);
      expect(e.code).toBe('expired');
      expect(e.notAfter).toEqual(new Date('2026-12-01'));
    }
  });

  test('the stamp uses AutoFirma\'s default text: holder CN, day and issuer CN', () => {
    expect(stampLines('MARTIN RUIZ LAURA - 12345678Z', 'AC FNMT Usuarios', new Date(2026, 11, 4, 9, 5)))
      .toEqual(['Firmado por MARTIN RUIZ LAURA - 12345678Z el día 04/12/2026 con un certificado emitido por AC FNMT Usuarios']);
  });

  test('the summary names holder, issuer and expiry', () => {
    expect(certificateSummary({ holder: 'Ada', issuer: 'FNMT', notAfter: new Date(2027, 2, 1) })).toBe('Ada (FNMT), caduca 01/03/2027');
  });

  test('export steps exist for mac and windows, and a copy is returned', () => {
    expect(exportSteps('mac').join(' ')).toMatch(/Acceso a Llaveros.*\.p12/s);
    expect(exportSteps('windows').join(' ')).toMatch(/certmgr.*\.pfx/s);
    expect(exportSteps('linux')).toEqual([]);
    exportSteps('mac').push('x');
    expect(exportSteps('mac')).not.toContain('x');
  });

  test('only .p12 and .pfx names are certificates', () => {
    expect(['a.p12', 'A.PFX', 'mi firma.Pfx'].every(isCertificateName)).toBe(true);
    expect(['a.pdf', 'p12', 'a.p12.txt', '', undefined].some(isCertificateName)).toBe(false);
  });

  test('a document is still signed only while its key is the signed one', () => {
    expect(stillSigned('k1', 'k1')).toBe(true);
    expect(stillSigned('k1', 'k2')).toBe(false);
    expect(stillSigned(null, null)).toBe(false);
    expect(stillSigned(undefined, undefined)).toBe(false);
  });
  test('the issuer in a few letters: FNMT for the Fábrica, else its name without AC', () => {
    expect(issuerShort('AC FNMT Usuarios')).toBe('FNMT');
    expect(issuerShort('AC Representación')).toBe('Representación');
    expect(issuerShort('Camerfirma Corporate Server II - 2015 Extra Long')).toBe('Camerfirma Corporate Se…');
    expect(issuerShort('')).toBe('');
  });
});
