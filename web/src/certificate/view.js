/* The certificate panel: file (choose, drop, Cambiar), where to find it, password and the error line. Presentation: no rules, no storage.
   index.js gives it what is saved and reads back what was typed. */
import { exportSteps, isCertificateName } from './service.js';
import { PICK, PICK_HINT, STORED, WILL_STORE, CHANGE, WHERE, ON_MAC, ON_WINDOWS, PASSWORD, NEED_P12, SIGN } from './strings.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LOCK = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="10" width="16" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';

/* The steps of both systems, the person's own first. */
const stepsHtml = platform => [platform, platform === 'windows' ? 'mac' : 'windows'].map(p =>
  `<b>${p === 'mac' ? ON_MAC : ON_WINDOWS}</b><ol style="margin:4px 0 8px 18px;padding:0">${exportSteps(p).map(t => `<li>${esc(t)}</li>`).join('')}</ol>`).join('');

/* root: where the panel is drawn. platform: 'mac' or 'windows'. onReady(ready): true when there is a file and a password.
   Returns { show({ stored, file }), current(), showError(text, detail), clearError(), clearPassword() }. */
export function createPanelView(root, { platform, onReady }) {
  let stored = null; // { fileName, holder } of the saved certificate, or null
  let file = null; // a File chosen or dropped
  let useStored = false;
  let password;

  const draw = () => {
    useStored = Boolean(stored) && !file;
    root.innerHTML = (useStored
      ? `<div class="filebox has">${LOCK}<span><b>${esc(stored.holder || stored.fileName)}</b><br><small>${STORED}</small></span><button type="button" class="linkbtn certchg" style="margin-left:auto">${CHANGE}</button></div>`
      : `<label class="filebox${file ? ' has' : ''}" for="p12">${LOCK}<span id="p12name">${file ? `<b>${esc(file.name)}</b><br><small>${WILL_STORE}</small>` : `<b>${PICK}</b><br><small>${PICK_HINT}</small>`}</span><input id="p12" type="file" accept=".p12,.pfx" hidden></label>
        <button type="button" class="linkbtn certhelp">${WHERE}</button><div class="muted certsteps" hidden style="font-size:12px">${stepsHtml(platform)}</div>`)
      + `<div class="field"><label for="p12pw">${PASSWORD}</label><input id="p12pw" type="password" autocomplete="off"></div><p class="certerr" role="alert" hidden style="margin:0;color:#ff8a8a;font-size:13px"></p>`;
    password = root.querySelector('#p12pw');
    password.oninput = ready;
    root.querySelector('.certchg')?.addEventListener('click', () => { stored = null; file = null; draw(); });
    root.querySelector('.certhelp')?.addEventListener('click', () => { const p = root.querySelector('.certsteps'); p.hidden = !p.hidden; });
    const box = root.querySelector('label.filebox');
    if (box) {
      root.querySelector('#p12').onchange = e => choose(e.target.files[0]);
      ['dragenter', 'dragover'].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.add('over'); }));
      ['dragleave', 'drop'].forEach(ev => box.addEventListener(ev, e => { e.preventDefault(); box.classList.remove('over'); if (ev === 'drop') choose(e.dataTransfer.files[0]); }));
    }
    ready();
    if (file || useStored) password.focus();
  };

  const choose = f => {
    if (!f) return;
    if (!isCertificateName(f.name)) { root.querySelector('#p12name b').textContent = NEED_P12; return; }
    file = f;
    draw();
  };

  const ready = () => onReady(Boolean((file || useStored) && password?.value));

  return {
    show({ stored: saved = null, file: chosen = null } = {}) { stored = saved; file = chosen; draw(); },
    current: () => ({ file: useStored ? null : file, password: password?.value ?? '' }),
    showError(text, detail) {
      const p = root.querySelector('.certerr');
      if (!p) return;
      p.textContent = text;
      if (detail) { const small = document.createElement('small'); small.style.display = 'block'; small.textContent = detail; p.appendChild(small); }
      p.hidden = false;
    },
    clearError() { const p = root.querySelector('.certerr'); if (p) p.hidden = true; },
    clearPassword() { if (password) password.value = ''; },
  };
}

/* The compact password field of the ask box: one field and Firmar at the signature site of the page. Presentation only.
   root: the element of the page (x and y in % of it). holder names the saved certificate for screen readers.
   onSubmit(password) on Enter or Firmar; onCancel() on Escape. The password stays in the field until it is removed.
   Returns { focus(), setBusy(busy), showError(text), connected(), remove() }. */
export function createQuickView(root, { x, y, holder, onSubmit, onCancel }) {
  const form = document.createElement('form');
  form.className = 'certquick';
  form.style.setProperty('--x', `${x}%`);
  form.style.setProperty('--y', `${y}%`);
  form.setAttribute('aria-label', holder ? `${PASSWORD}: ${holder}` : PASSWORD);
  form.innerHTML = `<input type="password" autocomplete="off" aria-label="${esc(PASSWORD)}" placeholder="${esc(PASSWORD)}"><button class="btn primary" type="submit" disabled>${esc(SIGN)}</button><span class="certquick-error" role="alert"></span>`;
  const input = form.querySelector('input');
  const button = form.querySelector('button');
  const error = form.querySelector('.certquick-error');
  let busy = false;
  const clearError = () => { input.classList.remove('bad'); input.removeAttribute('aria-invalid'); input.placeholder = PASSWORD; error.textContent = ''; };
  input.addEventListener('input', () => { if (input.value) clearError(); button.disabled = busy || !input.value; });
  input.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } });
  form.addEventListener('submit', e => { e.preventDefault(); onSubmit(input.value); });
  ['pointerdown', 'click', 'dblclick'].forEach(ev => form.addEventListener(ev, e => e.stopPropagation()));
  root.appendChild(form);
  return {
    focus() {
      input.focus({ preventScroll: true });
      const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      form.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    },
    setBusy(on) { busy = on; button.disabled = on || !input.value; input.readOnly = on; },
    showError(text) {
      input.value = '';
      input.classList.add('bad');
      input.setAttribute('aria-invalid', 'true');
      input.placeholder = text;
      error.textContent = text;
      button.disabled = true;
      input.focus({ preventScroll: true });
    },
    connected: () => form.isConnected,
    remove() { input.value = ''; form.remove(); },
  };
}
