/* Root of the send module: connects the client, the store, the windows and the polling with the prototype.
   The side that sends. The page of the person who signs is signer-page.js. */
import { getClientId } from '../client-id.js';
import { createSignRequestsClient } from './sign-requests-client.js';
import { createSendStore } from './send-store.js';
import { addRecordPage } from './record-page.js';
import { createSendView } from './send-view.js';
import {
  MAX_DOCUMENT_BYTES, blanksOf, cardText, cleanName, mainText, offersSend, pickSignerSpot, sendAction, signLink,
} from './service.js';

export { SEND_EN, SEND_PATTERNS } from './strings.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const POLL_MS = 20_000;

/* Forgets what this browser kept about its sends (Olvidar). */
export const forgetSends = () => createSendStore().clear();

/* host: what the prototype gives (all about the open file):
   fileId() the id of the file in Archivos, isReal(), hasCert(), signed() true when I signed, docName(), senderName(), lang(),
   sentPdf() -> Promise<Uint8Array> the bytes as Descargar PDF gives them, signSites() -> Promise<{ spots, mine }>, blanks() -> { pages, fills },
   pagesKey() a key of the pages, contentKey() a key of the content,
   applySigned({ bytes, name, record, changed }) -> Promise: the file becomes the signed copy, setTheirs(patch | null): patch { status, name, sentAt, reason, record },
   toast(text, canUndo, action), modal(html) -> element, close(), onError(error).
   deps (tests): client, store, origin(), copy(text) -> Promise<boolean>, pollMs. */
export function startSend(host, deps = {}) {
  const client = deps.client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: getClientId,
  });
  const store = deps.store ?? createSendStore();
  const origin = deps.origin ?? (() => globalThis.location.origin);
  const pollMs = deps.pollMs ?? POLL_MS;
  const copy = deps.copy ?? (async text => {
    try {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  });
  const view = createSendView({ modal: host.modal, close: host.close, lang: host.lang });

  const sentKeys = new Map(); // the content of the file at the moment it was sent: memory only
  const site = { key: null, spot: null };
  let watched = null;
  let timer = null;
  let checking = false;

  const entryOf = fileId => (fileId ? store.find(fileId) : null);
  const current = () => entryOf(host.fileId());
  const patchOf = entry => (entry ? { status: entry.status, name: entry.signer, sentAt: entry.sentAt, reason: entry.reason ?? '', record: entry.record ?? null } : null);

  /* Puts the state of the open file's send in the prototype; called when a file opens. */
  const sync = () => host.setTheirs(patchOf(current()));

  async function copyAgain(entry) {
    const link = signLink(origin(), entry.signerToken);
    if (await copy(link)) host.toast('Enlace copiado');
    else view.showLink(link);
  }

  async function submit(rawName) {
    const fileId = host.fileId();
    const signer = cleanName(rawName);
    let bytes;
    try {
      bytes = await host.sentPdf();
    } catch (error) {
      host.onError(error);
      return { ok: false, reason: 'bad_document' };
    }
    if (bytes.length > MAX_DOCUMENT_BYTES) return { ok: false, reason: 'too_large' };
    let sites = { spots: [], mine: null };
    try { sites = await host.signSites(); } catch (error) { host.onError(error); }
    const { pages, fills } = host.blanks();
    const result = await client.sendForSignature({
      document: bytes, documentName: String(host.docName()).slice(0, 200), signerName: signer, senderName: cleanName(host.senderName()),
      spot: pickSignerSpot(sites), blanks: blanksOf(pages, fills),
    });
    if (!result.ok) return result;
    const sentAt = Date.now();
    store.save(fileId, { signerToken: result.signerToken, senderToken: result.senderToken, signer, sentAt, status: 'waiting', reason: '', record: null, expiresAt: result.expiresAt });
    sentKeys.set(fileId, host.contentKey());
    sync();
    watch(fileId, { now: false });
    const link = signLink(origin(), result.signerToken);
    return { ok: true, link, copied: await copy(link) };
  }

  /* Enviar: the record if she signed, the link again if it is waiting, the window otherwise. */
  function open(prefWho) {
    const entry = current();
    const action = sendAction(entry);
    if (action === 'record' && entry.record) return view.showRecord(entry);
    if (action === 'copy') return copyAgain(entry);
    return view.showSend({ name: cleanName(prefWho) || entry?.signer || '', onSubmit: submit });
  }

  /* One look at the state of the send of the open file. */
  async function check() {
    if (checking || !watched) return;
    checking = true;
    const fileId = watched;
    try {
      const entry = entryOf(fileId);
      if (!entry || entry.status !== 'waiting') return stop();
      const answer = await client.findForSender(entry.senderToken);
      if (!answer.ok) {
        if (answer.reason === 'not_found') { // it expired or was deleted: nothing is waiting any more
          store.drop(fileId);
          if (host.fileId() === fileId) host.setTheirs(null);
          stop();
        }
        return;
      }
      if (answer.status === 'declined') {
        store.save(fileId, { ...entry, status: 'declined', reason: answer.reason });
        if (host.fileId() === fileId) {
          sync();
          host.toast(`${entry.signer} no va a firmar${answer.reason ? `: «${answer.reason}»` : ''}`, false, { label: 'Enviar de nuevo', fn: () => open() });
        }
        return stop();
      }
      if (answer.status !== 'signed' || host.fileId() !== fileId) return;
      const signed = await client.findSignedDocument(entry.senderToken);
      if (!signed.ok) return;
      const bytes = await addRecordPage(signed.bytes, answer.record, { lang: host.lang() });
      const changed = sentKeys.has(fileId) && sentKeys.get(fileId) !== host.contentKey();
      if (await host.applySigned({ bytes, name: entry.signer, record: answer.record, changed }) === false) return;
      store.save(fileId, { ...entry, status: 'signed', reason: '', record: answer.record });
      stop();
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
  }

  /* Looks at the state of the file's send every 20 s and when the tab comes back, until there is an answer; watch(null) stops. */
  function watch(fileId, { now = true } = {}) {
    stop();
    if (entryOf(fileId)?.status !== 'waiting') return;
    watched = fileId;
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    timer = setInterval(check, pollMs);
    if (now) check();
  }

  /* Whether there is a site where the other person signs, for the document that is open. Returns true when the answer changed. */
  async function refresh() {
    if (!host.isReal() || !host.signed()) {
      const changed = Boolean(site.spot);
      site.key = null;
      site.spot = null;
      return changed;
    }
    const key = host.pagesKey();
    if (key === site.key) return false;
    site.key = key;
    let spot = null;
    try { spot = pickSignerSpot(await host.signSites()); } catch (error) { host.onError(error); }
    if (site.key !== key) return false;
    const changed = Boolean(spot) !== Boolean(site.spot);
    site.spot = spot;
    return changed;
  }

  return {
    open,
    /* remind: the link again when it is waiting, the window otherwise. */
    remind: () => open(),
    watch,
    sync,
    refresh,
    statusOf: fileId => cardText(entryOf(fileId)),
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
    paintButton: button => view.paintButton(button, current()),
    mainText: () => mainText(current()),
    offersSend: () => offersSend({ isReal: host.isReal(), hasCert: host.hasCert(), signed: host.signed(), hasSite: Boolean(site.spot), entry: current() }),
  };
}
