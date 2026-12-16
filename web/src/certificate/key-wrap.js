/* Encrypts and decrypts the private key of the certificate with a key derived from the PRF output of a passkey.
   Infrastructure: Web Crypto only (HKDF-SHA-256 to a non-extractable AES-GCM key). No storage, no UI.
   Nothing here keeps the PRF output, the derived key or the plaintext. */

const SALT = new TextEncoder().encode('clipito-certificate');
const INFO = new TextEncoder().encode('aes-256-gcm key v1');

const subtle = () => globalThis.crypto.subtle;

/* prf: the 32 bytes of the PRF output. Returns a non-extractable AES-GCM key. */
async function derive(prf) {
  const base = await subtle().importKey('raw', prf, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/* Encrypts plain (the PKCS#8 bytes) bound to aad (the credential id). Returns { iv, ciphertext } as Uint8Array. */
export async function wrapKey(prf, plain, aad) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await derive(prf);
  const ciphertext = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, plain));
  return { iv, ciphertext };
}

/* Decrypts what wrapKey gave. Throws when the PRF output, the IV, the ciphertext or aad do not match. */
export async function unwrapKey(prf, { iv, ciphertext }, aad) {
  const key = await derive(prf);
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, ciphertext));
}

/* The fixed input of the PRF, the same at creation and at each signature (the browser hashes it with its WebAuthn PRF prefix). */
export const PRF_SALT = new TextEncoder().encode('clipito-certificate-prf-v1');
