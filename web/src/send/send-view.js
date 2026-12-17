/* The windows of the side that sends: Enviar, the signature record, and the text of the button in the top bar. Presentation. */
import { NO_STAMP, buttonText, recordRows } from './service.js';
import { showStatus, SENDING, COMPRESSING_TO_SEND, LONG_HINT, SLOW_HINT, WAKING_HINT } from '../status/index.js';
import { codeDestination, codeRows, codeWords } from './code.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const SEND_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>';
const INFO_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v6"/><path d="M12 7.5v.01"/></svg>';
const CHECK_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';

/* Why a send failed, in the words of the window. */
export const SEND_ERRORS = {
  too_large: 'Pesa más de 10 MB incluso comprimido. Quita algunas páginas.',
  bad_document: 'Este documento no se puede enviar.',
  rate_limited: 'Has llegado al límite de envíos de hoy. Vuelve mañana.',
  unavailable: 'El servicio de envío no está disponible ahora. Inténtalo más tarde.',
  network: 'No se ha podido enviar. Comprueba la conexión e inténtalo de nuevo.',
  bad_destination: 'Revisa el móvil o el correo.',
  channel_off: 'Ahora no se pueden enviar códigos. Envíalo sin código.',
};

/* The words of the window Enviar in each way. */
const MODES = {
  sign: {
    tab: 'Para que firme', title: 'Enviar a firmar', who: 'Quién firma', ph: 'Nombre de quien firma', link: 'Enlace para firmar', noName: 'Escribe quién firma',
    note: 'Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.', copied: 'Enlace copiado. Mándaselo a quien firma.',
  },
  share: {
    tab: 'Solo enviar', title: 'Enviar', who: 'Para quién', ph: 'Nombre de quien lo recibe', link: 'Enlace para ver', noName: 'Escribe para quién es',
    note: 'Lo verá y podrá descargarlo durante 7 días.', copied: 'Enlace copiado. Caduca en 7 días.',
  },
};

const dateText = (iso, lang) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? String(iso) : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'long', timeStyle: 'short' }).format(date);
};

/* host: { modal(html) -> element, close(), lang(), copy(link, { field }) -> Promise<boolean> }. */
export function createSendView(host) {
  /* The window Enviar. Two ways in a segmented control at the top: «Para que firme» (sign) and «Solo enviar» (share), when modes has both.
     onSubmit(name, mode) -> Promise<{ ok: true, link, copied } | { ok: false, reason }>; it runs only when Copiar enlace is pressed.
     later (optional): a Promise of the mode to show first, for when it is only known after the window opens; it applies only if she
     has not picked one and nothing was sent.
     awake() says whether the API has answered on this page; while it has not, the button says «Despertando…» after wakingAfterMs. */
  /* codeChannels (optional): a Promise of the channels of the code to sign (['sms', 'email'], one or none). With any, «Para que firme»
     shows one row, «Pedir un código para firmar», off by default; on, it asks for the mobile or email and onSubmit gets { code: { channel, to } }. */
  /* blocked (optional): { mode: why } for a way that can't be used here (a document with a digital signature can't go to sign): its tab shows, off, with why as its title. */
  function showSend({ name = '', mode: firstMode = 'sign', modes = ['sign', 'share'], later = null, onSubmit, awake = () => true, wakingAfterMs = 4000, codeChannels = null, blocked = {} }) {
    const seg = `<div class="sd-seg" role="radiogroup" aria-label="Cómo enviarlo">${['sign', 'share'].map(m => {
      const why = !modes.includes(m) ? (blocked[m] ?? '') : '';
      return `<button type="button" role="radio" data-mode="${m}"${why || !modes.includes(m) ? ` disabled aria-disabled="true" title="${esc(why)}"` : ''}>${MODES[m].tab}</button>`;
    }).join('')}</div>`;
    const root = host.modal(`<h2>${MODES[firstMode].title}</h2>${seg}
      <div class="field"><label for="sendWho">${MODES[firstMode].who}</label><input id="sendWho" maxlength="80" autocomplete="off" placeholder="${MODES[firstMode].ph ?? ''}" value="${esc(name)}"></div>
      <div class="sd-code" id="sendCode" hidden>
        <label class="sd-code-on"><input type="checkbox" id="sendCodeOn"><span>Pedir un código para firmar</span></label>
        <button type="button" class="sd-tip" id="sendCodeTip" aria-label="Cuándo usarlo" aria-describedby="sendCodeTipText" aria-expanded="false">${INFO_ICON}</button>
        <span class="sd-tip-text" id="sendCodeTipText" role="tooltip" hidden>Antes de firmar, la persona recibe un código de 6 cifras por SMS o correo. Confirma que firma quien dice ser. Todavía no está activado en esta versión.</span>
      </div>
      <div class="field" id="sendCodeField" hidden><label for="sendCodeTo">Móvil o correo</label><input id="sendCodeTo" maxlength="254" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="email"></div>
      <div class="field" id="sendLinkField" hidden><label for="sendLink">${MODES[firstMode].link}</label><input id="sendLink" readonly></div>
      <p class="muted sd-note" id="sendNote">${MODES[firstMode].note}</p>
      <p class="sd-error" id="sendError" role="alert" hidden></p>
      <div class="actions"><button class="btn g" type="button" id="sendCancel">Cancelar</button><button class="btn primary" type="button" id="sendGo">Copiar enlace</button></div>`);
    const who = root.querySelector('#sendWho');
    const go = root.querySelector('#sendGo');
    const cancel = root.querySelector('#sendCancel');
    const error = root.querySelector('#sendError');
    const note = root.querySelector('#sendNote');
    const link = root.querySelector('#sendLink');
    const tabs = [...root.querySelectorAll('.sd-seg [data-mode]')];
    let busy = false;
    let sent = false;
    let mode = firstMode;
    let picked = false; // she chose a way, or pressed Copiar enlace: the later default no longer applies

    const showError = text => { error.textContent = text; error.hidden = !text; };
    const setMode = next => {
      mode = next;
      const words = MODES[mode];
      root.querySelector('h2').textContent = words.title;
      root.querySelector('label[for="sendWho"]').textContent = words.who;
      root.querySelector('#sendWho').placeholder = words.ph ?? '';
      root.querySelector('label[for="sendLink"]').textContent = words.link;
      note.textContent = words.note;
      paintCode();
      tabs.forEach(tab => {
        const on = tab.dataset.mode === mode;
        tab.setAttribute('aria-checked', String(on));
        tab.tabIndex = on ? 0 : -1;
      });
    };
    const locked = () => busy || Boolean(link.value);

    /* The code to sign: hidden until the API says which channels it has, and only for «Para que firme». */
    const codeRow = root.querySelector('#sendCode');
    const codeOn = root.querySelector('#sendCodeOn');
    const codeField = root.querySelector('#sendCodeField');
    const codeTo = root.querySelector('#sendCodeTo');
    const tip = root.querySelector('#sendCodeTip');
    const tipText = root.querySelector('#sendCodeTipText');
    let channels = [];
    function paintCode() {
      const offered = channels.length > 0 && mode === 'sign';
      codeRow.hidden = mode !== 'sign'; // the option always shows; without a provider switched on it can't be ticked
      codeOn.disabled = !offered;
      if (!offered) codeOn.checked = false;
      codeField.hidden = !offered || !codeOn.checked;
    }
    const showTip = on => { tipText.hidden = !on; tip.setAttribute('aria-expanded', String(on)); };
    tip.onclick = () => showTip(tipText.hidden);
    tip.onmouseenter = () => showTip(true);
    tip.onmouseleave = () => showTip(false);
    tip.onblur = () => showTip(false);
    codeOn.onchange = () => {
      showError('');
      paintCode();
      if (codeOn.checked) codeTo.focus();
    };
    codeTo.oninput = () => showError('');
    codeChannels?.then(list => {
      if (!root.isConnected || !Array.isArray(list) || !list.length) return;
      channels = list;
      const words = codeWords(channels);
      root.querySelector('label[for="sendCodeTo"]').textContent = words.label;
      codeTo.inputMode = channels.includes('email') ? 'email' : 'tel';
      tipText.textContent = words.tip;
      paintCode();
    }, () => {});
    tabs.forEach((tab, i) => {
      tab.onclick = () => {
        if (busy || tab.disabled || tab.dataset.mode === mode) return;
        if (link.value) unsend(); // a link was made in the other way: it stays valid, and this way starts again
        picked = true;
        showError('');
        setMode(tab.dataset.mode);
      };
      tab.onkeydown = e => { // arrows move between the two, as in any group of radio buttons
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const next = tabs[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? tabs.length - 1 : 1)) % tabs.length];
        if (next.disabled) return;
        next.focus();
        next.click();
      };
    });
    setMode(firstMode);
    later?.then(next => { if (next && MODES[next] && modes.includes(next) && !picked && !locked() && root.isConnected) setMode(next); }, () => {});

    cancel.onclick = host.close;
    link.onfocus = () => link.select();
    who.oninput = () => showError('');

    /* After the send: «Listo» with the link copied, or, if the clipboard did not take it, «Copiar enlace» again:
       the link exists now, so that click copies at once. Only if that fails too does it ask to copy it by hand. */
    const unsend = () => {
      link.value = '';
      sent = false;
      who.readOnly = false;
      codeTo.readOnly = false;
      root.querySelector('#sendLinkField').hidden = true;
      cancel.hidden = false;
      go.textContent = 'Copiar enlace';
    };
    const showSent = copied => {
      who.readOnly = true;
      codeTo.readOnly = true;
      codeOn.disabled = true;
      root.querySelector('#sendLinkField').hidden = false;
      cancel.hidden = true;
      if (copied === null) {
        go.textContent = 'Copiar enlace';
        return go.focus();
      }
      sent = true;
      note.textContent = copied ? MODES[mode].copied : 'No se ha podido copiar. Cópialo a mano.';
      go.innerHTML = `${CHECK_ICON}Listo`;
      link.focus();
      link.select(); // CB-02: if the clipboard failed, the link is already selected
    };

    go.onclick = async () => {
      if (sent) return host.close();
      if (busy) return;
      if (link.value) { // the send went out but the first copy did not: copy it now, inside this click
        busy = true;
        const copied = await host.copy(link.value, { field: () => link });
        busy = false;
        if (root.isConnected) showSent(copied);
        return;
      }
      picked = true;
      if (!who.value.trim()) { // CB-06: nothing is sent without a name
        showError(MODES[mode].noName);
        who.focus();
        return;
      }
      const wantsCode = mode === 'sign' && !codeRow.hidden && codeOn.checked;
      const code = wantsCode ? codeDestination(codeTo.value, channels) : null;
      if (wantsCode && !code) {
        showError(SEND_ERRORS.bad_destination);
        codeTo.focus();
        return;
      }
      busy = true;
      go.disabled = true;
      showError('');
      go.textContent = 'Enviando…';
      const waking = setTimeout(() => { if (!awake()) go.textContent = 'Despertando…'; }, wakingAfterMs);
      // the status line takes the place of the note while it sends, and says why when it takes long
      const status = showStatus({ text: SENDING, hint: awake() ? SLOW_HINT : WAKING_HINT, mount: root });
      root.querySelector('.actions').before(status.el);
      note.hidden = true;
      let result;
      try {
        // a PDF over the limit is compressed first: the line says so, then goes back to sending
        const onStage = stage => status.update(stage === 'compress' ? { text: COMPRESSING_TO_SEND, hint: LONG_HINT } : { text: SENDING, hint: awake() ? SLOW_HINT : WAKING_HINT });
        result = await onSubmit(who.value, mode, code ? { onStage, code } : { onStage });
      } catch {
        result = { ok: false, reason: 'network' };
      }
      clearTimeout(waking);
      status.close();
      note.hidden = false;
      busy = false;
      go.disabled = false;
      if (!root.isConnected) return;
      if (!result.ok) { // CB-01: the state stays unsent and the window lets her try again
        go.textContent = 'Copiar enlace';
        return showError(SEND_ERRORS[result.reason] ?? SEND_ERRORS.network);
      }
      link.value = result.link;
      showSent(result.copied ? true : null);
    };
    return root;
  }

  /* The link again when the clipboard did not take it (Enviar or remind without a click): «Copiar enlace» copies it in this click;
     if that fails too, it asks to copy it by hand. onCopied() runs when it is copied. */
  function showLink(link, { onCopied = () => {} } = {}) {
    const root = host.modal(`<h2>Enlace para firmar</h2>
      <div class="field"><label for="sendLink">Enlace para firmar</label><input id="sendLink" readonly value="${esc(link)}"></div>
      <p class="muted sd-note" id="linkNote" hidden>No se ha podido copiar. Cópialo a mano.</p>
      <div class="actions"><button class="btn primary" type="button" id="linkCopy">Copiar enlace</button></div>`);
    const input = root.querySelector('#sendLink');
    const go = root.querySelector('#linkCopy');
    let failed = false;
    input.onfocus = () => input.select();
    go.onclick = async () => {
      if (failed) return host.close();
      if (await host.copy(link, { field: () => input })) {
        host.close();
        return onCopied();
      }
      if (!root.isConnected) return;
      failed = true;
      root.querySelector('#linkNote').hidden = false;
      go.innerHTML = `${CHECK_ICON}Listo`;
      input.focus();
      input.select();
    };
    go.focus();
    return root;
  }

  /* The record of a signature in a window; onDownload saves it as a PDF. */
  function showRecord(entry, { onDownload } = {}) {
    const rows = recordRows({ ...entry.record, signerName: entry.record?.signerName ?? entry.signer });
    const code = codeRows(entry.record?.code).map(r => `<dt>${esc(r.label)}</dt><dd><span class="a-noi18n">${esc(dateText(r.time, host.lang()))}</span> · <span>${esc(r.via)}</span></dd>`).join('');
    const root = host.modal(`<h2>Registro de firma</h2>
      <dl class="sd-record">${rows.map(r => `<dt>${esc(r.label)}</dt><dd class="${r.value === NO_STAMP ? '' : 'a-noi18n'}${r.label.startsWith('Huella') ? ' sd-hash' : ''}">${esc(r.label === 'Cuándo' ? dateText(r.value, host.lang()) : r.time ? `${dateText(r.time, host.lang())}, ${r.authority}` : r.value)}</dd>`).join('')}${code}</dl>
      <p class="muted sd-note">Firma electrónica simple. El registro se guarda aparte del documento firmado.</p>
      <div class="actions">${onDownload ? '<button class="btn" type="button" id="recordDownload">Descargar registro</button>' : ''}<button class="btn primary" type="button" id="recordClose">Cerrar</button></div>`);
    root.querySelector('#recordClose').onclick = host.close;
    const download = root.querySelector('#recordDownload');
    if (download) download.onclick = async () => {
      download.disabled = true;
      try { await onDownload(); } catch (error) { host.onError?.(error); } finally { download.disabled = false; }
    };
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
