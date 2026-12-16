/* Error catalog of the certificate module. Every failure carries a stable code and keeps its cause.
   Messages never carry the password, the private key or the bytes of the file. */
export const WRONG_PASSWORD = 'wrong_password';
export const NO_PRIVATE_KEY = 'no_private_key';
export const EXPIRED = 'expired';
export const NOT_CERTIFICATE = 'not_certificate';
export const UNSUPPORTED_KEY = 'unsupported_key';
export const STORAGE_FAILED = 'storage_failed';
export const TOUCH_CANCELLED = 'touch_cancelled';
export const TOUCH_FAILED = 'touch_failed';

export class CertificateError extends Error {
  constructor(code, message, cause) {
    super(message ?? code, cause === undefined ? undefined : { cause });
    this.name = 'CertificateError';
    this.code = code;
  }
}

export const wrongPassword = cause => new CertificateError(WRONG_PASSWORD, 'The password is not correct', cause);
export const noPrivateKey = cause => new CertificateError(NO_PRIVATE_KEY, 'The file has no private key', cause);
export const unsupportedKey = cause => new CertificateError(UNSUPPORTED_KEY, 'This type of certificate cannot be used', cause);
export const notCertificate = cause => new CertificateError(NOT_CERTIFICATE, 'The file is not a .p12 or .pfx certificate', cause);
export const storageFailed = cause => new CertificateError(STORAGE_FAILED, 'The certificate could not be saved in this browser', cause);
export const touchCancelled = cause => new CertificateError(TOUCH_CANCELLED, 'Touch ID was cancelled', cause);
export const touchFailed = cause => new CertificateError(TOUCH_FAILED, 'The key could not be unlocked with Touch ID', cause);

/* notAfter: the Date the certificate stopped being valid, for the message the view shows. */
export function expired(notAfter, cause) {
  const e = new CertificateError(EXPIRED, 'The certificate has expired', cause);
  e.notAfter = notAfter;
  return e;
}
