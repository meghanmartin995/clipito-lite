/* Reads a PKCS#12 certificate file with node-forge. Infrastructure: no UI, no storage. */
import forge from 'node-forge';
import { wrongPassword, noPrivateKey, unsupportedKey, notCertificate } from './errors.js';

const { pki, asn1, pkcs12 } = forge;

const nameOf = subject => subject.getField('CN')?.value ?? subject.getField('O')?.value ?? subject.attributes.map(a => a.value).join(' ');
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
    const root = asn1.fromDer(forge.util.binary.raw.encode(bytes));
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
  return {
    key,
    chain: orderChain(leaf, certs.filter(c => c !== leaf)),
    holder: nameOf(leaf.subject),
    issuer: nameOf(leaf.issuer),
    notBefore: leaf.validity.notBefore,
    notAfter: leaf.validity.notAfter,
  };
}
