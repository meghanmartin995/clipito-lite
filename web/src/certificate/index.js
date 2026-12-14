/* Public API of the certificate module and its composition root: builds the panel, reads the file, checks it and signs.
   The password and the private key are local variables of one call: nothing here keeps them. */
import { createPanelView } from './view.js';
import { checkValidity, stampLines, certificateSummary, isCertificateName, stillSigned, formatStampDate } from './service.js';
import { readCertificate } from './p12-reader.js';
import { signPdf } from './pdf-signer.js';
import { findStoredCertificate, storeCertificate, forgetCertificate as forgetStored } from './certificate-store.js';
import { notCertificate, CertificateError, STORAGE_FAILED } from './errors.js';
import { captureError } from '../sentry.js';
import { TITLE, SIGN, CANCEL, SIGNED, SIGNED_NOT_SAVED, INVALID, ERROR_TEXT, GENERIC } from './strings.js';

export { CERT_EN } from './strings.js';
export { isCertificateName };

let host = null;
let signed = null; // { key, docId, bytes }: the signed PDF of the document as it was signed
let noticed = null;
let summary = '';

const platform = () => (/Win/i.test(globalThis.navigator?.platform || globalThis.navigator?.userAgent || '') ? 'windows' : 'mac');

async function refreshSummary() {
  try {
    const saved = await findStoredCertificate();
    summary = saved ? certificateSummary(saved) : '';
  } catch (e) {
    summary = '';
  }
}

/* host: { isReal(), docKey(), docId(), signSite() -> { page, x, y } | null, placeStamp() -> Promise<{ page, x, y } | null>,
   addStamp({ page, x, y, lines }) -> item, removeStamp(item), pdfFor() -> Promise<{ bytes, page }>, modal(html) -> element, close(),
   toast(text, canUndo), whyNot() -> text | '' (no signing now), signProto(placeByHand) }. */
export function setupCertificate(given) {
  host = given;
  signed = null;
  noticed = null;
  return refreshSummary();
}

/* The saved PDF signed with the certificate when the document still is what was signed; null otherwise. */
export const findSignedPdf = docKey => (signed && stillSigned(signed.key, docKey) ? signed.bytes : null);

/* Called after each render of a real document: warns once when a signed document has changed. */
export function noticeChange(docKey, docId) {
  if (!signed || signed.docId !== docId) return;
  if (stillSigned(signed.key, docKey)) { noticed = null; return; }
  if (noticed === docKey) return;
  noticed = docKey;
  host.toast(INVALID, true);
}

/* The line of Tus datos: holder, issuer and expiry of the saved certificate, or ''. */
export const findCertificateSummary = () => summary;

export async function forgetCertificate() {
  summary = '';
  try { await forgetStored(); } catch (e) { captureError(e); }
}

async function keep(source, cert) {
  if (!source.fresh) return true;
  try {
    await storeCertificate({ bytes: source.bytes, fileName: source.fileName, holder: cert.holder, issuer: cert.issuer, notAfter: cert.notAfter });
    await refreshSummary();
    return true;
  } catch (e) {
    if (!(e instanceof CertificateError) || e.code !== STORAGE_FAILED) throw e;
    return false;
  }
}

async function signWith({ file, password, at, placeByHand }) {
  let source;
  if (file) source = { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name, fresh: true };
  else {
    const saved = await findStoredCertificate();
    if (!saved) throw notCertificate();
    source = { bytes: saved.bytes, fileName: saved.fileName, fresh: false };
  }
  if (!isCertificateName(source.fileName)) throw notCertificate();
  const cert = readCertificate(source.bytes, password);
  checkValidity(cert, new Date());
  if (!host.isReal()) {
    const stored = await keep(source, cert);
    if (!stored) host.toast(SIGNED_NOT_SAVED);
    host.signProto(placeByHand);
    return true;
  }
  const place = at ?? (await host.signSite()) ?? (await host.placeStamp());
  if (!place) return false;
  const signedAt = new Date();
  const item = host.addStamp({ page: place.page, x: place.x, y: place.y, lines: stampLines(cert.holder, signedAt) });
  try {
    const { bytes, page } = await host.pdfFor();
    const out = await signPdf(bytes, { key: cert.key, chain: cert.chain, page, name: cert.holder, signedAt });
    signed = { key: host.docKey(), docId: host.docId(), bytes: out };
    noticed = null;
  } catch (e) {
    host.removeStamp(item);
    throw e;
  }
  host.toast((await keep(source, cert)) ? SIGNED : SIGNED_NOT_SAVED, true);
  return true;
}

/* The panel inside a window: root gets the panel, button is the Firmar button. Returns { submit() -> Promise<boolean> }:
   true when signed (the window is closed), false when it stays open. opts: { at, placeByHand }. */
export function certificatePanel(root, button, file, opts = {}) {
  let ready = false;
  let busy = false;
  const view = createPanelView(root, { platform: platform(), onReady: ok => { ready = ok; button.disabled = !ok || busy; } });
  findStoredCertificate().then(saved => saved && { fileName: saved.fileName, holder: saved.holder }, () => null)
    .then(saved => view.show({ stored: saved, file: file ?? null }));

  async function submit() {
    if (busy || !ready) return false;
    busy = true;
    button.disabled = true;
    view.clearError();
    const { file: chosen, password } = view.current();
    try {
      const ok = await signWith({ file: chosen, password, at: opts.at, placeByHand: opts.placeByHand });
      if (ok) { view.clearPassword(); if (root.isConnected) host.close(); }
      return ok;
    } catch (e) {
      const known = e instanceof CertificateError && ERROR_TEXT[e.code];
      if (!known) captureError(e);
      const text = known ? ERROR_TEXT[e.code] : GENERIC;
      if (root.isConnected) view.showError(text, e.notAfter ? formatStampDate(e.notAfter).slice(0, 10) : '');
      else host.toast(text);
      return false;
    } finally {
      busy = false;
      button.disabled = !ready;
    }
  }
  return { submit };
}

/* The window of the certificate. opts: { file (dropped), fromMenu (+ Firma digital) }. */
export async function openCertificate({ file, fromMenu } = {}) {
  const why = host.whyNot();
  if (why) return host.toast(why);
  let at;
  if (fromMenu && host.isReal()) {
    at = await host.placeStamp();
    if (!at) return;
  }
  const s = host.modal(`<h2>${TITLE}</h2><div class="certbody"></div>
    <div class="actions"><button class="btn g" type="button" id="cx">${CANCEL}</button><button class="btn primary" type="button" id="cs" disabled>${SIGN}</button></div>`);
  const panel = certificatePanel(s.querySelector('.certbody'), s.querySelector('#cs'), file, { at, placeByHand: Boolean(fromMenu) });
  s.querySelector('#cx').onclick = () => host.close();
  s.querySelector('#cs').onclick = () => panel.submit();
}
