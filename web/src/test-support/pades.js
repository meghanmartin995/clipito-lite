/* Test helper: checks a signed PDF byte by byte, with its own reading of the ByteRange and the CMS (it uses nothing from certificate/). */
import forge from 'node-forge';

const { asn1, pki, md } = forge;
/* Bytes as a binary string, in pieces: one String.fromCharCode call over a whole PDF of a few hundred KB overflows the stack. */
const latin1 = bytes => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += forge.util.binary.raw.encode(bytes.subarray(i, i + 0x8000));
  return out;
};

const OIDS = {
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  signatureTimeStamp: '1.2.840.113549.1.9.16.2.14',
};

/* Reads the first signature of a signed PDF and checks it against the certificate.
   Returns { subFilter, byteRange, coversFile, digestMatches, signatureValid, certHashMatches, signedAttributes, hasSigningTime, unsignedAttributes, timestampToken (DER binary string or null), signatureValueDigest,
   certificates, modified, contentsBytes } (modified: the /M string). */
export function inspectSignature(pdfBytes, certificate) {
  const text = latin1(pdfBytes);
  const range = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(text);
  if (!range) throw new Error('No ByteRange');
  const byteRange = range.slice(1).map(Number);
  const [a, b, c, d] = byteRange;
  const contents = /\/Contents\s*<([0-9a-fA-F]*)>/.exec(text);
  const hex = contents[1];
  const gapStart = text.indexOf('<', text.indexOf('/Contents', range.index));
  const coversFile = a === 0 && b === gapStart && c === gapStart + hex.length + 2 && c + d === pdfBytes.length;
  const signed = text.slice(a, a + b) + text.slice(c, c + d);

  const der = forge.util.hexToBytes(hex);
  const cms = asn1.fromDer(der, { strict: false, parseAllBytes: false });
  const signedData = cms.value[1].value[0];
  const [, , , certsNode, signerInfos] = signedData.value;
  const certificates = certsNode.value.map(n => pki.certificateFromAsn1(n));
  const signerInfo = signerInfos.value[0];
  const attrsNode = signerInfo.value.find(n => n.tagClass === asn1.Class.CONTEXT_SPECIFIC && n.type === 0);
  const signature = signerInfo.value.filter(n => n.tagClass === asn1.Class.UNIVERSAL && n.type === asn1.Type.OCTETSTRING).pop().value;
  const attributes = Object.fromEntries(attrsNode.value.map(n => [asn1.derToOid(n.value[0].value), n.value[1].value[0]]));

  const digest = md.sha256.create().update(signed).digest().getBytes();
  const digestMatches = attributes[OIDS.messageDigest]?.value === digest;

  const set = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, attrsNode.value);
  const attrDigest = md.sha256.create().update(asn1.toDer(set).getBytes());
  let signatureValid = false;
  try { signatureValid = certificate.publicKey.verify(attrDigest.digest().getBytes(), signature); } catch { /* stays false */ }

  const unsignedNode = signerInfo.value.find(n => n.tagClass === asn1.Class.CONTEXT_SPECIFIC && n.type === 1);
  const unsignedAttributes = Object.fromEntries((unsignedNode?.value ?? []).map(n => [asn1.derToOid(n.value[0].value), n.value[1].value[0]]));
  const timestampNode = unsignedAttributes[OIDS.signatureTimeStamp];

  const ess = attributes[OIDS.signingCertificateV2];
  const certHash = ess?.value[0]?.value[0]?.value[0]?.value;
  const certHashMatches = certHash === md.sha256.create().update(asn1.toDer(pki.certificateToAsn1(certificate)).getBytes()).digest().getBytes();

  return {
    subFilter: /\/SubFilter\s*\/([^\s/<>[\]]+)/.exec(text)?.[1],
    byteRange,
    coversFile,
    digestMatches,
    signatureValid,
    certHashMatches,
    signedAttributes: Object.keys(attributes),
    unsignedAttributes: Object.keys(unsignedAttributes),
    timestampToken: timestampNode ? asn1.toDer(timestampNode).getBytes() : null,
    signatureValueDigest: md.sha256.create().update(signature).digest().getBytes(),
    hasSigningTime: OIDS.signingTime in attributes,
    certificates,
    modified: /\/M\s*\((D:[^)]*)\)/.exec(text)?.[1],
    contentsBytes: hex.length / 2,
  };
}

export { OIDS };
