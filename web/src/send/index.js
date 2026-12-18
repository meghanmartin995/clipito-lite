/* Root of the send module: connects the client, the store, the windows and the polling with the prototype.
   The side that sends. The page of the person who signs is signer-page.js. */
import { getClientId } from '../client-id.js';
import { WAKING_AFTER_MS, isApiAwake, markApiAwake } from '../api-wake.js';
import { createSignRequestsClient } from './sign-requests-client.js';
import { createSendStore } from './send-store.js';
import { recordPagePdf } from './record-page.js';
import { createSendView } from './send-view.js';
import { copyLink } from './copy-link.js';
import { createPhoneView, PHONE_ERRORS } from './phone-view.js';
import { qrSvg } from './qr.js';
import { lineOfSite } from './site-fit.js';
import {
  MAX_DOCUMENT_BYTES, PHONE_POLL_MS, blanksOf, blocksSend, cardText, cleanName, cleanReason, mainText, offersSend, pendingSends, phoneSignatureUrl, pickSignerSpot, sendAction, signerSpotOf, sendContext, sendModes,
  signLink, signatureItem, viewLink,
} from './service.js';

export { SEND_EN, SEND_PATTERNS } from './strings.js';
/* Why a signing link opened in the app does not open, and why her answer did not go: the words of /firmar/. */
export { PROBLEMS as SIGNING_PROBLEMS, SEND_FAILED as SIGNING_FAILED } from './signer-view.js';

/* The signature record of a signed send as a PDF of one page, for the download window. */
export const recordPdf = (record, { lang = 'es' } = {}) => recordPagePdf(record, { lang });

const DEFAULT_API_URL = 'http://localhost:8000';
const POLL_MS = 10_000;
const STAGGER_MS = 1000; // between two requests of one round in Archivos

/* The client, marking the API awake on any answer from it, even an error; a network failure says nothing. */
const markingAwake = client => Object.fromEntries(Object.entries(client).map(([name, call]) => [name, async (...args) => {
  const result = await call(...args);
  if (result?.reason !== 'network') markApiAwake();
  return result;
}]));

/* The document of a signing link opened in the app on a computer (/app/#firmar=<token>): the same calls as the page of /firmar/.
   load() -> { ok, info, bytes } | { ok: false, reason }; sign(bytes, { consent }) and decline(reason) -> { ok } | { ok: false, reason }.
   Who signs has no client id for these calls, as on /firmar/; the tab Móvil of her signature window is phoneTab, as for the owner. deps (tests): client. */
/* A document sent only to read (/ver/), opened in the app: { ok, name, bytes } or { ok: false, reason }. */
export async function loadShared(token, deps = {}) {
  const client = markingAwake(deps.client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: () => '',
  }));
  const info = await client.findShared(token);
  if (!info.ok) return info;
  const original = await client.findSharedDocument(token);
  if (!original.ok) return original;
  return { ok: true, name: String(info.documentName || 'documento').replace(/\.pdf$/i, ''), bytes: original.bytes };
}

export function startSigning(token, deps = {}) {
  const client = markingAwake(deps.client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: () => '',
  }));
  return {
    async load() {
      const info = await client.findForSigner(token);
      if (!info.ok) return info;
      if (info.status !== 'waiting') return { ok: false, reason: 'already_answered' };
      if (info.kind !== 'document') return { ok: false, reason: 'not_found' };
      const original = await client.findDocument(token);
      if (!original.ok) return original;
      return { ok: true, info, bytes: original.bytes };
    },
    /* Her signature as the item pdf/ draws on the page of her site, fitted to its line as on /firmar/ (signatureItem); null for a PNG that cannot be read.
       pages: the pages of the PDF that goes back; at: { page (1-based in pages), x, y }. */
    async signatureItem(pages, at, png) {
      return signatureItem(at, png, await lineOfSite(pages, at));
    },
    sign: (bytes, { consent = false } = {}) => client.signDocument(token, bytes, { consent }),
    decline: reason => client.declineToSign(token, cleanReason(reason)),
  };
}

/* Forgets what this browser kept about its sends (Olvidar). */
export const forgetSends = () => createSendStore().clear();

/* True when this browser keeps a send (Olvidar deletes it). */
export const hasSends = () => createSendStore().count() > 0;

/* host: what the prototype gives (all about the open file):
   fileId() the id of the file in Archivos, isReal(), hasCert(), signed() true when I signed, docName(), senderName(), lang(),
   sentPdf() -> Promise<Uint8Array> the bytes as Descargar PDF gives them, shrinkPdf(bytes, maxBytes) -> Promise<Uint8Array> a smaller copy (optional), signSites() -> Promise<{ spots, mine }>, blanks() -> { pages, fills },
   pagesKey() a key of the pages, contentKey() a key of the content,
   applySigned({ fileId, bytes, name, record, changed }) -> Promise: the file fileId becomes the signed copy, open or not (false when it was not applied), setTheirs(patch | null): patch { status, name, sentAt, reason, record },
   toast(text, canUndo, action), modal(html) -> element, close(), save(blob, filename) saves a file (optional: the record window offers Descargar registro), onError(error).
   deps (tests): client, store, origin(), copy(text) -> Promise<boolean>, pollMs, phonePollMs, staggerMs. */
export function startSend(host, deps = {}) {
  const client = markingAwake(deps.client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: getClientId,
  }));
  const store = deps.store ?? createSendStore();
  const origin = deps.origin ?? (() => globalThis.location.origin);
  const pollMs = deps.pollMs ?? POLL_MS;
  const phonePollMs = deps.phonePollMs ?? PHONE_POLL_MS;
  const staggerMs = deps.staggerMs ?? STAGGER_MS;
  const copy = deps.copy ?? copyLink;
  const view = createSendView({ modal: host.modal, close: host.close, lang: host.lang, copy });
  const phoneView = createPhoneView();

  const sentKeys = new Map(); // the content of the file at the moment it was sent: memory only
  const site = { key: null, spot: null, ready: false }; // ready: spot is the answer for key (refresh finished)
  let watched = null;
  let timer = null;
  let checking = false;
  let cards = null; // what Archivos watches: { fileIds, onChange, busy, timer }
  const looking = new Set(); // the files whose send is being looked at
  let codeChannels = null; // a Promise of the channels of the code to sign, asked once per page

  /* The channels the API can send a code by ([] without keys, or when it does not answer: the window then has no code row). */
  const channelsOfCode = () => {
    codeChannels ??= client.codeChannels().then(result => (result.ok ? result.channels : []), () => []).then(list => {
      if (!list.length) codeChannels = null; // asked again next time, in case the API was asleep
      return list;
    });
    return codeChannels;
  };

  const entryOf = fileId => (fileId ? store.find(fileId) : null);
  const current = () => entryOf(host.fileId());
  // a file only sent to read has nothing the document shows: no one is to sign it
  const patchOf = entry => (entry && entry.status !== 'shared' ? { status: entry.status, name: entry.signer, sentAt: entry.sentAt, reason: entry.reason ?? '', record: entry.record ?? null } : null);

  /* Puts the state of the open file's send in the prototype; called when a file opens. */
  const sync = () => host.setTheirs(patchOf(current()));

  /* The link again, copied inside the click that asked for it; if the clipboard does not take it, a window with Copiar enlace. */
  async function copyAgain(entry) {
    const link = signLink(origin(), entry.signerToken);
    if (await copy(link)) host.toast('Enlace copiado');
    else view.showLink(link, { onCopied: () => host.toast('Enlace copiado') });
  }

  /* Copiar enlace in the window Enviar. The copy starts here, inside the click, before the first await: the browser
     only lets a page write to the clipboard right after a click, and the send can take seconds (the API may be waking up).
     It gets the link once the request answers. */
  async function submit(rawName, mode = 'sign', { onStage = () => {}, code = null } = {}) {
    let deliver;
    const linkReady = new Promise(resolve => { deliver = resolve; });
    const copied = copy(linkReady);
    let result;
    try {
      result = await (mode === 'share' ? share(rawName, onStage) : upload(rawName, onStage, code));
    } finally {
      deliver(result?.ok ? result.link : null);
    }
    return result.ok ? { ...result, copied: await copied } : result;
  }

  /* The PDF as Descargar PDF gives it: { bytes } or { ok: false, reason }. Over the limit it is compressed first
     (host.shrinkPdf: Recomendada, then Máxima), and onStage('compress') then onStage('send') let the window say so. */
  async function pdfToSend(onStage = () => {}) {
    let bytes;
    try {
      bytes = await host.sentPdf();
    } catch (error) {
      host.onError(error);
      return { ok: false, reason: 'bad_document' };
    }
    if (bytes.length > MAX_DOCUMENT_BYTES && host.shrinkPdf) {
      onStage('compress');
      try {
        bytes = await host.shrinkPdf(bytes, MAX_DOCUMENT_BYTES);
      } catch (error) {
        host.onError(error);
      }
      onStage('send');
    }
    if (bytes.length > MAX_DOCUMENT_BYTES) return { ok: false, reason: 'too_large' };
    return { bytes };
  }

  /* Solo enviar: uploads the document only to read and download; { ok: true, link } or { ok: false, reason }.
     Nothing is watched: the card says «Enviado a X» until the link expires (7 days). */
  async function share(rawName, onStage) {
    const fileId = host.fileId();
    const to = cleanName(rawName);
    const pdf = await pdfToSend(onStage);
    if (!pdf.bytes) return pdf;
    const result = await client.shareDocument({ document: pdf.bytes, documentName: String(host.docName()).slice(0, 200), senderName: cleanName(host.senderName()) });
    if (!result.ok) return result;
    // the window only opens when nothing waits for a signature, so this replaces at most a refused or an older share
    store.save(fileId, { viewToken: result.token, signer: to, sentAt: Date.now(), status: 'shared', expiresAt: result.expiresAt });
    sentKeys.delete(fileId);
    sync();
    return { ok: true, link: viewLink(origin(), result.token) };
  }

  /* Uploads the document; { ok: true, link } or { ok: false, reason }. code (optional): { channel, to }, the mobile or email
     the code to sign goes to; if the API does not take it, nothing is kept and the window says why (the request left unused expires). */
  async function upload(rawName, onStage, code = null) {
    const fileId = host.fileId();
    const signer = cleanName(rawName);
    const pdf = await pdfToSend(onStage);
    if (!pdf.bytes) return pdf;
    const { bytes } = pdf;
    let sites = { spots: [], mine: null, signed: null };
    try { sites = await host.signSites(); } catch (error) { host.onError(error); }
    const { pages, fills } = host.blanks();
    const result = await client.sendForSignature({
      document: bytes, documentName: String(host.docName()).slice(0, 200), signerName: signer, senderName: cleanName(host.senderName()),
      spot: signerSpotOf(sites), blanks: blanksOf(pages, fills),
    });
    if (!result.ok) return result;
    let withCode = null;
    if (code) {
      const required = await client.requireCode(result.senderToken, code);
      if (!required.ok) return required;
      withCode = { channel: required.channel, to: required.to };
    }
    const sentAt = Date.now();
    store.save(fileId, {
      signerToken: result.signerToken, senderToken: result.senderToken, signer, sentAt, status: 'waiting', reason: '', record: null, expiresAt: result.expiresAt,
      ...(withCode ? { code: withCode } : {}),
    });
    sentKeys.set(fileId, host.contentKey());
    sync();
    watch(fileId, { now: false });
    const link = signLink(origin(), result.signerToken);
    return { ok: true, link };
  }

  /* The record of a signed send as its own PDF, saved with the name of the document. */
  async function downloadRecord(entry) {
    const bytes = await recordPagePdf({ ...entry.record, signerName: entry.record.signerName ?? entry.signer }, { lang: host.lang() });
    host.save(new Blob([bytes], { type: 'application/pdf' }), `${host.docName() || 'Documento'} (registro de firma).pdf`);
  }

  /* Whether the open document has a site for someone else: { now } when it is known (refresh), and otherwise { later }, a Promise of it. */
  function siteForWindow() {
    if (site.ready && site.key !== null && site.key === host.pagesKey()) return { now: Boolean(site.spot) };
    const later = Promise.resolve().then(() => host.signSites()).then(sites => Boolean(pickSignerSpot(sites)), error => { host.onError(error); return null; });
    return { later };
  }

  /* Enviar: the record if she signed, the link again if it is waiting, the window otherwise: «Para que firme» first when the document
     has a site for someone else, «Solo enviar» first otherwise. A document signed with a certificate can only be shared.
     mode 'sign' (the action send, which asks for a signature) opens on «Para que firme» whatever the document has. */
  function open(prefWho, mode = null) {
    const entry = current();
    const action = sendAction(entry);
    if (action === 'record' && entry.record) return view.showRecord(entry, { onDownload: host.save ? () => downloadRecord(entry) : null });
    if (action === 'copy') return copyAgain(entry);
    const certified = blocksSend({ hasCert: host.hasCert(), entry });
    const known = mode === 'sign' ? { now: true } : siteForWindow();
    // until it is known, the window opens as it always did (Para que firme) and switches if the document has no site for someone else
    const ways = sendModes({ hasSite: known.now ?? true, certified });
    const later = certified || known.later === undefined ? null : known.later.then(has => (has === null ? null : sendModes({ hasSite: has }).mode));
    return view.showSend({
      name: cleanName(prefWho) || entry?.signer || '', mode: ways.mode, modes: ways.modes, later, onSubmit: submit, awake: isApiAwake, wakingAfterMs: WAKING_AFTER_MS,
      codeChannels: certified ? null : channelsOfCode(),
      blocked: certified ? { sign: 'Tiene firma digital: otra firma la invalidaría' } : {},
    });
  }

  /* One look at the state of one file's send: it is forgotten when it no longer exists, saved when it was refused, and when it was signed
     the signed copy, as she uploaded it, becomes the file (host.applySigned); the record is kept apart in the send. onScreen: the file is the one on screen, which hears it in a toast;
     a signed copy then waits until the open document is that file.
     Returns the state it leaves: waiting, signed, declined, gone, or rate_limited when the API asks to wait. */
  async function lookAt(fileId, { onScreen = false } = {}) {
    const entry = entryOf(fileId);
    if (!entry || entry.status !== 'waiting') return entry?.status ?? 'gone';
    if (looking.has(fileId)) return 'waiting'; // the open document and Archivos never ask for the same send at once
    looking.add(fileId);
    try {
      const answer = await client.findForSender(entry.senderToken);
      if (!answer.ok) {
        if (answer.reason === 'not_found') { // it expired or was deleted: nothing is waiting any more
          store.drop(fileId);
          if (host.fileId() === fileId) host.setTheirs(null);
          return 'gone';
        }
        return answer.reason === 'rate_limited' ? 'rate_limited' : 'waiting';
      }
      if (answer.status === 'declined') {
        store.save(fileId, { ...entry, status: 'declined', reason: answer.reason });
        if (host.fileId() === fileId) sync();
        if (onScreen && host.fileId() === fileId) host.toast(`${entry.signer} no va a firmar${answer.reason ? `: «${answer.reason}»` : ''}`, false, { label: 'Enviar de nuevo', fn: () => open() });
        return 'declined';
      }
      if (answer.status !== 'signed' || (onScreen && host.fileId() !== fileId)) return 'waiting';
      const signed = await client.findSignedDocument(entry.senderToken);
      if (!signed.ok) return signed.reason === 'rate_limited' ? 'rate_limited' : 'waiting';
      // with a code to sign, its events (sent, verified) join the record
      if (entry.code && answer.record) {
        const log = await client.findCodeRecord(entry.senderToken);
        if (!log.ok) return log.reason === 'rate_limited' ? 'rate_limited' : 'waiting';
        answer.record = { ...answer.record, code: log.events };
      }
      const { bytes } = signed; // the signed PDF stays as it was signed: its hash is the record's signedSha256, and the record is downloaded apart
      const changed = sentKeys.has(fileId) && host.fileId() === fileId && sentKeys.get(fileId) !== host.contentKey();
      // saved as signed first, so the page that applySigned paints already says «Firmado por …»; back to waiting if it is not applied
      // (unless the file and its send were dropped meanwhile)
      store.save(fileId, { ...entry, status: 'signed', reason: '', record: answer.record });
      const backToWaiting = () => { if (entryOf(fileId)?.status === 'signed') store.save(fileId, entry); };
      let applied;
      try {
        applied = await host.applySigned({ fileId, bytes, name: entry.signer, record: answer.record, changed });
      } catch (error) {
        backToWaiting();
        throw error;
      }
      if (applied === false) {
        backToWaiting();
        return 'waiting';
      }
      return 'signed';
    } finally {
      looking.delete(fileId);
    }
  }

  /* One look at the state of the send of the open file. */
  async function check() {
    if (checking || !watched) return;
    checking = true;
    const fileId = watched;
    try {
      const state = await lookAt(fileId, { onScreen: true });
      if (state !== 'waiting' && state !== 'rate_limited' && watched === fileId) stop();
    } catch (error) {
      host.onError(error);
    } finally {
      checking = false;
    }
  }

  const onVisible = () => { if (globalThis.document?.visibilityState === 'visible') check(); };

  function stop() {
    clearInterval(timer);
    timer = null;
    watched = null;
    globalThis.document?.removeEventListener('visibilitychange', onVisible);
    globalThis.removeEventListener?.('focus', onVisible);
  }

  /* Looks at the state of the file's send every 10 s and when the tab comes back, until there is an answer; watch(null) stops. */
  function watch(fileId, { now = true } = {}) {
    stop();
    if (entryOf(fileId)?.status !== 'waiting') return;
    watched = fileId;
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    globalThis.addEventListener?.('focus', onVisible); // back to this tab or window: look at once
    timer = setInterval(check, pollMs);
    if (now) check();
  }

  /* One round over the sends that wait in Archivos: one request at a time, a pause between them, and none more in the round
     once the API asks to wait. A round that is still going skips the next one. */
  async function lookAtFiles() {
    const mine = cards;
    if (!mine || mine.busy || globalThis.document?.visibilityState === 'hidden') return;
    mine.busy = true;
    try {
      const ids = pendingSends(mine.fileIds(), entryOf);
      if (!ids.length) return stopFiles();
      for (const [i, fileId] of ids.entries()) {
        if (i) await new Promise(done => { setTimeout(done, staggerMs); });
        if (cards !== mine) return;
        let state = 'waiting';
        try { state = await lookAt(fileId); } catch (error) { host.onError(error); }
        if (state !== 'waiting' && state !== 'rate_limited') mine.onChange(fileId);
        if (state === 'rate_limited' || cards !== mine) return;
      }
      if (!pendingSends(mine.fileIds(), entryOf).length) stopFiles();
    } finally {
      mine.busy = false;
    }
  }

  const onFilesVisible = () => { if (globalThis.document?.visibilityState === 'visible') lookAtFiles(); };

  function stopFiles() {
    if (!cards) return;
    clearInterval(cards.timer);
    cards = null;
    globalThis.document?.removeEventListener('visibilitychange', onFilesVisible);
  }

  /* Archivos: looks at every send that waits now, every 20 s and when the tab comes back, until none waits; watchFiles(null) stops.
     fileIds() the files on the cards; onChange(fileId) after a send was signed, refused or gone, so its card says so. */
  function watchFiles(fileIds, onChange = () => {}) {
    stopFiles();
    if (!fileIds || !pendingSends(fileIds(), entryOf).length) return;
    cards = { fileIds, onChange, busy: false, timer: setInterval(lookAtFiles, pollMs) };
    globalThis.document?.addEventListener('visibilitychange', onFilesVisible);
    lookAtFiles();
  }

  /* Whether there is a site where the other person signs, for the document that is open. Returns true when the answer changed. */
  async function refresh() {
    if (!host.isReal() || !host.signed()) {
      const changed = Boolean(site.spot);
      site.key = null;
      site.spot = null;
      site.ready = false;
      return changed;
    }
    const key = host.pagesKey();
    if (key === site.key) return false;
    site.key = key;
    site.ready = false;
    let spot = null;
    try { spot = pickSignerSpot(await host.signSites()); } catch (error) { host.onError(error); }
    if (site.key !== key) return false;
    const changed = Boolean(spot) !== Boolean(site.spot);
    site.spot = spot;
    site.ready = true;
    return changed;
  }

  /* The tab Móvil, inside el: asks the API for a signature request that sends no document, shows the QR of its link and looks every 2 s
     at the state of the request, collecting the signature the phone draws once it is signed, so waiting never answers with an error.
     onSignature(url) gets it as an image address; the request is deleted when it is collected.
     The tokens live only in this function: nothing is stored, logged or put in the page apart from the modules of the QR.
     Returns { stop }: the look stops by itself when el leaves the page, and the request expires after 15 minutes. */
  function phoneTab(el, onSignature) {
    let alive = true;
    let timer = null;
    let round = 0;
    const live = mine => alive && el.isConnected && mine === round;
    const stop = () => { alive = false; clearTimeout(timer); timer = null; };

    async function start() {
      const mine = ++round;
      clearTimeout(timer);
      phoneView.showLoading(el);
      const waking = setTimeout(() => { if (live(mine) && !isApiAwake()) phoneView.showLoading(el, { waking: true }); }, WAKING_AFTER_MS);
      const created = await client.requestPhoneSignature().finally(() => clearTimeout(waking));
      if (!live(mine)) return;
      if (!created.ok) return phoneView.showError(el, created.reason in PHONE_ERRORS ? created.reason : 'unavailable', start);
      phoneView.showQr(el, { qr: qrSvg(signLink(origin(), created.signerToken), { label: 'Código QR' }) });
      // the state first, which answers without an error while the phone has not signed; the signature only once it is there
      const look = async () => {
        if (!live(mine)) return;
        const state = await client.findForSender(created.senderToken);
        if (!live(mine)) return;
        if (!state.ok && state.reason === 'not_found') return phoneView.showError(el, 'expired', start); // CB-09: it expired before the signature came
        if (state.ok && state.status === 'signed') {
          const got = await client.collectPhoneSignature(created.senderToken);
          if (!live(mine)) return;
          if (got.ok) {
            const url = phoneSignatureUrl(got.png);
            if (!url) return phoneView.showError(el, 'bad_signature', start);
            stop();
            return onSignature(url);
          }
          if (got.reason === 'not_found') return phoneView.showError(el, 'expired', start);
        }
        timer = setTimeout(look, phonePollMs); // not signed yet, or the network failed: ask again
      };
      timer = setTimeout(look, phonePollMs);
    }
    start().catch(error => host.onError(error));
    return { stop };
  }

  return {
    open,
    phoneTab,
    /* remind: the link again when it is waiting, the window otherwise. */
    remind: () => open(),
    watch,
    watchFiles,
    sync,
    refresh,
    statusOf: fileId => cardText(entryOf(fileId)),
    /* The state of the open file's send for the ask box: who it went to, and whether and when they signed. '' when it was not sent. */
    context: () => sendContext(current()),
    /* The file is gone from Archivos: its send goes with it. Returns the entry, so Deshacer can bring it back. */
    drop(fileId) {
      const entry = entryOf(fileId);
      store.drop(fileId);
      sentKeys.delete(fileId);
      if (watched === fileId) stop();
      return entry;
    },
    restore(fileId, entry) {
      if (entry) store.save(fileId, entry);
    },
    status: () => current()?.status ?? 'none',
    /* true when Enviar must not send: the document is signed with a certificate (it goes last). */
    blockedByCertificate: () => blocksSend({ hasCert: host.hasCert(), entry: current() }),
    paintButton: button => view.paintButton(button, current()),
    mainText: () => mainText(current()),
    offersSend: () => offersSend({ isReal: host.isReal(), hasCert: host.hasCert(), signed: host.signed(), hasSite: Boolean(site.spot), entry: current() }),
  };
}
