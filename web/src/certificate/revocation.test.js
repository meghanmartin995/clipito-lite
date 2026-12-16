import { describe, expect, test, vi } from 'vitest';
import { createRevocationCheck, revokedText, REVOKED } from './revocation.js';
import { CertificateError, EXPIRED } from './errors.js';

const leaf = new Uint8Array([0x30, 1, 2]);
const issuer = new Uint8Array([0x30, 9]);
const cert = { issuer: 'AC FNMT Usuarios' };
const NOW = new Date('2026-12-16T10:00:00Z');
const fakeClient = answer => ({ check: vi.fn(async () => (typeof answer === 'function' ? answer() : answer)) });

describe('revocation check', () => {
  test('good signs and asks the API with the leaf and its issuer', async () => {
    const client = fakeClient({ status: 'good', notAfter: '2028-01-01T00:00:00Z' });
    expect(await createRevocationCheck(client)(cert, { leaf, issuer, now: NOW })).toBe('good');
    expect(client.check).toHaveBeenCalledWith({ leaf, issuer });
  });

  test('revoked throws the FNMT message with the date', async () => {
    const client = fakeClient({ status: 'revoked', revokedAt: '2026-06-05T10:00:00Z', reason: 'superseded', notAfter: '2028-01-01T00:00:00Z' });
    const error = await createRevocationCheck(client)(cert, { leaf, issuer, now: NOW }).catch(e => e);
    expect(error).toBeInstanceOf(CertificateError);
    expect(error.code).toBe(REVOKED);
    expect(error.text).toBe('Este certificado está revocado (sustituido el 05/06/2026). Pide uno nuevo a la FNMT.');
  });

  test('expired for the API throws the existing expired error', async () => {
    const client = fakeClient({ status: 'good', notAfter: '2026-01-01T00:00:00Z' });
    const error = await createRevocationCheck(client)(cert, { leaf, issuer, now: NOW }).catch(e => e);
    expect(error.code).toBe(EXPIRED);
    expect(error.notAfter).toEqual(new Date('2026-01-01T00:00:00Z'));
  });

  test('unknown, a failure or a timeout sign anyway and are asked again', async () => {
    const unknown = fakeClient({ status: 'unknown', notAfter: '2028-01-01T00:00:00Z' });
    const check = createRevocationCheck(unknown);
    expect(await check(cert, { leaf, issuer, now: NOW })).toBe('unknown');
    expect(await check(cert, { leaf, issuer, now: NOW })).toBe('unknown');
    expect(unknown.check).toHaveBeenCalledTimes(2);
    const failing = fakeClient(() => { throw new Error('cert-status: timed out'); });
    expect(await createRevocationCheck(failing)(cert, { leaf, issuer, now: NOW })).toBe('unknown');
  });

  test('good and revoked are kept per certificate for the session', async () => {
    const client = fakeClient({ status: 'revoked', revokedAt: '2026-06-05T10:00:00Z', notAfter: '2028-01-01T00:00:00Z' });
    const check = createRevocationCheck(client);
    await expect(check(cert, { leaf, issuer, now: NOW })).rejects.toThrow();
    await expect(check(cert, { leaf, issuer, now: NOW })).rejects.toThrow();
    expect(client.check).toHaveBeenCalledTimes(1);
    const good = fakeClient({ status: 'good', notAfter: '2028-01-01T00:00:00Z' });
    const other = createRevocationCheck(good);
    await other(cert, { leaf, issuer, now: NOW });
    await other(cert, { leaf: new Uint8Array([0x30, 7]), issuer, now: NOW });
    await other(cert, { leaf, issuer, now: NOW });
    expect(good.check).toHaveBeenCalledTimes(2);
  });

  test('the message names the FNMT only for its certificates and words other reasons plainly', () => {
    expect(revokedText({ revokedAt: '2026-06-05T10:00:00Z', reason: 'keyCompromise' }, 'Otra CA')).toBe('Este certificado está revocado (revocado el 05/06/2026). Pide uno nuevo a quien te lo dio.');
    expect(revokedText({}, 'AC FNMT Usuarios')).toBe('Este certificado está revocado. Pide uno nuevo a la FNMT.');
  });
});
