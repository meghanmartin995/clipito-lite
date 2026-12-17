/* Public API of the certificate module and its composition root: builds the panel, reads the file, checks it and signs.
   The password and the private key are local variables of one call: nothing here keeps them. With Recordar con Touch ID,
   the private key is kept only encrypted with a key derived from a passkey's PRF output, and Touch ID unlocks it for one signature. */
import { createPanelView, createQuickView } from './view.js';
import { checkValidity, stampLines, certificateSummary, isCertificateName, stillSigned, formatStampDate } from './service.js';
import { readCertificate, keyBytes, chainBytes, certificateFromParts } from './p12-reader.js';
import { signPdf } from './pdf-signer.js';
import { createTimestampClient } from './timestamp-client.js';
import { createCertStatusClient } from './cert-status-client.js';
import { createRevocationCheck, UNCHECKED } from './revocation.js';
import { getClientId } from '../client-id.js';
import { findStoredCertificate, listCertificates, listSaved, findChosenId, chooseCertificate, storeCertificate, forgetCertificate as forgetStored, restoreCertificate, findWrappedKey, storeWrappedKey } from './certificate-store.js';
import { touchIdAvailable, createPasskey, unlockPasskey } from './passkey.js';
import { wrapKey, unwrapKey } from './key-wrap.js';
import { notCertificate, touchFailed, CertificateError, STORAGE_FAILED, TOUCH_CANCELLED, TOUCH_FAILED } from './errors.js';
import { captureError } from '../sentry.js';
import { showStatus, CHECKING_CERTIFICATE, CHECKING_HINT, SIGNING, LONG_HINT, TIMESTAMPING, TIMESTAMP_HINT } from '../status/index.js';
import { TOUCH_NOT_KEPT, TITLE, SIGN, CANCEL, SIGNED, SIGNED_NOT_SAVED, SIGNED_NO_TIMESTAMP, SIGNED_NOT_SAVED_NO_TIMESTAMP, INVALID, ERROR_TEXT, GENERIC } from './strings.js';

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

/* host: { isReal(), docKey(), docId(), keepSigned({ key, bytes }) -> Promise (keeps the signed PDF; may reject), signSite() -> { page, x, y, spot } | null (no clear site) | false (the person closed the question about the side), placeStamp() -> Promise<{ page, x, y } | null> (a click),
   fitStamp(at, lines) -> Promise<{ page, x, y, s } | null> (where the stamp goes so it covers no text: at a site, at a click ({ click: true }) or, with neither, where there is room; null: no room),
   addStamp({ page, x, y, s, lines }) -> item, removeStamp(item), pdfFor() -> Promise<{ bytes, page }>, modal(html) -> element, close(),
   toast(text, canUndo), askFirst() -> Promise<boolean> (false: the person chose not to sign now), signProto(placeByHand),
   pageAt(page) -> the element of that page where items go (x and y in % of it), signedWarning() -> text | '' (the document already carries a digital signature) }. */
export function setupCertificate(given) {
  host = given;
  signed = null;
  noticed = null;
  return refreshSummary();
}

/* The saved PDF signed with the certificate when the document still is what was signed; null otherwise. */
export const findSignedPdf = (docKey, docId) => (signed && signed.docId === docId && stillSigned(signed.key, docKey) ? signed.bytes : null);

/* Makes a PDF kept by the host (a saved file reopened) the signed PDF of that document. */
export function rememberSignedPdf({ docId, key, bytes }) {
  signed = { key, docId, bytes };
  noticed = null;
}

/* Called after each render of a real document: warns once when a signed document has changed. */
export function noticeChange(docKey, docId) {
  if (!signed || signed.docId !== docId) return;
  if (stillSigned(signed.key, docKey)) { noticed = null; return; }
  if (noticed === docKey) return;
  noticed = docKey;
  host.toast(INVALID, true);
}

/* The line of Tus datos: holder, issuer and expiry of the certificate used last, or ''. */
export const findCertificateSummary = () => summary;

/* Olvidar todo: every saved certificate and its encrypted key leave this browser. */
export async function forgetCertificate() {
  summary = '';
  try { await forgetStored(); } catch (e) { captureError(e); }
}

/* The × of one certificate in the list: it leaves this browser with its encrypted key. Returns what Deshacer puts back (null: nothing deleted). */
async function removeOne(id) {
  try {
    const gone = await forgetStored(id);
    await refreshSummary();
    return gone;
  } catch (e) { captureError(e); return null; }
}

/* Deshacer of the ×: the certificate and its encrypted key come back as they were. */
async function undoRemove(gone) {
  try { await restoreCertificate(await gone); } catch (e) { captureError(e); }
  await refreshSummary();
}

/* Keeps a new certificate, or marks the saved one as used last. Returns { stored, id }: stored is false when this browser could not keep it. */
async function keep(source, cert) {
  try {
    const id = source.fresh
      ? await storeCertificate({ bytes: source.bytes, fileName: source.fileName, holder: cert.holder, issuer: cert.issuer, notAfter: cert.notAfter })
      : source.id ?? null;
    if (!source.fresh && id) await chooseCertificate(id);
    await refreshSummary();
    return { stored: true, id };
  } catch (e) {
    if (!(e instanceof CertificateError) || e.code !== STORAGE_FAILED) throw e;
    return { stored: !source.fresh, id: null };
  }
}

/* Asks /api/timestamp for the token; any failure is an expected case (authority down): no token, nothing reported. */
function timestampFunction() {
  const client = createTimestampClient({
    baseUrl: import.meta.env.VITE_API_URL || 'http://localhost:8000',
    fetch: (...args) => globalThis.fetch(...args),
    clientId: getClientId,
  });
  return async digest => {
    try { return await client.timestamp(digest); } catch { return null; }
  };
}

/* Asks /api/cert-status whether the certificate is revoked, about 4 s at most; kept per certificate for the session. */
const checkRevocation = createRevocationCheck(createCertStatusClient({
  baseUrl: import.meta.env.VITE_API_URL || 'http://localhost:8000',
  fetch: (...args) => globalThis.fetch(...args),
  clientId: getClientId,
}));

/* The encrypted key of a saved certificate (id, or the one used last), or null (none, or storage failed). */
async function findWrapped(id) {
  try { return await findWrappedKey(id); } catch { return null; }
}

/* Touch ID: unlocks the encrypted key in memory and returns the certificate as readCertificate does. The plain bytes are zeroed here.
   Throws touch_cancelled (nothing to report) or touch_failed. */
async function unlockCertificate(given, id) {
  const wrapped = given ?? (await findWrapped(id));
  if (!wrapped) throw touchFailed();
  const prf = await unlockPasskey(wrapped.credentialId);
  let plain;
  try {
    plain = await unwrapKey(prf, wrapped, wrapped.credentialId);
    return certificateFromParts(plain, wrapped.chain);
  } catch (e) {
    throw e instanceof CertificateError ? e : touchFailed(e);
  } finally {
    prf.fill(0);
    plain?.fill(0);
  }
}

let madePasskey = null; // { credentialId, prf } made on a click whose password was wrong: the next try uses it, so no second passkey is made

/* Creates the passkey (Touch ID): { credentialId, prf }, or null when the person cancels or the browser gives no PRF (signing goes on
   with the password, and nothing is kept). It is the first step of the click on Firmar: Safari only shows Touch ID while the click
   is fresh, not after reading the certificate and asking whether it is revoked. */
async function makePasskey() {
  if (madePasskey) return madePasskey;
  try {
    madePasskey = await createPasskey();
    return madePasskey;
  } catch (e) {
    if (!(e instanceof CertificateError) || ![TOUCH_CANCELLED, TOUCH_FAILED].includes(e.code)) captureError(e);
    if (e instanceof CertificateError && e.code === TOUCH_FAILED) host.toast(TOUCH_NOT_KEPT);
    return null;
  }
}

/* Encrypts the private key with the passkey's PRF. Returns the record to keep, or null. The PRF output is zeroed here. */
async function rememberKey(made, cert) {
  if (!made) return null;
  if (madePasskey === made) madePasskey = null;
  let plain;
  try {
    plain = keyBytes(cert.key);
    const { iv, ciphertext } = await wrapKey(made.prf, plain, made.credentialId);
    return { credentialId: made.credentialId, iv, ciphertext, chain: chainBytes(cert.chain) };
  } catch (e) {
    captureError(e);
    return null;
  } finally {
    made.prf.fill(0);
    plain?.fill(0);
  }
}

/* Keeps the encrypted key after the certificate is kept, next to it (saving the same certificate again deletes its old one). */
async function keepWrapped(record, kept) {
  if (!record || !kept.stored || !kept.id) return;
  try { await storeWrappedKey(record, kept.id); } catch (e) { if (!(e instanceof CertificateError) || e.code !== STORAGE_FAILED) captureError(e); }
}

/* The status line while signing, in the window (mount) or floating (null): say(text, hint) shows or changes it, say() removes it. */
function signingStatus(mount) {
  let status = null;
  return (text, hint = '') => {
    if (!text) { status?.close(); status = null; } else if (status) status.update({ text, hint }); else status = showStatus({ text, hint, mount: mount ?? undefined });
  };
}

let signing = 0; // signatures under way: the field or window that started one may be gone (the page drew again), but it is not over

/* certId: the saved certificate to sign with (the one used last without it). touch: true, or the encrypted key already read, to sign with Touch ID instead of the password.
   say(text, hint) tells each step (checking the certificate, signing, the timestamp); say() while it waits for the person. */
async function signWith(options) {
  signing++;
  try { return await signOnce(options); } finally { signing--; }
}

async function signOnce({ file, certId, password, at, placeByHand, remember, touch, say = () => {} }) {
  let source;
  let cert;
  let wrapped = null;
  // Touch ID first, while the click is fresh (Safari asks for one); the key is encrypted with it once the password has opened it
  const passkey = remember && !touch ? await makePasskey() : null;
  if (touch) {
    source = { fresh: false, id: certId ?? (await findChosenId().catch(() => null)) };
    cert = await unlockCertificate(touch === true ? null : touch, source.id);
  } else {
    if (file) source = { bytes: new Uint8Array(await file.arrayBuffer()), fileName: file.name, fresh: true };
    else {
      const saved = await findStoredCertificate(certId);
      if (!saved) throw notCertificate();
      source = { bytes: saved.bytes, fileName: saved.fileName, fresh: false, id: saved.id };
    }
    if (!isCertificateName(source.fileName)) throw notCertificate();
    cert = readCertificate(source.bytes, password);
  }
  say(CHECKING_CERTIFICATE, CHECKING_HINT);
  checkValidity(cert, new Date());
  // every route to a certificate signature comes here: revoked (or expired for the issuer) stops it, unknown signs with a note
  const [leaf, issuer] = chainBytes(cert.chain);
  const unchecked = (await checkRevocation(cert, { leaf, issuer: issuer ?? null })) === 'unknown';
  say();
  if (passkey) wrapped = await rememberKey(passkey, cert);
  if (!host.isReal()) {
    const kept = await keep(source, cert);
    await keepWrapped(wrapped, kept);
    if (!kept.stored) host.toast(SIGNED_NOT_SAVED);
    host.signProto(placeByHand);
    return true;
  }
  const site = at ?? (await host.signSite());
  if (site === false) return false;
  const signedAt = new Date();
  const lines = stampLines(cert.holder, cert.issuer, signedAt);
  // the stamp's place and size are decided here, before signing: the signature covers the page as it is drawn
  const place = (await host.fitStamp(site, lines)) ?? (await fitAtClick(lines));
  if (!place) return false;
  await host.reveal?.(place); // the page shows the site before the stamp goes there
  const item = host.addStamp({ page: place.page, x: place.x, y: place.y, s: place.s, lines });
  let timestamped = false;
  try {
    say(SIGNING, LONG_HINT);
    const { bytes, page } = await host.pdfFor();
    const stamp = timestampFunction();
    const timestamp = digest => { say(TIMESTAMPING, TIMESTAMP_HINT); return stamp(digest); };
    const out = await signPdf(bytes, { key: cert.key, chain: cert.chain, page, name: cert.holder, signedAt, timestamp });
    timestamped = out.timestamped;
    signed = { key: host.docKey(), docId: host.docId(), bytes: out.bytes };
    noticed = null;
  } catch (e) {
    host.removeStamp(item);
    throw e;
  }
  try { await host.keepSigned?.({ key: signed.key, bytes: signed.bytes }); } catch (e) { captureError(e); }
  const kept = await keep(source, cert);
  const stored = kept.stored;
  await keepWrapped(wrapped, kept);
  const notice = timestamped ? (stored ? SIGNED : SIGNED_NOT_SAVED) : (stored ? SIGNED_NO_TIMESTAMP : SIGNED_NOT_SAVED_NO_TIMESTAMP);
  host.toast(unchecked ? `${notice}. ${UNCHECKED}` : notice, true);
  return true;
}

/* No room for the stamp anywhere: the person clicks where it goes, and it is fitted there. null when they cancel. */
async function fitAtClick(lines) {
  const click = await host.placeStamp();
  return click ? host.fitStamp({ ...click, click: true }, lines) : null;
}

/* The panel inside a window: root gets the panel, button is the Firmar button. Returns { submit() -> Promise<boolean> }:
   true when signed (the window is closed), false when it stays open. opts: { at, placeByHand }. */
export function certificatePanel(root, button, file, opts = {}) {
  let ready = false;
  let busy = false;
  let remembered = new Map(); // id -> the encrypted key of that saved certificate
  let gone = null; // what the last × deleted, until Deshacer
  const view = createPanelView(root, {
    platform: platform(),
    onReady: ok => { ready = ok; button.disabled = !ok || busy; },
    onRemove: id => { gone = removeOne(id); },
    onUndo: () => { const back = gone; gone = null; if (back) undoRemove(back).then(() => { if (root.isConnected) load(null); }); },
  });
  /* The saved certificates, the one used last ticked; given: a file dropped, which goes first. */
  const load = given => Promise.all([savedList(), touchIdAvailable()]).then(([{ list, chosen }, offerTouch]) => {
    remembered = new Map(list.filter(c => c.wrapped).map(c => [c.id, c.wrapped]));
    view.show({ stored: list.map(({ id, fileName, holder, issuer, notAfter, wrapped }) => ({ id, fileName, holder, issuer, notAfter, touch: offerTouch && Boolean(wrapped) })), chosen, file: given ?? null, offerTouch });
  });
  load(file);

  async function submit() {
    if (busy || !ready) return false;
    busy = true;
    button.disabled = true;
    view.clearError();
    const { file: chosen, certId, password, remember, touch } = view.current();
    const say = signingStatus(root);
    try {
      const ok = await signWith({ file: chosen, certId, password, at: opts.at, placeByHand: opts.placeByHand, remember, touch: touch && (remembered.get(certId) ?? true), say });
      if (ok) { view.clearPassword(); if (root.isConnected) host.close(); }
      return ok;
    } catch (e) {
      if (e instanceof CertificateError && e.code === TOUCH_CANCELLED) return false; // nothing signed, nothing to say
      if (e instanceof CertificateError && e.code === TOUCH_FAILED) { if (root.isConnected) view.usePassword(); return false; }
      const known = e instanceof CertificateError && ERROR_TEXT[e.code];
      if (!known) captureError(e);
      const text = known ? (e.text ?? ERROR_TEXT[e.code]) : GENERIC;
      if (root.isConnected) view.showError(text, e.notAfter ? formatStampDate(e.notAfter).slice(0, 10) : '');
      else host.toast(text);
      return false;
    } finally {
      say();
      busy = false;
      button.disabled = !ready;
    }
  }
  return { submit };
}

/* The saved certificates, each with its encrypted key or null, and the id of the one used last. Storage failing reads as none. */
async function savedList() {
  try { return await listSaved(); } catch { return { list: [], chosen: null }; }
}

/* The window of the certificate. opts: { file (dropped), fromMenu (+ Firma digital), asked (the question before signing was already answered) }. */
export async function openCertificate({ file, fromMenu, asked } = {}) {
  if (!asked && !(await host.askFirst())) return;
  warnIfSigned();
  let at;
  if (fromMenu && host.isReal()) {
    const click = await host.placeStamp();
    if (!click) return;
    at = { ...click, click: true };
  } else if (host.isReal()) {
    // the site before the window, so a question about the side never closes it; false: the person closed the question
    const site = await host.signSite();
    if (site === false) return;
    at = site ?? undefined;
  }
  const s = host.modal(`<h2>${TITLE}</h2><div class="certbody"></div>
    <div class="actions"><button class="btn g" type="button" id="cx">${CANCEL}</button><button class="btn primary" type="button" id="cs" disabled>${SIGN}</button></div>`);
  const panel = certificatePanel(s.querySelector('.certbody'), s.querySelector('#cs'), file, { at, placeByHand: Boolean(fromMenu) });
  s.querySelector('#cx').onclick = () => host.close();
  s.querySelector('#cs').onclick = () => panel.submit();
}

/* The warning of a document that already carries a digital signature, before signing it again. */
function warnIfSigned() {
  const warning = host.signedWarning?.() ?? '';
  if (warning) host.toast(warning);
}

/* Without a signature site, where the compact field shows: where the stamp of the saved certificate has room (signing fits it again with the real date),
   or where the person clicks when there is none. */
async function roomFor(saved) {
  const room = await host.fitStamp(null, stampLines(saved.holder, saved.issuer, new Date()));
  if (room) return { page: room.page, x: room.x, y: room.y };
  const click = await host.placeStamp();
  return click && { ...click, click: true };
}

let asking = null; // the compact password field of the ask box while it is open

/* True while the compact password field waits for the person or a signature is under way: the ask box and Descargar wait before their next step. */
export const isAskingCertificate = () => Boolean(asking?.open()) || signing > 0;

/* The ask box asked to sign with the certificate (ask_user with the window certificate). The AI never signs by itself:
   with a certificate saved in this browser and a real PDF, a compact password field shows at the person's signature site
   (or where they place it), and typing the password and pressing Enter or Firmar is their confirmation. With the key
   remembered, the field is one Firmar con Touch ID button, and Touch ID is the confirmation. Escape cancels.
   Without a saved certificate, or on the sample document, the full window opens as before; with several saved, too, to pick one. */
export async function askCertificate() {
  if (!(await host.askFirst())) return;
  let saved = null;
  let wrapped = null;
  let offerTouch = false;
  if (host.isReal()) {
    let count = 0;
    try { count = (await listCertificates()).length; } catch { count = 0; }
    if (count > 1) return openCertificate({ asked: true });
    try { saved = await findStoredCertificate(); } catch { saved = null; }
    offerTouch = Boolean(saved) && (await touchIdAvailable());
    if (offerTouch) wrapped = await findWrapped();
  }
  if (!saved) return openCertificate({ asked: true });
  asking?.cancel();
  const at = (await host.signSite()) ?? (await roomFor(saved));
  if (!at) return;
  const pageEl = host.pageAt(at.page);
  if (!pageEl) return openCertificate({ asked: true });
  warnIfSigned();
  let busy = false;
  let done = false;
  const run = async how => {
    if (busy || done) return;
    busy = true;
    view.setBusy(true);
    const say = signingStatus(null);
    try {
      const ok = await signWith({ file: null, certId: saved.id, at, ...how, say });
      if (ok) finish();
    } catch (e) {
      if (e instanceof CertificateError && e.code === TOUCH_CANCELLED) return; // nothing signed, the field stays as it was
      if (e instanceof CertificateError && e.code === TOUCH_FAILED && view.connected()) { view.usePassword(); return; }
      const known = e instanceof CertificateError && ERROR_TEXT[e.code];
      if (!known) captureError(e);
      const text = known ? (e.text ?? ERROR_TEXT[e.code]) : GENERIC;
      if (view.connected()) view.showError(text);
      else { host.toast(text); finish(); }
    } finally {
      say();
      busy = false;
      if (!done) view.setBusy(false);
    }
  };
  const view = createQuickView(pageEl, {
    x: at.x,
    y: at.y,
    holder: saved.holder || saved.fileName,
    touch: Boolean(wrapped),
    offerTouch: offerTouch && !wrapped,
    onCancel: () => finish(),
    onSubmit: (password, remember) => { if (password) run({ password, remember }); },
    onTouch: () => run({ touch: wrapped }),
  });
  const self = {
    open: () => !done && view.connected(),
    cancel: () => finish(),
  };
  function finish() {
    done = true;
    view.remove();
    if (asking === self) asking = null;
  }
  asking = self;
  view.focus();
}
