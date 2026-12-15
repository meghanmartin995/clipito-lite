/* Test helper: a time-stamping authority made with node-forge. It signs an RFC 3161 TimeStampToken (CMS SignedData
   with a TSTInfo) over the digest it receives, with a certificate whose critical extendedKeyUsage is timeStamping.
   Nothing here is a real authority and nothing goes over the network. */
import forge from 'node-forge';

const { asn1, pki, md } = forge;
const { Class, Type } = asn1;
const DAY = 24 * 3600 * 1000;

const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  sha256: '2.16.840.1.101.3.4.2.1',
  rsa: '1.2.840.113549.1.1.1',
  policy: '1.2.3.4.1',
};

const oid = value => asn1.create(Class.UNIVERSAL, Type.OID, false, asn1.oidToDer(value).getBytes());
const seq = value => asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, value);
const set = value => asn1.create(Class.UNIVERSAL, Type.SET, true, value);
const octets = bytes => asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false, bytes);
const int = bytes => asn1.create(Class.UNIVERSAL, Type.INTEGER, false, bytes);
const tagged = (tag, constructed, value) => asn1.create(Class.CONTEXT_SPECIFIC, tag, constructed, value);
const algorithm = value => seq([oid(value), asn1.create(Class.UNIVERSAL, Type.NULL, false, '')]);
const attribute = (type, value) => seq([oid(type), set([value])]);
const der = node => asn1.toDer(node).getBytes();
const sha256 = bytes => md.sha256.create().update(bytes).digest().getBytes();
const toBinary = bytes => forge.util.binary.raw.encode(bytes);
const toBytes = binary => Uint8Array.from(binary, c => c.charCodeAt(0));

/* DER content of a non-negative INTEGER from a number or bigint. */
function unsignedInteger(value) {
  let hex = BigInt(value).toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  if (parseInt(hex.slice(0, 2), 16) >= 0x80) hex = `00${hex}`;
  return forge.util.hexToBytes(hex);
}

function issuerAndSerial(cert) {
  const tbs = pki.certificateToAsn1(cert).value[0].value;
  const hasVersion = tbs[0].tagClass === Class.CONTEXT_SPECIFIC;
  return seq([tbs[hasVersion ? 3 : 2], tbs[hasVersion ? 1 : 0]]);
}

function certificate({ cn, issuer, issuerKey, publicKey, serial, ca, extensions = [], days }) {
  const now = Date.now();
  const cert = pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = serial;
  cert.validity.notBefore = new Date(now - 400 * DAY);
  cert.validity.notAfter = new Date(now + days * DAY);
  const subject = [{ name: 'commonName', value: cn }, { name: 'organizationName', value: 'Test TSA' }, { name: 'countryName', value: 'ES' }];
  cert.setSubject(subject);
  cert.setIssuer(issuer ? issuer.subject.attributes : subject);
  cert.setExtensions(ca ? [{ name: 'basicConstraints', cA: true }, { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: true, digitalSignature: true }] : extensions);
  cert.sign(issuerKey, md.sha256.create());
  return cert;
}

/* options: { validityDays (3650 by default), serial }. Returns { root, certificate, rootPem, certificatePem, timestamp(digest, { nonce, genTime }) -> Uint8Array }.
   The digest is the SHA-256 the caller wants stamped (Uint8Array of 32 bytes); the result is the DER TimeStampToken. */
export function makeTestTsa({ validityDays = 3650 } = {}) {
  const rootPair = pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const tsaPair = pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const root = certificate({ cn: 'Raiz TSA de prueba', issuerKey: rootPair.privateKey, publicKey: rootPair.publicKey, serial: '0a', ca: true, days: validityDays + 30 });
  const cert = certificate({
    cn: 'Autoridad de sellado de prueba',
    issuer: root,
    issuerKey: rootPair.privateKey,
    publicKey: tsaPair.publicKey,
    serial: '0b',
    days: validityDays,
    extensions: [
      { name: 'keyUsage', critical: true, digitalSignature: true },
      { name: 'extKeyUsage', critical: true, timeStamping: true },
    ],
  });

  let counter = 0;
  function timestamp(digest, { nonce, genTime = new Date() } = {}) {
    counter += 1;
    const tstInfo = seq([
      int('\x01'),
      oid(OID.policy),
      seq([algorithm(OID.sha256), octets(toBinary(digest))]),
      int(String.fromCharCode(counter)),
      asn1.create(Class.UNIVERSAL, Type.GENERALIZEDTIME, false, asn1.dateToGeneralizedTime(genTime)),
      ...(nonce === undefined ? [] : [int(unsignedInteger(nonce))]),
    ]);
    const tstDer = der(tstInfo);
    const certHash = sha256(der(pki.certificateToAsn1(cert)));
    const attrs = [
      attribute(OID.contentType, oid(OID.tstInfo)),
      attribute(OID.messageDigest, octets(sha256(tstDer))),
      attribute(OID.signingCertificateV2, seq([seq([seq([octets(certHash)])])])),
    ].sort((a, b) => (der(a) < der(b) ? -1 : 1));
    const toSign = md.sha256.create().update(der(set(attrs)));
    const signature = tsaPair.privateKey.sign(toSign);
    const signerInfo = seq([
      int('\x01'),
      issuerAndSerial(cert),
      algorithm(OID.sha256),
      tagged(0, true, attrs),
      algorithm(OID.rsa),
      octets(signature),
    ]);
    const signedData = seq([
      int('\x03'),
      set([algorithm(OID.sha256)]),
      seq([oid(OID.tstInfo), tagged(0, true, [octets(tstDer)])]),
      tagged(0, true, [pki.certificateToAsn1(cert)]),
      set([signerInfo]),
    ]);
    return toBytes(der(seq([oid(OID.signedData), tagged(0, true, [signedData])])));
  }

  return { root, certificate: cert, rootPem: pki.certificateToPem(root), certificatePem: pki.certificateToPem(cert), timestamp };
}
