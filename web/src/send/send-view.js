/* The windows of the side that sends: Enviar, the signature record, and the text of the button in the top bar. Presentation. */
import { NO_STAMP, buttonText, recordRows } from './service.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const SEND_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>';
const CHECK_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';

/* Why a send failed, in the words of the window. */
export const SEND_ERRORS = {
  too_large: 'El documento pesa más de 10 MB. Quita páginas o comprímelo.',
  bad_document: 'Este documento no se puede enviar.',
  rate_limited: 'Has llegado al límite de envíos de hoy. Vuelve mañana.',
  unavailable: 'El servicio de envío no está disponible ahora. Inténtalo más tarde.',
  network: 'No se ha podido enviar. Comprueba la conexión e inténtalo de nuevo.',
};

const dateText = (iso, lang) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'long', timeStyle: 'short' }).format(date);
};

/* host: { modal(html) -> element, close(), lang() }. */
export function createSendView(host) {
  /* The window Enviar. onSubmit(name) -> Promise<{ ok: true, link, copied } | { ok: false, reason }>; it runs only when Copiar enlace is pressed.
     awake() says whether the API has answered on this page; while it has not, the button says «Despertando…» after wakingAfterMs. */
  function showSend({ name = '', onSubmit, awake = () => true, wakingAfterMs = 4000 }) {
    const root = host.modal(`<h2>Enviar a firmar</h2>
      <div class="field"><label for="sendWho">Quién firma</label><input id="sendWho" maxlength="80" autocomplete="off" value="${esc(name)}"></div>
      <div class="field" id="sendLinkField" hidden><label for="sendLink">Enlace para firmar</label><input id="sendLink" readonly></div>
      <p class="muted sd-note" id="sendNote">Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.</p>
      <p class="sd-error" id="sendError" role="alert" hidden></p>
      <div class="actions"><button class="btn g" type="button" id="sendCancel">Cancelar</button><button class="btn primary" type="button" id="sendGo">Copiar enlace</button></div>`);
    const who = root.querySelector('#sendWho');
    const go = root.querySelector('#sendGo');
    const cancel = root.querySelector('#sendCancel');
    const error = root.querySelector('#sendError');
    const note = root.querySelector('#sendNote');
    const link = root.querySelector('#sendLink');
    let busy = false;
    let sent = false;

    const showError = text => { error.textContent = text; error.hidden = !text; };
    cancel.onclick = host.close;
    link.onfocus = () => link.select();
    who.oninput = () => showError('');

    go.onclick = async () => {
      if (sent) return host.close();
      if (busy) return;
      if (!who.value.trim()) { // CB-06: nothing is sent without a name
        showError('Escribe quién firma');
        who.focus();
        return;
      }
      busy = true;
      go.disabled = true;
      showError('');
      go.textContent = 'Enviando…';
      const waking = setTimeout(() => { if (!awake()) go.textContent = 'Despertando…'; }, wakingAfterMs);
      let result;
      try {
        result = await onSubmit(who.value);
      } catch {
        result = { ok: false, reason: 'network' };
      }
      clearTimeout(waking);
      busy = false;
      go.disabled = false;
      if (!root.isConnected) return;
      if (!result.ok) { // CB-01: the state stays unsent and the window lets her try again
        go.textContent = 'Copiar enlace';
        return showError(SEND_ERRORS[result.reason] ?? SEND_ERRORS.network);
      }
      sent = true;
      who.readOnly = true;
      root.querySelector('#sendLinkField').hidden = false;
      link.value = result.link;
      note.textContent = result.copied ? 'Enlace copiado. Mándaselo a quien firma.' : 'No se ha podido copiar. Cópialo a mano.';
      cancel.hidden = true;
      go.innerHTML = `${CHECK_ICON}Listo`;
      link.focus();
      link.select(); // CB-02: if the clipboard failed, the link is already selected
    };
    return root;
  }

  /* The link to copy by hand, when the clipboard did not take it. */
  function showLink(link) {
    const root = host.modal(`<h2>Enlace para firmar</h2>
      <div class="field"><label for="sendLink">Enlace para firmar</label><input id="sendLink" readonly value="${esc(link)}"></div>
      <p class="muted sd-note">No se ha podido copiar. Cópialo a mano.</p>
      <div class="actions"><button class="btn primary" type="button" id="linkClose">Listo</button></div>`);
    const input = root.querySelector('#sendLink');
    input.onfocus = () => input.select();
    input.focus();
    root.querySelector('#linkClose').onclick = host.close;
    return root;
  }

  /* The record of a signature in a window. */
  function showRecord(entry) {
    const rows = recordRows({ ...entry.record, signerName: entry.record?.signerName ?? entry.signer });
    const root = host.modal(`<h2>Registro de firma</h2>
      <dl class="sd-record">${rows.map(r => `<dt>${esc(r.label)}</dt><dd class="${r.value === NO_STAMP ? '' : 'a-noi18n'}${r.label.startsWith('Huella') ? ' sd-hash' : ''}">${esc(r.label === 'Cuándo' ? dateText(r.value, host.lang()) : r.time ? `${dateText(r.time, host.lang())}, ${r.authority}` : r.value)}</dd>`).join('')}</dl>
      <p class="muted sd-note">Firma electrónica simple. La última página del documento lleva este registro.</p>
      <div class="actions"><button class="btn primary" type="button" id="recordClose">Cerrar</button></div>`);
    root.querySelector('#recordClose').onclick = host.close;
    return root;
  }

  /* The text of Enviar in the top bar for the state of the send. */
  function paintButton(button, entry) {
    const text = buttonText(entry);
    button.innerHTML = `${SEND_ICON}<span class="hide-sm">${esc(text)}</span>`;
    button.setAttribute('aria-label', text);
    button.title = text;
    button.dataset.send = entry?.status ?? 'none';
  }

  return { showSend, showLink, showRecord, paintButton };
}
