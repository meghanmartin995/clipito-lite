/* Test helper: self-signed certificates and .p12 files made with node-forge. Nothing here is a real certificate. */
import forge from 'node-forge';

const { pki, pkcs12, asn1 } = forge;
const keys = [];

/* Key pairs are slow to make: each slot is made once per test file. 2048 bits, as real certificates use. */
function keyPair(slot) {
  keys[slot] ??= pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  return keys[slot];
}

const attrs = cn => [{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Test' }, { name: 'countryName', value: 'ES' }];

function makeCert({ cn, issuer, issuerKey, publicKey, notBefore, notAfter, serial, ca }) {
  const cert = pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = serial;
  cert.validity.notBefore = notBefore;
  cert.validity.notAfter = notAfter;
  cert.setSubject(attrs(cn));
  cert.setIssuer(issuer ? issuer.subject.attributes : attrs(cn));
  if (ca) cert.setExtensions([{ name: 'basicConstraints', cA: true }]);
  cert.sign(issuerKey, forge.md.sha256.create());
  return cert;
}

const DAY = 24 * 3600 * 1000;

/* opts: { cn, password, expired, validityDays (365 by default), withKey, chain (1 for a lone self-signed certificate, 3 for leaf + intermediate + root), keySlot }.
   Returns { bytes: Uint8Array of the .p12, password, certificate: leaf, chain: [leaf, ...], key, cn }. */
export function makeTestCertificate({ cn = 'Ada Prueba', password = 'secreto-de-prueba', expired = false, validityDays = 365, withKey = true, chain = 1, keySlot = 0 } = {}) {
  const now = Date.now();
  const notBefore = new Date(now - 400 * DAY);
  const notAfter = new Date(expired ? now - 10 * DAY : now + validityDays * DAY);
  const certs = [];
  let key;
  if (chain === 1) {
    const pair = keyPair(keySlot);
    key = pair.privateKey;
    certs.push(makeCert({ cn, issuerKey: pair.privateKey, publicKey: pair.publicKey, notBefore, notAfter, serial: '01' }));
  } else {
    const rootPair = keyPair(keySlot + 1);
    const root = makeCert({ cn: 'Raiz de prueba', issuerKey: rootPair.privateKey, publicKey: rootPair.publicKey, notBefore, notAfter: new Date(now + Math.max(3650, validityDays + 30) * DAY), serial: '03', ca: true });
    const midPair = keyPair(keySlot + 2);
    const mid = makeCert({ cn: 'Intermedia de prueba', issuer: root, issuerKey: rootPair.privateKey, publicKey: midPair.publicKey, notBefore, notAfter: new Date(now + Math.max(3000, validityDays + 20) * DAY), serial: '02', ca: true });
    const leafPair = keyPair(keySlot);
    key = leafPair.privateKey;
    const leaf = makeCert({ cn, issuer: mid, issuerKey: midPair.privateKey, publicKey: leafPair.publicKey, notBefore, notAfter, serial: '01' });
    certs.push(leaf, mid, root);
  }
  const p12 = pkcs12.toPkcs12Asn1(withKey ? key : null, certs, password, { algorithm: '3des' });
  const bytes = Uint8Array.from(asn1.toDer(p12).getBytes(), c => c.charCodeAt(0));
  return { bytes, password, certificate: certs[0], chain: certs, key, cn };
}
