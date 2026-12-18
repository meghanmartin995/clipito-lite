/* Reads a PKCS#12 certificate file with node-forge. Infrastructure: no UI, no storage. */
import forge from 'node-forge';
import { binaryString } from './binary.js';
import { wrongPassword, noPrivateKey, unsupportedKey, notCertificate } from './errors.js';

const { pki, asn1, pkcs12 } = forge;

/* forge gives UTF8String names as raw bytes in a binary string («RepresentaciÃ³n»): turned back into text; anything else is kept. */
const utf8 = text => { try { return decodeURIComponent(escape(text)); } catch { return text; } };
const nameOf = subject => utf8(subject.getField('CN')?.value ?? subject.getField('O')?.value ?? subject.attributes.map(a => a.value).join(' '));
const sameKey = (a, b) => a.n.compareTo(b.n) === 0 && a.e.compareTo(b.e) === 0;
const PASSWORD_FAILED = /invalid password|mac could not be verified|failed to decrypt/i;

/* The leaf first, then the rest following who issued whom; whatever does not link keeps its order at the end. */
function orderChain(leaf, others) {
  const chain = [leaf];
  const rest = [...others];
  for (;;) {
    const last = chain[chain.length - 1];
    const next = rest.findIndex(c => c.subject.hash === last.issuer.hash && c !== last && last.subject.hash !== last.issuer.hash);
    if (next < 0) break;
    chain.push(rest.splice(next, 1)[0]);
  }
  return [...chain, ...rest];
}

/* bytes: Uint8Array of the .p12/.pfx. Returns { key, chain, holder, issuer, notBefore, notAfter }; chain[0] is the certificate of the key.
   Throws wrong_password, no_private_key, unsupported_key or not_certificate. */
export function readCertificate(bytes, password) {
  let p12;
  try {
    const root = asn1.fromDer(binaryString(bytes));
    p12 = pkcs12.pkcs12FromAsn1(root, password);
  } catch (e) {
    throw PASSWORD_FAILED.test(e?.message ?? '') ? wrongPassword(e) : notCertificate(e);
  }
  const keyBags = [...(p12.getBags({ bagType: pki.oids.pkcs8ShroudedKeyBag })[pki.oids.pkcs8ShroudedKeyBag] ?? []), ...(p12.getBags({ bagType: pki.oids.keyBag })[pki.oids.keyBag] ?? [])];
  const certs = (p12.getBags({ bagType: pki.oids.certBag })[pki.oids.certBag] ?? []).map(b => b.cert).filter(Boolean);
  if (!keyBags.length) {
    if (!certs.length) throw notCertificate();
    throw noPrivateKey();
  }
  const key = keyBags[0].key;
  if (!key || !key.n || !key.e) throw unsupportedKey();
  const leaf = certs.find(c => c.publicKey?.n && sameKey(c.publicKey, key));
  if (!leaf) throw notCertificate();
  return described(key, orderChain(leaf, certs.filter(c => c !== leaf)));
}

const described = (key, chain) => ({
  key,
  chain,
  holder: nameOf(chain[0].subject),
  issuer: nameOf(chain[0].issuer),
  notBefore: chain[0].validity.notBefore,
  notAfter: chain[0].validity.notAfter,
});

const toBytes = der => Uint8Array.from(der, c => c.charCodeAt(0));
const fromBytes = binaryString;

/* The private key as PKCS#8 DER bytes, to be encrypted. The caller zeroes them after use. */
export const keyBytes = key => toBytes(asn1.toDer(pki.wrapRsaPrivateKey(pki.privateKeyToAsn1(key))).getBytes());

/* The public chain as a list of DER bytes, chain[0] first. */
export const chainBytes = chain => chain.map(c => toBytes(asn1.toDer(pki.certificateToAsn1(c)).getBytes()));

/* The same shape as readCertificate, from the PKCS#8 bytes of the key and the DER chain. Throws not_certificate when they do not match. */
export function certificateFromParts(pkcs8, chainDer) {
  let key;
  let chain;
  try {
    key = pki.privateKeyFromAsn1(asn1.fromDer(fromBytes(pkcs8)));
    chain = chainDer.map(d => pki.certificateFromAsn1(asn1.fromDer(fromBytes(d))));
  } catch (e) { throw notCertificate(e); }
  if (!chain.length || !sameKey(chain[0].publicKey, key)) throw notCertificate();
  return described(key, chain);
}
