/* DOM of attaching a screenshot, photo or file in the fill chat: the paperclip left of the field, ⌘V of an image in the field,
   a file dropped on the chat panel, the chip above the field with its ×, and the line that says why a file cannot go.
   Only while the chat asks for details (canAttach): otherwise the paperclip is hidden and a drop keeps its meaning (open a document).
   Nothing of the file is kept: the preview lives in this page only. */
import './attach.css';
import { showStatus, READING_DETAILS, PHOTO_HINT } from '../status/index.js';
import { ATTACH, ATTACH_ACCEPT, PDF_PAGES, checkAttachment } from './attach.js';

const CLIP = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/></svg>';
const FILE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>';
const CROSS = '<svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
const ERROR_MS = 6000;

/* host: { canAttach(), thumb(file) → data URL, preread(file) → { pageCount } (a PDF, read once when attached), read(file, pre),
   take(read, typed) → '' or the line that says why not, sent({ file: { name, thumb }, typed }), failed(line), lang }.
   Returns { attach(files), sync(), pending() }. */
export function setupAttach(root = document, host) {
  const t = text => (host.lang === 'en' ? host.en?.[text] ?? text : text);
  const panel = root.querySelector('.askpanel');
  const form = root.querySelector('#askForm');
  const input = root.querySelector('#askIn');
  const out = root.querySelector('#askOut');
  const go = form?.querySelector('.go');
  if (!panel || !form || !input) return { attach: () => {}, sync: () => {}, pending: () => null };

  const clip = root.createElement('button');
  clip.type = 'button';
  clip.className = 'attach-clip';
  clip.setAttribute('aria-label', t(ATTACH.label));
  clip.title = t(ATTACH.label);
  clip.innerHTML = CLIP;
  clip.hidden = true;
  const picker = root.createElement('input');
  picker.type = 'file';
  picker.accept = ATTACH_ACCEPT;
  picker.hidden = true;
  picker.tabIndex = -1;
  form.insertBefore(clip, input);
  form.append(picker);
  const tray = root.createElement('div');
  tray.className = 'attach-tray';
  tray.hidden = true;
  panel.insertBefore(tray, form);

  let pending = null; // { file, kind, thumb, pre, note, ready }
  let busy = false;
  let errorTimer = null;

  const allowed = () => Boolean(host.canAttach?.()) && !busy;

  function syncGo() {
    if (go && pending) go.disabled = false;
  }

  function sync() {
    const can = Boolean(host.canAttach?.());
    clip.hidden = !can;
    panel.classList.toggle('canattach', can);
    if (!can && pending && !busy) clear();
  }

  function showError(line) {
    clearTimeout(errorTimer);
    const p = root.createElement('p');
    p.className = 'attach-error';
    p.setAttribute('role', 'alert');
    p.textContent = t(line);
    tray.replaceChildren(...(pending ? [chip(pending)] : []), p);
    tray.hidden = false;
    errorTimer = setTimeout(() => { p.remove(); tray.hidden = !pending; }, ERROR_MS);
  }

  function chip(item) {
    const box = root.createElement('div');
    box.className = `attach-chip ${item.kind === 'image' ? 'pic' : 'doc'}`;
    if (item.kind === 'image') {
      const img = root.createElement('img');
      img.alt = item.file.name || '';
      if (item.thumb) img.src = item.thumb;
      box.append(img);
    } else {
      const icon = root.createElement('span');
      icon.className = 'attach-icon';
      icon.innerHTML = FILE;
      const words = root.createElement('span');
      words.className = 'attach-words';
      const name = root.createElement('span');
      name.className = 'attach-name a-noi18n';
      name.textContent = item.file.name || '';
      words.append(name);
      if (item.note) {
        const note = root.createElement('small');
        note.textContent = t(item.note);
        words.append(note);
      }
      box.append(icon, words);
    }
    const remove = root.createElement('button');
    remove.type = 'button';
    remove.className = 'attach-x';
    remove.setAttribute('aria-label', t(ATTACH.remove));
    remove.title = t(ATTACH.remove);
    remove.innerHTML = CROSS;
    remove.addEventListener('click', () => { clear(); input.focus({ preventScroll: true }); });
    box.append(remove);
    return box;
  }

  function render() {
    clearTimeout(errorTimer);
    tray.replaceChildren(...(pending ? [chip(pending)] : []));
    tray.hidden = !pending;
    syncGo();
  }

  function clear() {
    pending = null;
    render();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /* One file from the picker, a paste or a drop: its chip, or the line that says why not. */
  function attach(files) {
    if (!allowed()) return false;
    const check = checkAttachment(files);
    if (!check.ok) { showError(check.error); return true; }
    const file = files[0];
    const item = { file, kind: check.kind, thumb: '', pre: null, note: '', error: '' };
    item.ready = (async () => {
      try {
        if (item.kind === 'image') item.thumb = await host.thumb(file);
        if (item.kind === 'pdf') {
          item.pre = await host.preread(file);
          if (item.pre?.pageCount > PDF_PAGES) item.note = ATTACH.pdfPages;
        }
      } catch {
        item.error = ATTACH.unreadable;
      }
      if (pending !== item) return;
      if (item.error) { pending = null; showError(item.error); return; }
      render();
    })();
    pending = item;
    render();
    input.focus({ preventScroll: true });
    return true;
  }

  /* The working line while the file is read, in place of the question; returns what removes it. */
  function working(kind) {
    const card = out?.querySelector(':scope > .guide');
    if (card) card.hidden = true;
    const line = root.createElement('div');
    line.className = 'answer glass waiting attach-reading';
    out?.append(line);
    const status = showStatus({ text: READING_DETAILS, hint: kind === 'text' ? '' : PHOTO_HINT, mount: line, lang: host.lang, doc: root });
    return () => {
      status.close?.();
      line.remove();
      if (card?.isConnected) card.hidden = false;
    };
  }

  async function send() {
    const item = pending;
    if (!item || busy) return;
    busy = true;
    try {
      await item.ready;
      if (pending !== item) return; // it could not be read: its line already says why
      const typed = input.value.trim();
      pending = null;
      render();
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      host.sent({ file: { name: item.file.name, thumb: item.thumb }, typed });
      let stop = working(item.kind);
      const read = await host.read(item.file, item.pre);
      let error = read.ok ? '' : read.error;
      if (read.ok) {
        stop();
        stop = () => {};
        error = await host.take(read, typed);
      }
      stop();
      if (error) host.failed(t(error));
    } finally {
      busy = false;
      sync();
    }
  }

  clip.addEventListener('click', () => { if (allowed()) picker.click(); });
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length) attach(files);
  });
  input.addEventListener('paste', event => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length || !allowed()) return;
    event.preventDefault();
    attach(files);
  });
  input.addEventListener('input', syncGo);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && pending) { event.preventDefault(); send(); }
    if (event.key === 'Backspace' && pending && !input.value && input.selectionStart === 0) clear();
  });
  // before the fill and the box take a typed answer: with a file waiting, the file goes (with what was typed)
  root.defaultView?.addEventListener('submit', event => {
    if (event.target !== form || !pending) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    send();
  }, true);
  const hasFiles = event => [...(event.dataTransfer?.items ?? [])].some(i => i.kind === 'file');
  ['dragenter', 'dragover'].forEach(name => panel.addEventListener(name, event => {
    if (!hasFiles(event) || !allowed()) return;
    event.preventDefault();
    event.stopPropagation();
    panel.classList.add('attach-over');
  }));
  panel.addEventListener('dragleave', event => { if (!panel.contains(event.relatedTarget)) panel.classList.remove('attach-over'); });
  panel.addEventListener('drop', event => {
    panel.classList.remove('attach-over');
    const files = [...(event.dataTransfer?.files ?? [])];
    if (!files.length || !allowed()) return;
    event.preventDefault();
    event.stopPropagation();
    attach(files);
  });
  if (out && root.defaultView?.MutationObserver) new root.defaultView.MutationObserver(sync).observe(out, { childList: true });
  sync();

  return { attach, sync, pending: () => pending, send };
}
