/* The certificate panel: file (choose, drop, Cambiar), where to find it, password and the error line. Presentation: no rules, no storage.
   index.js gives it what is saved and reads back what was typed. */
import { exportSteps, isCertificateName } from './service.js';
import { PICK, PICK_HINT, STORED, WILL_STORE, CHANGE, WHERE, ON_MAC, ON_WINDOWS, PASSWORD, NEED_P12, SIGN, REMEMBER_TOUCH, SIGN_TOUCH, USE_PASSWORD } from './strings.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const FINGERPRINT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 11v3a8 8 0 0 1-1.5 4.7"/><path d="M8 11a4 4 0 0 1 8 0v1.5a12 12 0 0 1-.6 3.8"/><path d="M5 9.5a7.5 7.5 0 0 1 14 0"/><path d="M4.5 14.5c.3-1 .5-2 .5-3"/><path d="M19 11.5a16 16 0 0 1-.9 5.5"/><path d="M8.2 20a10 10 0 0 0 .8-3"/></svg>';
const LOCK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';

/* The steps of both systems, the person's own first. */
const stepsHtml = platform => [platform, platform === 'windows' ? 'mac' : 'windows'].map(p =>
  `<b>${p === 'mac' ? ON_MAC : ON_WINDOWS}</b><ol style="margin:4px 0 8px 18px;padding:0">${exportSteps(p).map(t => `<li>${esc(t)}</li>`).join('')}</ol>`).join('');

/* root: where the panel is drawn. platform: 'mac' or 'windows'. onReady(ready): true when there is a file and a password,
   or the saved certificate unlocks with Touch ID.
   Returns { show({ stored, file, offerTouch, touch }), current(), showError(text, detail), clearError(), clearPassword(), usePassword() }.
   offerTouch: this browser can remember the key with Touch ID (the checkbox shows, ticked). touch: the saved certificate has its key
   remembered, so no password is asked unless the person picks Usar contraseña. */
export function createPanelView(root, { platform, onReady }) {
  let stored = null; // { fileName, holder } of the saved certificate, or null
  let file = null; // a File chosen or dropped
  let useStored = false;
  let offer = false;
  let remembered = false;
  let withPassword = false;
  let password;
  let remember;

  const touchNow = () => useStored && remembered && !withPassword;

  const draw = () => {
    useStored = Boolean(stored) && !file;
    const touch = touchNow();
    const passwordHtml = touch
      ? `<button type="button" class="linkbtn certpw">${USE_PASSWORD}</button>`
      : `<div class="field"><label for="p12pw">${PASSWORD}</label><input id="p12pw" type="password" autocomplete="off"></div>`
        + (offer && !(useStored && remembered) ? `<label class="remember"><input type="checkbox" id="p12touch" checked>${REMEMBER_TOUCH}</label>` : '');
    root.innerHTML = (useStored
      ? `<div class="filebox has">${LOCK}<span><b>${esc(stored.holder || stored.fileName)}</b><br><small>${STORED}</small></span><button type="button" class="linkbtn certchg" style="margin-left:auto">${CHANGE}</button></div>`
      : `<label class="filebox${file ? ' has' : ''}" for="p12" tabindex="0">${LOCK}<span id="p12name">${file ? `<b>${esc(file.name)}</b><br><small>${WILL_STORE}</small>` : `<b>${PICK}</b><br><small>${PICK_HINT}</small>`}</span><input id="p12" type="file" accept=".p12,.pfx" hidden></label>
        <button type="button" class="linkbtn certhelp">${WHERE}</button><div class="muted certsteps" hidden style="font-size:12px">${stepsHtml(platform)}</div>`)
      + `${passwordHtml}<p class="certerr" id="p12err" role="alert" hidden style="margin:0;color:#ff8a8a;font-size:13px"></p>`;
    password = root.querySelector('#p12pw');
    remember = root.querySelector('#p12touch');
    if (password) password.oninput = ready;
    root.querySelector('.certpw')?.addEventListener('click', usePassword);
    root.querySelector('.certchg')?.addEventListener('click', () => { stored = null; file = null; draw(); });
    root.querySelector('.certhelp')?.addEventListener('click', () => { const p = root.querySelector('.certsteps'); p.hidden = !p.hidden; });
    const box = root.querySelector('label.filebox');
    if (box) {
      root.querySelector('#p12').onchange = e => choose(e.target.files[0]);
      ['dragenter', 'dragover'].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.add('over'); }));
      ['dragleave', 'drop'].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.remove('over'); if (ev === 'drop') choose(e.dataTransfer.files[0]); }));
      // the box opens the file picker from the keyboard too
      box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); root.querySelector('#p12').click(); } });
    }
    ready();
    // the focus goes into the window: the password when there is a file, else the file box (or the first button) when it is outside
    const win = root.closest('[role=dialog]') ?? root;
    if ((file || useStored) && password) password.focus();
    else if (!win.contains(document.activeElement)) (box ?? root.querySelector('.btn.primary:not(:disabled), button'))?.focus();
  };

  function usePassword() {
    withPassword = true;
    draw();
  }

  const choose = f => {
    if (!f) return;
    if (!isCertificateName(f.name)) { root.querySelector('#p12name b').textContent = NEED_P12; return; }
    file = f;
    draw();
  };

  const ready = () => onReady(touchNow() || Boolean((file || useStored) && password?.value));

  return {
    show({ stored: saved = null, file: chosen = null, offerTouch = false, touch = false } = {}) { stored = saved; file = chosen; offer = offerTouch; remembered = touch; withPassword = false; draw(); },
    current: () => ({ file: useStored ? null : file, password: touchNow() ? '' : password?.value ?? '', remember: Boolean(remember?.checked), touch: touchNow() }),
    usePassword,
    showError(text, detail) {
      const p = root.querySelector('.certerr');
      if (!p) return;
      p.textContent = text;
      if (detail) { const small = document.createElement('small'); small.style.display = 'block'; small.textContent = detail; p.appendChild(small); }
      p.hidden = false;
      if (password) { password.setAttribute('aria-invalid', 'true'); password.setAttribute('aria-describedby', 'p12err'); password.focus(); }
    },
    clearError() {
      const p = root.querySelector('.certerr');
      if (p) p.hidden = true;
      password?.removeAttribute('aria-invalid');
      password?.removeAttribute('aria-describedby');
    },
    clearPassword() { if (password) password.value = ''; },
  };
}

/* The compact field of the ask box at the signature site of the page: the password and Firmar, or, when the saved certificate
   has its key remembered, one fingerprint button Firmar con Touch ID and the small link Usar contraseña. Presentation only.
   root: the element of the page (x and y in % of it). holder names the saved certificate for screen readers.
   onSubmit(password, remember) on Enter or Firmar; onTouch() on the fingerprint button; onCancel() on Escape. The password stays in the field until it is removed.
   offerTouch: the key is not remembered yet and this browser can remember it: a small fingerprint toggle (on) after Firmar, Recordar con Touch ID.
   Returns { focus(), setBusy(busy), showError(text), usePassword(), connected(), remove() }. */
export function createQuickView(root, { x, y, holder, touch = false, offerTouch = false, onSubmit, onTouch, onCancel }) {
  const form = document.createElement('form');
  form.className = 'certquick';
  form.style.setProperty('--x', `${x}%`);
  form.style.setProperty('--y', `${y}%`);
  let input = null;
  let button = null;
  let error = null;
  let busy = false;
  let withTouch = touch;
  let remember = offerTouch;
  const clearError = () => { input.classList.remove('bad'); input.removeAttribute('aria-invalid'); input.placeholder = PASSWORD; error.textContent = ''; };

  const draw = () => {
    if (withTouch) {
      form.setAttribute('aria-label', holder ? `${SIGN_TOUCH}: ${holder}` : SIGN_TOUCH);
      form.innerHTML = `<button class="btn primary certtouch" type="submit">${FINGERPRINT}${esc(SIGN_TOUCH)}</button><button type="button" class="linkbtn certpw">${esc(USE_PASSWORD)}</button>`;
      input = null;
      error = null;
      button = form.querySelector('.certtouch');
      form.querySelector('.certpw').addEventListener('click', () => { withTouch = false; draw(); input.focus({ preventScroll: true }); });
      return;
    }
    form.setAttribute('aria-label', holder ? `${PASSWORD}: ${holder}` : PASSWORD);
    const toggle = offerTouch ? `<button type="button" class="certremember" aria-pressed="${remember}" aria-label="${esc(REMEMBER_TOUCH)}" title="${esc(REMEMBER_TOUCH)}">${FINGERPRINT}</button>` : '';
    form.innerHTML = `<input type="password" autocomplete="off" aria-label="${esc(PASSWORD)}" placeholder="${esc(PASSWORD)}"><button class="btn primary" type="submit" disabled>${esc(SIGN)}</button>${toggle}<span class="certquick-error" role="alert"></span>`;
    input = form.querySelector('input');
    button = form.querySelector('button[type=submit]');
    form.querySelector('.certremember')?.addEventListener('click', e => { remember = !remember; e.currentTarget.setAttribute('aria-pressed', String(remember)); });
    error = form.querySelector('.certquick-error');
    input.addEventListener('input', () => { if (input.value) clearError(); button.disabled = busy || !input.value; });
  };
  draw();
  form.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } });
  form.addEventListener('submit', e => { e.preventDefault(); if (withTouch) onTouch?.(); else onSubmit(input.value, remember); });
  ['pointerdown', 'click', 'dblclick'].forEach(ev => form.addEventListener(ev, e => e.stopPropagation()));
  root.appendChild(form);
  return {
    focus() {
      (input ?? button).focus({ preventScroll: true });
      const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      form.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    },
    setBusy(on) {
      busy = on;
      if (input) { button.disabled = on || !input.value; input.readOnly = on; } else button.disabled = on;
    },
    showError(text) {
      if (!input) { withTouch = false; draw(); }
      input.value = '';
      input.classList.add('bad');
      input.setAttribute('aria-invalid', 'true');
      input.placeholder = text;
      error.textContent = text;
      button.disabled = true;
      input.focus({ preventScroll: true });
    },
    usePassword() {
      if (!withTouch) return;
      withTouch = false;
      draw();
      input.focus({ preventScroll: true });
    },
    connected: () => form.isConnected,
    remove() { if (input) input.value = ''; form.remove(); },
  };
}
