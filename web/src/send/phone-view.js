/* The tab Móvil of the signature window, on the computer: the QR to open on the phone, the wait and its errors. Presentation.
   It gets the QR already drawn from the root: it knows nothing of the link or the token. */
const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* Why the tab has no QR, in the words of the window. */
export const PHONE_ERRORS = {
  expired: 'El código ha caducado.',
  rate_limited: 'Has llegado al límite de hoy. Vuelve mañana.',
  unavailable: 'El servicio no está disponible ahora. Inténtalo más tarde.',
  network: 'No se ha podido crear el código. Comprueba la conexión.',
  bad_signature: 'La firma que ha llegado no se puede usar. Prueba otra vez.',
};

export function createPhoneView() {
  /* While the request is created; waking: the API has not answered yet and takes a while to wake. */
  function showLoading(el, { waking = false } = {}) {
    el.innerHTML = `<div class="qrbox" role="status"><span class="muted"><i class="live"></i>${waking ? 'Despertando…' : 'Preparando el código…'}</span></div>`;
  }

  /* The QR and the wait for the signature. qr: the SVG drawn by qr.js. */
  function showQr(el, { qr }) {
    el.innerHTML = `<div class="qrbox"><div class="qr" id="phoneQr">${qr}</div><b>Escanéalo con la cámara del móvil</b><span class="muted" role="status"><i class="live"></i>Esperando a tu móvil</span></div>`;
  }

  /* No QR: the reason and a button to ask for another. */
  function showError(el, reason, onRetry) {
    el.innerHTML = `<div class="qrbox"><span class="sd-error" role="alert">${esc(PHONE_ERRORS[reason] ?? PHONE_ERRORS.unavailable)}</span><button class="btn g" type="button" id="phoneRetry">${reason === 'expired' ? 'Nuevo código' : 'Reintentar'}</button></div>`;
    el.querySelector('#phoneRetry').onclick = onRetry;
  }

  return { showLoading, showQr, showError };
}
