/* The screen of the person who signs, /firmar/: the pages, her blanks, her signature, and the answers. Presentation. */
import { mountPage } from '../pdf/view.js';
import { prefersReducedMotion, scrollBehavior } from '../motion/index.js';
import { placeBlank, firstEmptyBlank, cleanReason, MAX_REASON } from './service.js';
import { createDeskSignature } from './desk-signature-view.js';
import { showStatus, OPENING, SENDING_SIGNATURE, WAKING_HINT, SLOW_HINT } from '../status/index.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const TICK = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5L20 7"/></svg>';
const CONFETTI = ['#8a83ff', '#ffd66b', '#7ee0b5', '#ff9bb3', '#9fd3ff'];
const MAX_VALUE = 200;
const LABELS = { name: 'Nombre', dni: 'DNI / NIE', address: 'Domicilio', email: 'Correo', phone: 'Teléfono', iban: 'IBAN' };

/* Why the screen has nothing to sign. */
const PROBLEMS = {
  not_found: ['Este enlace no existe o ha caducado.', 'Pídele a quien te lo envió que lo mande otra vez.'],
  already_answered: ['Este documento ya está respondido.', 'No hace falta que hagas nada más.'],
  unavailable: ['El servicio no está disponible ahora.', 'Inténtalo de nuevo en unos minutos.'],
  network: ['No se ha podido cargar el documento.', 'Comprueba la conexión e inténtalo de nuevo.'],
  bad_document: ['No se puede abrir este documento.', 'Pídele a quien te lo envió que lo mande otra vez.'],
};
const SEND_FAILED = {
  network: 'No se ha enviado. Comprueba la conexión e inténtalo de nuevo.',
  unavailable: 'No se ha enviado. El servicio no está disponible ahora; inténtalo de nuevo.',
  already_answered: 'Este documento ya está respondido.',
  not_found: 'Este enlace ya no existe o ha caducado.',
  too_large: 'El documento firmado pesa demasiado para enviarlo.',
  bad_document: 'No se ha podido enviar el documento firmado.',
  rate_limited: 'Demasiados intentos. Espera un poco e inténtalo de nuevo.',
};

/* A computer: a wide window or a mouse or trackpad. The document then shows large with the signature in a panel at its side. */
export const DESKTOP = '(min-width: 900px), (pointer: fine)';
const isDesktop = () => globalThis.matchMedia?.(DESKTOP)?.matches === true;

const dateText = (iso, lang) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'long' }).format(date);
};

/* A pad to draw a signature with a finger or a pointer; the PNG has a transparent background. */
function createPad(root, { onInk, onClear, label, color = '#1f2a6b' }) {
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext?.('2d');
  let down = false;
  let inked = false;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'padclear';
  clear.textContent = label;
  clear.hidden = true;
  root.appendChild(clear);

  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !ctx) return;
    const d = globalThis.devicePixelRatio || 1;
    canvas.width = r.width * d;
    canvas.height = r.height * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
  };
  const at = e => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  canvas.addEventListener('pointerdown', e => {
    if (!ctx) return;
    if (canvas.width < 10) size();
    down = true;
    try { canvas.setPointerCapture?.(e.pointerId); } catch { /* the pointer is gone: the stroke goes on without capture */ }
    ctx.beginPath();
    ctx.moveTo(...at(e));
    if (!inked) { inked = true; clear.hidden = false; onInk(); }
  });
  canvas.addEventListener('pointermove', e => {
    if (!down || !ctx) return;
    ctx.lineTo(...at(e));
    ctx.stroke();
  });
  const up = () => { down = false; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  const api = {
    size,
    clear() {
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      inked = false;
      clear.hidden = true;
      const hint = root.querySelector('.hint');
      if (hint) hint.hidden = false;
    },
    get inked() { return inked; },
    /* The drawing as bytes of a PNG, or null if nothing was drawn. */
    png() {
      if (!inked) return null;
      const text = atob(canvas.toDataURL('image/png').split(',')[1]);
      return Uint8Array.from(text, c => c.charCodeAt(0));
    },
  };
  clear.onclick = e => { e.stopPropagation(); api.clear(); onClear(); };
  return api;
}

const shake = el => el?.animate?.([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], { duration: 200 });

/* A burst of confetti over an element; nothing with reduced motion. */
export function celebrate(anchor) {
  if (prefersReducedMotion()) return;
  const r = (anchor || document.body).getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  for (let i = 0; i < 22; i++) {
    const piece = document.createElement('i');
    piece.className = 'confetti';
    piece.style.cssText = `left:${cx}px;top:${cy}px;background:${CONFETTI[i % CONFETTI.length]}${i % 3 ? '' : ';border-radius:50%;width:8px;height:8px'}`;
    document.body.appendChild(piece);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
    const speed = 90 + Math.random() * 120;
    const dx = Math.cos(angle) * speed;
    const dy = Math.sin(angle) * speed;
    const run = piece.animate?.([
      { transform: 'translate(-50%,-50%) rotate(0)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx * 0.7}px),calc(-50% + ${dy * 0.7}px)) rotate(${(Math.random() * 360) | 0}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(calc(-50% + ${dx}px),calc(-50% + ${dy + 140}px)) rotate(${(Math.random() * 720 - 360) | 0}deg)`, opacity: 0 },
    ], { duration: 1100 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.35,1)' });
    if (run) run.onfinish = () => piece.remove();
    else piece.remove();
  }
}

/* host: { root, t(text) -> text in her language, lang, logo (the address of the logo image), desktop (optional: true on a computer;
   by default, what the window says) }. */
export function createSignerView(host) {
  const { root, t, lang, logo = '' } = host;
  const desktop = host.desktop ?? isDesktop();
  const text = value => esc(t(value));

  const whoAsks = info => (info.headline ? t(info.headline) : info.senderName ? t(`${info.senderName} te pide que firmes`) : t('Te piden que firmes'));
  const subOf = info => [info.documentName, info.expiresAt && dateText(info.expiresAt, lang) ? t(`Caduca el ${dateText(info.expiresAt, lang)}`) : ''].filter(Boolean).join(' · ');
  const privacy = `<a class="sg-priv" href="/privacidad${lang === 'en' ? '?lang=en' : ''}" target="_blank" rel="noopener">${text('Privacidad')}</a>`;
  const head = (info = {}) => {
    const sub = subOf(info);
    return `<header class="sg-head"><img src="${esc(logo)}" alt="" width="22" height="17"><div><b>${esc(whoAsks(info))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${privacy}</header>`;
  };
  const frame = (info, body) => { root.classList.remove('sg-desk'); root.innerHTML = `${head(info)}${body}`; };

  /* While the document comes: the status line, and after 3 s that the server may be waking up. */
  function showLoading() {
    frame({}, '<main class="sg-body sg-center"></main>');
    const status = showStatus({ text: OPENING, hint: WAKING_HINT, mount: root.querySelector('main'), lang });
    status.el.classList.add('sg-status');
  }

  /* kind: a key of PROBLEMS. onRetry (optional) shows a button to try again. */
  function showProblem(kind, onRetry) {
    const [title, hint] = PROBLEMS[kind] ?? PROBLEMS.unavailable;
    frame({}, `<main class="sg-body sg-center"><div class="signed-ok" role="status"><b>${text(title)}</b><span class="muted">${text(hint)}</span>${onRetry ? `<button class="btn g" type="button" id="sgRetry">${text('Reintentar')}</button>` : ''}</div></main>`);
    root.querySelector('#sgRetry')?.addEventListener('click', onRetry);
  }

  /* On a computer: the pages on the left and, on the right, a panel with who asks, her blanks, Dibujar and Escribir, Firmar and No firmar.
     The ids are those of the phone, so the steps are the same. */
  function showDesk(info) {
    const sub = subOf(info);
    root.classList.add('sg-desk');
    root.innerHTML = `<main class="sg-body sg-doc" id="sgScroll" aria-label="${text('Documento')}"></main>
      <aside class="sg-panel" id="sgFoot" aria-labelledby="sgWho">
        <header class="sg-phead"><img src="${esc(logo)}" alt="" width="22" height="17"><div><b id="sgWho">${esc(whoAsks(info))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></header>
        <div class="sg-pmain">
          <div class="sg-edit" id="sgEdit" hidden>
            <label for="sgEditIn" id="sgEditLabel"></label>
            <input id="sgEditIn" maxlength="${MAX_VALUE}" autocomplete="off" autocapitalize="off" spellcheck="false">
            <button class="btn g" type="button" id="sgEditDone">${text('Listo')}</button>
          </div>
          <div class="sg-sign" id="sgSign">
            <div class="sg-sig" id="sgSig"></div>
            <p class="muted sg-tap" id="sgTapHint" hidden>${text('Haz clic en el documento donde quieres firmar')}</p>
          </div>
          <p class="sg-error" id="sgError" role="alert" hidden></p>
        </div>
        <div class="sg-pfoot">
          <button class="btn primary" type="button" id="sgDone">${text('Firmar')}</button>
          <button class="btn quiet" type="button" id="sgNo">${text('No firmar')}</button>
          ${privacy}
        </div>
      </aside>`;
  }

  /* The pages and the footer. info: { senderName, documentName, expiresAt }; pages: the pages of the PDF with their geometry as { page, size: { w, h }, geo };
     blanks: those the sender left empty; spot: { page, x, y } or null.
     onSign({ values, png, at }) and onDecline(reason) -> Promise<{ ok } | { ok: false, reason }>; onSigned(result) -> the "signed" screen. */
  function showDocument({ info, pages, blanks, spot, onSign, onDecline, afterSigned, afterDeclined }) {
    const values = blanks.map(() => '');
    let tap = null;
    let busy = false;
    let editing = -1;

    if (desktop) showDesk(info);
    else frame(info, `<main class="sg-body" id="sgScroll"></main>
      <footer class="sg-foot glass" id="sgFoot">
        <p class="sg-error" id="sgError" role="alert" hidden></p>
        <div class="sg-sign" id="sgSign">
          <div class="pad" id="sgPad"><canvas></canvas><div class="hint">${text('Firma aquí con el dedo')}</div></div>
          <p class="muted sg-tap" id="sgTapHint" hidden>${text('Toca en el documento dónde quieres firmar')}</p>
          <button class="btn primary" type="button" id="sgDone">${text('Firmar')}</button>
          <button class="btn quiet" type="button" id="sgNo">${text('No firmar')}</button>
        </div>
        <div class="sg-edit" id="sgEdit" hidden>
          <label for="sgEditIn" id="sgEditLabel"></label>
          <input id="sgEditIn" maxlength="${MAX_VALUE}" autocomplete="off" autocapitalize="off" spellcheck="false">
          <button class="btn primary" type="button" id="sgEditDone">${text('Listo')}</button>
        </div>
      </footer>`);
    const scroll = root.querySelector('#sgScroll');
    const foot = root.querySelector('#sgFoot');
    const error = root.querySelector('#sgError');
    const signBox = root.querySelector('#sgSign');
    const editBox = root.querySelector('#sgEdit');
    const editIn = root.querySelector('#sgEditIn');
    const done = root.querySelector('#sgDone');
    const sheets = [];
    const blankEls = [];

    const showError = message => { error.textContent = message ? t(message) : ''; error.hidden = !message; };

    /* The sheets with their blanks and the mark where to sign. */
    pages.forEach(({ page, size, geo }, index) => {
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.style.aspectRatio = `${size.w} / ${size.h}`;
      const content = document.createElement('div');
      content.className = 'content';
      const draw = document.createElement('div');
      draw.style.cssText = 'position:absolute;inset:0';
      content.appendChild(draw);
      sheet.appendChild(content);
      scroll.appendChild(sheet);
      mountPage(draw, page, desktop ? 1000 : 600);
      sheets.push(content);

      blanks.forEach((blank, i) => {
        if (blank.page !== index + 1) return;
        const at = placeBlank(blank, geo);
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'sg-blank';
        el.dataset.i = String(i);
        el.setAttribute('aria-label', t(LABELS[blank.key] ?? 'Rellena este hueco'));
        Object.assign(el.style, { left: `${at.left}%`, top: `${at.top}%`, width: `${at.width}%`, height: `${at.height}%`, fontSize: `${at.size}cqw` });
        el.onclick = () => edit(i);
        content.appendChild(el);
        blankEls[i] = el;
      });
    });

    /* Where she signs: the mark of the sender, or the place she taps. */
    const mark = document.createElement('span');
    mark.className = 'sg-spot';
    mark.textContent = t('Firma aquí');
    const place = (point, instant) => {
      const content = sheets[point.page - 1];
      if (!content) return;
      mark.style.left = `${point.x}%`;
      mark.style.top = `${point.y}%`;
      content.appendChild(mark);
      if (!instant && !prefersReducedMotion()) mark.animate?.([{ transform: 'translate(-50%,-50%) scale(.8)', opacity: 0 }, { transform: 'translate(-50%,-50%)', opacity: 1 }], { duration: 220 });
    };
    if (spot) place(spot, true);
    else root.querySelector('#sgTapHint').hidden = false;
    sheets.forEach((content, i) => content.addEventListener('click', e => {
      if (spot || e.target.closest('.sg-blank')) return;
      const r = content.getBoundingClientRect();
      tap = { page: i + 1, x: Math.max(4, Math.min(96, ((e.clientX - r.left) / r.width) * 100)), y: Math.max(3, Math.min(97, ((e.clientY - r.top) / r.height) * 100)) };
      place(tap);
      root.querySelector('#sgTapHint').hidden = true;
      showError('');
    }));

    const paint = i => {
      const el = blankEls[i];
      if (!el) return;
      el.textContent = values[i];
      el.classList.toggle('filled', Boolean(values[i].trim()));
      const label = t(LABELS[blanks[i].key] ?? 'Rellena este hueco');
      el.setAttribute('aria-label', values[i].trim() ? `${label}: ${values[i]}` : label);
    };

    function edit(i) {
      editing = i;
      signBox.hidden = !desktop; // on a computer the panel has room for both
      editBox.hidden = false;
      root.querySelector('#sgEditLabel').textContent = t(LABELS[blanks[i].key] ?? 'Rellena este hueco');
      editIn.value = values[i];
      editIn.focus();
      blankEls[i]?.scrollIntoView?.({ block: 'center', behavior: scrollBehavior() });
    }
    function stopEditing() {
      const was = editing;
      editing = -1;
      editBox.hidden = true;
      signBox.hidden = false;
      if (desktop) blankEls[was]?.focus();
    }
    editIn.oninput = () => { values[editing] = editIn.value; paint(editing); showError(''); };
    editIn.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); stopEditing(); } };
    root.querySelector('#sgEditDone').onclick = stopEditing;

    /* Her signature: the pad of the phone, or Dibujar and Escribir on a computer. png() -> bytes | null, or a Promise of them. */
    let signature;
    if (desktop) {
      const desk = createDeskSignature(root.querySelector('#sgSig'), { t, onChange: () => showError('') });
      requestAnimationFrame(() => desk.focusDraw());
      signature = {
        png: () => desk.png(),
        missing() { desk.focusMissing(); return [desk.missing(), desk.mode === 'type' ? 'Escribe tu nombre' : 'Dibuja tu firma']; },
      };
    } else {
      const pad = createPad(root.querySelector('#sgPad'), {
        label: t('Borrar'),
        onInk() { root.querySelector('#sgPad .hint').hidden = true; showError(''); },
        onClear() {},
      });
      requestAnimationFrame(() => pad.size());
      signature = { png: () => pad.png(), missing: () => [root.querySelector('#sgPad'), 'Dibuja tu firma'] };
    }
    const tapText = desktop ? 'Haz clic en el documento donde quieres firmar' : 'Toca en el documento dónde quieres firmar';

    /* Opens at the first blank of hers, or at the mark where to sign. */
    const first = firstEmptyBlank(blanks, values);
    requestAnimationFrame(() => {
      const target = first >= 0 ? blankEls[first] : mark.isConnected ? mark : null;
      target?.scrollIntoView?.({ block: 'center' });
    });

    done.onclick = async () => {
      if (busy) return;
      const missing = firstEmptyBlank(blanks, values);
      if (missing >= 0) { // she does not move on while a blank is empty
        blankEls[missing]?.scrollIntoView?.({ block: 'center', behavior: scrollBehavior() });
        shake(blankEls[missing]);
        return edit(missing);
      }
      const at = spot ?? tap;
      let png = null;
      try {
        png = signature.png();
        if (png?.then) { // the typed name waits for its font: one press at a time meanwhile
          busy = true;
          png = await png;
        }
      } catch { png = null; }
      busy = false;
      if (!png) { const [el, message] = signature.missing(); shake(el); return showError(message); }
      if (!at) { root.querySelector('#sgTapHint').hidden = false; shake(root.querySelector('#sgTapHint')); return showError(tapText); }
      busy = true;
      done.disabled = true;
      showError('');
      const status = showStatus({ text: SENDING_SIGNATURE, hint: SLOW_HINT, mount: error.parentElement, lang });
      error.before(status.el);
      let result;
      try { result = await onSign({ values, png, at }); } catch { result = { ok: false, reason: 'network' }; }
      status.close();
      busy = false;
      done.disabled = false;
      if (!result.ok) return showError(SEND_FAILED[result.reason] ?? SEND_FAILED.network); // CB-05: nothing she drew or wrote is lost
      afterSigned(result);
    };

    root.querySelector('#sgNo').onclick = () => {
      // on a computer the reason takes the place of the panel and the document stays in view
      const hide = desktop ? [...foot.children].filter(el => !el.matches('.sg-phead')) : [scroll, foot];
      const back = () => { // back to the document with everything as she left it
        root.querySelector('#sgDecline')?.remove();
        hide.forEach(el => { el.hidden = false; });
        if (desktop) root.querySelector('#sgNo').focus();
      };
      hide.forEach(el => { el.hidden = true; });
      const box = document.createElement(desktop ? 'div' : 'main');
      box.className = desktop ? 'sg-pdecline' : 'sg-body';
      box.id = 'sgDecline';
      box.innerHTML = `<div class="decline"><b>${text('¿Por qué no lo firmas?')}</b>
        <textarea id="sgWhy" rows="3" maxlength="${MAX_REASON}" aria-label="${text('¿Por qué no lo firmas?')}" placeholder="${esc(t(info.senderName ? `Opcional. ${info.senderName} lo verá.` : 'Opcional. Quien te lo envió lo verá.'))}"></textarea>
        <p class="sg-error" id="sgNoError" role="alert" hidden></p>
        <div class="actions"><button class="btn g" type="button" id="sgBack">${text('Volver')}</button><button class="btn primary" type="button" id="sgSendNo">${text('Enviar respuesta')}</button></div></div>`;
      (desktop ? foot : root).appendChild(box);
      box.querySelector('#sgBack').onclick = back;
      box.querySelector('#sgSendNo').onclick = async () => {
        const send = box.querySelector('#sgSendNo');
        const note = box.querySelector('#sgNoError');
        send.disabled = true;
        note.hidden = true;
        let result;
        try { result = await onDecline(cleanReason(box.querySelector('#sgWhy').value)); } catch { result = { ok: false, reason: 'network' }; }
        send.disabled = false;
        if (!result.ok) { // CB-05: what she wrote stays
          note.textContent = t(SEND_FAILED[result.reason] ?? SEND_FAILED.network);
          note.hidden = false;
          return;
        }
        afterDeclined(result);
      };
      box.querySelector('#sgWhy').focus();
    };
  }

  /* The page opened from the QR of the computer: only a pad. No document is shown or sent.
     onSend(png) -> Promise<{ ok } | { ok: false, reason }>; afterSent() shows the end. */
  function showSignaturePad({ onSend, afterSent }) {
    frame({ headline: 'Tu firma para el ordenador' }, `<main class="sg-body sg-center"><div class="sg-phone">
        <b>${text('Dibuja tu firma')}</b>
        <div class="pad sg-bigpad" id="sgPad"><canvas></canvas><div class="hint">${text('Firma aquí con el dedo')}</div></div>
        <p class="sg-error" id="sgError" role="alert" hidden></p>
        <button class="btn primary" type="button" id="sgGive">${text('Enviar firma')}</button></div></main>`);
    const error = root.querySelector('#sgError');
    const give = root.querySelector('#sgGive');
    let busy = false;
    const pad = createPad(root.querySelector('#sgPad'), {
      label: t('Borrar'),
      onInk() { root.querySelector('#sgPad .hint').hidden = true; error.hidden = true; },
      onClear() {},
    });
    requestAnimationFrame(() => pad.size());
    give.onclick = async () => {
      if (busy) return;
      const png = pad.png();
      if (!png) { shake(root.querySelector('#sgPad')); error.textContent = t('Dibuja tu firma'); error.hidden = false; return; }
      busy = true;
      give.disabled = true;
      error.hidden = true;
      let result;
      try { result = await onSend(png); } catch { result = { ok: false, reason: 'network' }; }
      busy = false;
      give.disabled = false;
      if (!result.ok) { // CB-05: what she drew stays
        error.textContent = t(SEND_FAILED[result.reason] ?? SEND_FAILED.network);
        error.hidden = false;
        return;
      }
      afterSent();
    };
  }

  /* The signature reached the computer. */
  function showSignatureSent() {
    frame({ headline: 'Tu firma para el ordenador' }, `<main class="sg-body sg-center"><div class="signed-ok" role="status"><div class="tick">${TICK}</div><b>${text('Firma enviada')}</b>
      <span class="muted">${text('Ya puedes volver al ordenador.')}</span></div></main>`);
  }

  /* "Firmado": the sender gets the PDF; she can download her copy. */
  function showSigned({ senderName, onDownload }) {
    const who = senderName || 'Quien te lo envió';
    frame({}, `<main class="sg-body sg-center"><div class="signed-ok" role="status"><div class="tick">${TICK}</div><b>${text('¡Firmado!')}</b>
      <span class="muted">${esc(t(`${who} recibe el PDF firmado.`))}</span>
      <button class="btn g" type="button" id="sgCopy">${text('Descargar tu copia')}</button></div></main>`);
    root.querySelector('#sgCopy').onclick = onDownload;
    setTimeout(() => celebrate(root.querySelector('.tick')), 200);
  }

  function showDeclined({ senderName }) {
    const who = senderName || 'Quien te lo envió';
    frame({}, `<main class="sg-body sg-center"><div class="signed-ok" role="status"><b>${text('Respuesta enviada')}</b><span class="muted">${esc(t(`${who} sabrá que no lo has firmado.`))}</span></div></main>`);
  }

  return { showLoading, showProblem, showDocument, showSigned, showDeclined, showSignaturePad, showSignatureSent };
}
