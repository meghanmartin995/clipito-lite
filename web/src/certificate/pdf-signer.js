/* Adds a PAdES signature (ETSI.CAdES.detached, SHA-256, RSA) to a PDF. Infrastructure: pdf-lib, node-forge and signpdf only.
   The placeholder follows @signpdf/placeholder-pdf-lib but is written with @cantoo/pdf-lib; the CMS is built here
   because the stock signer adds signing-time and leaves out signing-certificate-v2 (PAdES B-B keeps the time in /M). */
import './buffer-global.js';
import forge from 'node-forge';
import { SignPdf } from '@signpdf/signpdf';
import { Signer, SUBFILTER_ETSI_CADES_DETACHED, DEFAULT_BYTE_RANGE_PLACEHOLDER, SIG_FLAGS } from '@signpdf/utils';
import { binaryString, CHUNK } from './binary.js';
import { PDFDocument, PDFName, PDFNumber, PDFString, PDFHexString } from '@cantoo/pdf-lib';

const { asn1, pki, md } = forge;
const { Class, Type } = asn1;

/* Bytes reserved for the CMS in /Contents: room for a chain like the FNMT's plus a timestamp token with its chain. */
export const SIGNATURE_BYTES = 32768;

const OID = {
  data: asn1.oidToDer(pki.oids.data).getBytes(),
  signedData: asn1.oidToDer(pki.oids.signedData).getBytes(),
  sha256: asn1.oidToDer(pki.oids.sha256).getBytes(),
  rsa: asn1.oidToDer(pki.oids.rsaEncryption).getBytes(),
  contentType: asn1.oidToDer(pki.oids.contentType).getBytes(),
  messageDigest: asn1.oidToDer(pki.oids.messageDigest).getBytes(),
  signingCertificateV2: asn1.oidToDer('1.2.840.113549.1.9.16.2.47').getBytes(),
  signatureTimeStamp: asn1.oidToDer('1.2.840.113549.1.9.16.2.14').getBytes(),
};

const seq = value => asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, value);
const set = value => asn1.create(Class.UNIVERSAL, Type.SET, true, value);
const oid = bytes => asn1.create(Class.UNIVERSAL, Type.OID, false, bytes);
const octets = bytes => asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false, bytes);
const nul = () => asn1.create(Class.UNIVERSAL, Type.NULL, false, '');
const int = bytes => asn1.create(Class.UNIVERSAL, Type.INTEGER, false, bytes);
const tagged = (n, constructed, value) => asn1.create(Class.CONTEXT_SPECIFIC, n, constructed, value);
const algorithm = bytes => seq([oid(bytes), nul()]);
const sha256 = bytes => md.sha256.create().update(bytes).digest().getBytes();
const der = node => asn1.toDer(node).getBytes();

/* The SHA-256 of bytes (Uint8Array) as a binary string, fed a slice at a time so no string of the whole PDF is made. */
function sha256Of(bytes) {
  const hash = md.sha256.create();
  for (let at = 0; at < bytes.length; at += CHUNK) hash.update(binaryString(bytes.subarray(at, at + CHUNK)));
  return hash.digest().getBytes();
}

/* The issuer and serial number exactly as the certificate encodes them. */
function issuerAndSerial(cert) {
  const tbs = cert.tbsCertificate.value;
  const at = tbs[0].tagClass === Class.CONTEXT_SPECIFIC ? 1 : 0; // skips the explicit version
  return { serial: tbs[at], issuer: tbs[at + 2] };
}

/* A signed attribute: SEQUENCE { type, SET { value } }. */
const attribute = (type, value) => seq([oid(type), set([value])]);

function signedAttributes(cert, digest) {
  const { serial, issuer } = issuerAndSerial(cert);
  const essCertId = seq([
    octets(sha256(der(pki.certificateToAsn1(cert)))), // sha256 is the default hash, so it is left out
    seq([seq([tagged(4, true, [issuer])]), serial]),
  ]);
  const attrs = [
    attribute(OID.contentType, oid(OID.data)),
    attribute(OID.messageDigest, octets(digest)),
    attribute(OID.signingCertificateV2, seq([seq([essCertId])])),
  ];
  // DER sorts the members of a SET by their encoding.
  return attrs.sort((a, b) => (der(a) < der(b) ? -1 : 1));
}

/* The CMS SignedData of a detached signature over content (Uint8Array). timestamp, when given, is
   async (digest: Uint8Array) => Uint8Array | null; its token goes in the unsigned attribute signature-time-stamp
   (RFC 3161 over the SHA-256 of the signature value). Returns { cms, timestamped }. */
async function buildCms(content, key, chain, timestamp) {
  const cert = chain[0];
  const { serial, issuer } = issuerAndSerial(cert);
  const attrs = signedAttributes(cert, sha256Of(content));
  const toSign = md.sha256.create().update(der(set(attrs)));
  const signature = key.sign(toSign);
  const build = unsigned => {
    const signerInfo = seq([
      int('\x01'),
      seq([issuer, serial]),
      algorithm(OID.sha256),
      tagged(0, true, attrs),
      algorithm(OID.rsa),
      octets(signature),
      ...(unsigned ? [tagged(1, true, [unsigned])] : []),
    ]);
    const signedData = seq([
      int('\x01'),
      set([algorithm(OID.sha256)]),
      seq([oid(OID.data)]),
      tagged(0, true, chain.map(c => pki.certificateToAsn1(c))),
      set([signerInfo]),
    ]);
    return der(seq([oid(OID.signedData), tagged(0, true, [signedData])]));
  };
  const plain = build(null);
  if (!timestamp) return { cms: plain, timestamped: false };
  let token = null;
  try {
    const digest = forge.util.binary.raw.decode(sha256(signature));
    token = await timestamp(digest);
  } catch {
    token = null;
  }
  if (!token) return { cms: plain, timestamped: false };
  let stamped;
  try {
    const tokenAsn1 = asn1.fromDer(binaryString(new Uint8Array(token)));
    stamped = build(attribute(OID.signatureTimeStamp, tokenAsn1));
  } catch {
    return { cms: plain, timestamped: false };
  }
  return stamped.length <= SIGNATURE_BYTES ? { cms: stamped, timestamped: true } : { cms: plain, timestamped: false };
}

class CmsSigner extends Signer {
  constructor(key, chain, timestamp) {
    super();
    this.key = key;
    this.chain = chain;
    this.timestamp = timestamp;
    this.timestamped = false;
  }

  /* Returns the CMS as a binary string. signpdf hands over the PDF without the /Contents placeholder. */
  async sign(pdfBuffer) {
    const { cms, timestamped } = await buildCms(new Uint8Array(pdfBuffer), this.key, this.chain, this.timestamp);
    this.timestamped = timestamped;
    return cms;
  }
}

function freeFieldName(doc) {
  const names = new Set(doc.getForm().getFields().map(f => f.getName()));
  let n = 1;
  while (names.has(`Signature${n}`)) n++;
  return `Signature${n}`;
}

/* Adds the signature field with the placeholder for /ByteRange and /Contents, and saves without object streams so signpdf finds them. */
async function withPlaceholder(bytes, pageIndex, name, signedAt) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  const placeholder = PDFName.of(DEFAULT_BYTE_RANGE_PLACEHOLDER);
  // ByteRange comes before Contents: signpdf looks for /Contents after the ByteRange.
  const signature = context.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: SUBFILTER_ETSI_CADES_DETACHED,
    ByteRange: [0, placeholder, placeholder, placeholder],
    Contents: PDFHexString.of('0'.repeat(SIGNATURE_BYTES * 2)),
    M: PDFString.fromDate(signedAt),
    ...(name ? { Name: PDFHexString.fromText(name) } : {}),
  });
  const form = doc.getForm();
  const page = doc.getPage(pageIndex);
  const widget = context.register(context.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    T: PDFString.of(freeFieldName(doc)),
    Rect: [0, 0, 0, 0],
    F: 4,
    V: context.register(signature),
    P: page.ref,
  }));
  page.node.addAnnot(widget);
  form.acroForm.addField(widget);
  form.acroForm.dict.set(PDFName.of('SigFlags'), PDFNumber.of(SIG_FLAGS.SIGNATURES_EXIST | SIG_FLAGS.APPEND_ONLY));
  return doc.save({ useObjectStreams: false, rewrite: true });
}

/* bytes: the PDF with the stamp already drawn. page: index of the page whose field holds the signature.
   key and chain come from readCertificate; chain[0] is the signer's certificate. timestamp: optional
   async (digest: Uint8Array) => Uint8Array | null, the RFC 3161 token for that digest. A missing, failing or oversized
   token leaves the signature without timestamp. Returns { bytes: Uint8Array, timestamped: boolean }. */
export async function signPdf(bytes, { key, chain, page = 0, name, signedAt, timestamp }) {
  const prepared = await withPlaceholder(bytes, page, name, signedAt);
  const signer = new CmsSigner(key, chain, timestamp);
  const signed = await new SignPdf().sign(Buffer.from(prepared), signer, signedAt);
  return { bytes: new Uint8Array(signed), timestamped: signer.timestamped };
}
