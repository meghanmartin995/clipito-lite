/* Revocation rule of the certificate module, before signing: revoked or expired stops the signature; unknown, a failed or
   slow API sign anyway. Application: no DOM, no network (the client is passed in); imports only the error catalog. */
import { CertificateError, expired } from './errors.js';

export const REVOKED = 'revoked';
export const UNCHECKED = 'No se pudo comprobar si el certificado está revocado';

const pad = n => String(n).padStart(2, '0');
const day = date => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;

/* «Este certificado está revocado (sustituido el 05/06/2026). Pide uno nuevo a la FNMT.» The FNMT only when it issued it. */
export function revokedText({ revokedAt, reason }, issuer = '') {
  const when = revokedAt && !Number.isNaN(new Date(revokedAt).getTime()) ? day(new Date(revokedAt)) : '';
  const how = when ? ` (${reason === 'superseded' ? 'sustituido' : 'revocado'} el ${when})` : '';
  const who = /FNMT/i.test(issuer) ? 'a la FNMT' : 'a quien te lo dio';
  return `Este certificado está revocado${how}. Pide uno nuevo ${who}.`;
}

/* text: what the panel and the compact field show instead of ERROR_TEXT. */
export function revoked(answer, issuer) {
  const e = new CertificateError(REVOKED, 'The certificate has been revoked');
  e.text = revokedText(answer, issuer);
  return e;
}

/* client: { check({ leaf, issuer }) }. Returns check(cert, { leaf, issuer, now }) -> 'good' | 'unknown', or throws revoked / expired.
   Good and revoked answers are kept per certificate for the session; unknown and failures are asked again next time. */
export function createRevocationCheck(client) {
  const known = new Map();
  return async function check(cert, { leaf, issuer, now = new Date() }) {
    const key = Array.from(leaf, b => b.toString(16).padStart(2, '0')).join('');
    let answer = known.get(key);
    if (!answer) {
      try { answer = await client.check({ leaf, issuer }); } catch { return 'unknown'; }
      if (answer.status !== 'unknown') known.set(key, answer);
    }
    if (answer.status === 'revoked') throw revoked(answer, cert.issuer);
    if (answer.notAfter && now.getTime() > new Date(answer.notAfter).getTime()) throw expired(new Date(answer.notAfter));
    return answer.status;
  };
}
