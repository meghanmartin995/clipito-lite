/* The code to sign on /firmar/: «Te hemos enviado un código a ···678», six digits and Reenviar, before the document. Presentation. */
import { CODE_LENGTH, codeDigits } from './code.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* Why the code did not go or did not open the document. */
export const CODE_FAILED = {
  code_expired: 'El código ha caducado. Pide otro.',
  code_locked: 'Demasiados intentos. Pide otro código.',
  no_more_codes: 'No se pueden enviar más códigos. Pídele a quien te lo envió que lo mande otra vez.',
  code_not_sent: 'No se ha podido enviar el código. Inténtalo de nuevo.',
  rate_limited: 'Demasiados intentos. Espera un poco e inténtalo de nuevo.',
  network: 'No se ha podido comprobar. Comprueba la conexión e inténtalo de nuevo.',
  unavailable: 'El servicio no está disponible ahora. Inténtalo de nuevo en unos minutos.',
  not_found: 'Este enlace ya no existe o ha caducado.',
  already_answered: 'Este documento ya está respondido.',
};
const wrongText = left => (left === 1 ? 'El código no es correcto. Te queda 1 intento.' : `El código no es correcto. Te quedan ${left} intentos.`);

/* host: { root, t(text), frame(info, body) } as the signer view has them. */
export function createCodeView({ root, t, frame }) {
  const text = value => esc(t(value));

  /* status: { to, sent, resendIn } from the API. onSend() and onVerify(code) -> Promise<status result>; afterVerified() opens the document.
     When no code is waiting (first visit, or the last one expired), one is asked for at once. */
  function showCode({ info, status, onSend, onVerify, afterVerified }) {
    frame(info, `<main class="sg-body sg-center"><form class="sg-code" id="sgCodeForm" novalidate>
        <b id="sgCodeTitle"></b>
        <input id="sgCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="${CODE_LENGTH}" aria-labelledby="sgCodeTitle" required>
        <p class="sg-error" id="sgCodeError" role="alert" hidden></p>
        <button class="btn primary" type="submit" id="sgCodeGo">${text('Continuar')}</button>
        <button class="btn quiet" type="button" id="sgResend">${text('Reenviar')}</button>
      </form></main>`);
    const form = root.querySelector('#sgCodeForm');
    const title = root.querySelector('#sgCodeTitle');
    const input = root.querySelector('#sgCode');
    const error = root.querySelector('#sgCodeError');
    const go = root.querySelector('#sgCodeGo');
    const resend = root.querySelector('#sgResend');
    let wait = 0;
    let timer = null;
    let busy = false;

    const showError = message => { error.textContent = message ? t(message) : ''; error.hidden = !message; };
    const paintResend = () => {
      resend.disabled = busy || wait > 0;
      resend.textContent = wait > 0 ? t(`Reenviar en ${wait} s`) : t('Reenviar');
    };
    const countDown = seconds => {
      clearInterval(timer);
      wait = Math.max(0, seconds | 0);
      paintResend();
      if (!wait) return;
      timer = setInterval(() => {
        if (!form.isConnected) return clearInterval(timer);
        wait -= 1;
        if (wait <= 0) clearInterval(timer);
        paintResend();
      }, 1000);
    };
    const paint = current => {
      title.textContent = current.sent ? t(`Te hemos enviado un código a ${current.to}`) : t('Enviando el código…');
      countDown(current.resendIn ?? 0);
    };

    async function send() {
      busy = true;
      paintResend();
      showError('');
      let result;
      try { result = await onSend(); } catch { result = { ok: false, reason: 'network' }; }
      busy = false;
      if (!form.isConnected) return;
      if (result.ok) {
        if (result.verified) return afterVerified();
        input.value = '';
        paint(result);
        input.focus();
        return;
      }
      if (result.reason === 'too_soon') { // one went out a moment ago
        title.textContent = t(`Te hemos enviado un código a ${status.to}`);
        return countDown(result.resendIn ?? 30);
      }
      if (!status.sent && title.textContent === t('Enviando el código…')) title.textContent = t(`Te enviaremos un código a ${status.to}`);
      paintResend();
      showError(CODE_FAILED[result.reason] ?? CODE_FAILED.network);
    }

    async function verify() {
      if (busy) return;
      const code = codeDigits(input.value);
      if (code.length !== CODE_LENGTH) { input.focus(); return; }
      busy = true;
      go.disabled = true;
      paintResend();
      showError('');
      let result;
      try { result = await onVerify(code); } catch { result = { ok: false, reason: 'network' }; }
      busy = false;
      go.disabled = false;
      if (!form.isConnected) return;
      paintResend();
      if (result.ok && result.verified) {
        clearInterval(timer);
        return afterVerified();
      }
      input.select?.();
      if (result.reason === 'wrong_code') return showError(wrongText(result.left ?? 0));
      showError(result.ok ? CODE_FAILED.code_expired : CODE_FAILED[result.reason] ?? CODE_FAILED.network);
    }

    input.oninput = () => {
      const digits = codeDigits(input.value);
      if (digits !== input.value) input.value = digits;
      showError('');
      if (digits.length === CODE_LENGTH) verify(); // a code pasted or filled by the phone goes on its own
    };
    form.onsubmit = event => { event.preventDefault(); verify(); };
    resend.onclick = () => { if (!busy && wait <= 0) send(); };

    paint(status);
    if (status.sent) input.focus();
    else send();
  }

  return { showCode };
}
