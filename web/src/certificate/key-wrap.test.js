// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { wrapKey, unwrapKey, PRF_SALT } from './key-wrap.js';
import { readCertificate, keyBytes, chainBytes, certificateFromParts } from './p12-reader.js';
import { makeTestCertificate } from '../test-support/test-certificate.js';

const prfOf = n => new Uint8Array(32).fill(n);
const credential = new Uint8Array([7, 7, 7, 1]);
const plain = new TextEncoder().encode('PKCS#8 bytes of the private key');

describe('key wrap', () => {
  test('unwrap gives back what wrap encrypted, and the ciphertext is not the plain bytes', async () => {
    const wrapped = await wrapKey(prfOf(1), plain, credential);
    expect(wrapped.iv).toHaveLength(12);
    expect(wrapped.ciphertext.length).toBe(plain.length + 16); // AES-GCM tag
    expect(Buffer.from(wrapped.ciphertext).includes(Buffer.from(plain))).toBe(false);
    expect(await unwrapKey(prfOf(1), wrapped, credential)).toEqual(plain);
  });

  test('each wrap uses a new IV', async () => {
    const a = await wrapKey(prfOf(1), plain, credential);
    const b = await wrapKey(prfOf(1), plain, credential);
    expect(a.iv).not.toEqual(b.iv);
    expect(a.ciphertext).not.toEqual(b.ciphertext);
  });

  test('another PRF output, another credential id or a changed ciphertext does not decrypt', async () => {
    const wrapped = await wrapKey(prfOf(1), plain, credential);
    await expect(unwrapKey(prfOf(2), wrapped, credential)).rejects.toThrow();
    await expect(unwrapKey(prfOf(1), wrapped, new Uint8Array([1]))).rejects.toThrow();
    const changed = wrapped.ciphertext.slice();
    changed[0] ^= 1;
    await expect(unwrapKey(prfOf(1), { iv: wrapped.iv, ciphertext: changed }, credential)).rejects.toThrow();
  });

  test('the PRF input is fixed', () => {
    expect(new TextDecoder().decode(PRF_SALT)).toBe('clipito-certificate-prf-v1');
  });

  test('the private key of a .p12 survives wrap and unwrap and signs as before', async () => {
    const made = makeTestCertificate({ cn: 'Ada Prueba', chain: 3, keySlot: 3 });
    const read = readCertificate(made.bytes, made.password);
    const wrapped = await wrapKey(prfOf(9), keyBytes(read.key), credential);
    const back = certificateFromParts(await unwrapKey(prfOf(9), wrapped, credential), chainBytes(read.chain));
    expect(back.key.n.toString(16)).toBe(read.key.n.toString(16));
    expect(back.key.d.toString(16)).toBe(read.key.d.toString(16));
    expect(back.chain.map(c => c.subject.getField('CN').value)).toEqual(['Ada Prueba', 'Intermedia de prueba', 'Raiz de prueba']);
    expect(back.holder).toBe('Ada Prueba');
    expect(back.issuer).toBe('Intermedia de prueba');
    expect(back.notAfter.getTime()).toBe(read.notAfter.getTime());
  });

  test('a key that does not match the chain is not_certificate', () => {
    const one = readCertificate(makeTestCertificate().bytes, makeTestCertificate().password);
    const other = makeTestCertificate({ cn: 'Otra', keySlot: 3 });
    const two = readCertificate(other.bytes, other.password);
    let error;
    try { certificateFromParts(keyBytes(one.key), chainBytes(two.chain)); } catch (e) { error = e; }
    expect(error?.code).toBe('not_certificate');
  });
});
