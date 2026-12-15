/* DOM of the own-key control: a key button in the ask box and a small panel to save or remove the key.
   The key lives only in the panel's own field, never in #askIn. */
import './own-key.css';

const MAX_KEY_LENGTH = 256;
const KEY_SHAPE = /^[\x21-\x7e]+$/;

const TEXTS = {
  es: {
    button: 'Tu clave de Anthropic',
    label: 'Clave de Anthropic',
    note: 'Se queda solo en este navegador.',
    save: 'Guardar',
    remove: 'Quitar',
    saved: 'Clave guardada',
    removed: 'Clave quitada',
    invalid: 'La clave no es válida',
    rejected: 'Anthropic no acepta la clave',
  },
  en: {
    button: 'Your Anthropic key',
    label: 'Anthropic key',
    note: 'It stays only in this browser.',
    save: 'Save',
    remove: 'Remove',
    saved: 'Key saved',
    removed: 'Key removed',
    invalid: 'The key is not valid',
    rejected: 'Anthropic does not accept the key',
  },
};

const KEY_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/></svg>';

export const isValidKey = key => key.length >= 1 && key.length <= MAX_KEY_LENGTH && KEY_SHAPE.test(key);

export function createOwnKeyView(root = document, { lang = 'es', hasKey = () => false, onSave = () => {}, onRemove = () => {}, onTip = () => {} } = {}) {
  const text = TEXTS[lang === 'en' ? 'en' : 'es'];
  const form = root.querySelector('#askForm');
  const box = form.parentElement;

  const button = root.createElement('button');
  button.type = 'button';
  button.className = 'ownkey-btn';
  button.title = text.button;
  button.setAttribute('aria-label', text.button);
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = KEY_ICON;
  form.insertBefore(button, form.querySelector('.go'));

  const panel = root.createElement('div');
  panel.className = 'ownkey glass';
  panel.hidden = true;
  const field = root.createElement('input');
  field.type = 'password';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.maxLength = MAX_KEY_LENGTH;
  field.setAttribute('aria-label', text.label);
  field.placeholder = text.label;
  const saveButton = root.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'btn primary';
  saveButton.textContent = text.save;
  const removeButton = root.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'btn g';
  removeButton.textContent = text.remove;
  const row = root.createElement('div');
  row.className = 'ownkey-row';
  row.append(field, saveButton, removeButton);
  const note = root.createElement('small');
  note.textContent = text.note;
  panel.append(row, note);
  box.insertBefore(panel, form);

  function refresh() {
    const active = hasKey();
    button.classList.toggle('on', active);
    removeButton.hidden = !active;
  }

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    field.value = '';
  }

  function open() {
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    refresh();
    field.focus();
  }

  function toggle() {
    if (panel.hidden) open();
    else close();
  }

  function save() {
    const key = field.value.trim();
    if (!isValidKey(key)) return onTip(text.invalid);
    onSave(key);
    close();
    refresh();
  }

  function remove() {
    onRemove();
    close();
    refresh();
  }

  button.addEventListener('click', toggle);
  saveButton.addEventListener('click', save);
  removeButton.addEventListener('click', remove);
  field.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      save();
    }
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      close();
      button.focus();
    }
  });
  refresh();

  return { button, panel, field, refresh, open, close, texts: text, keyRejectedMessage: text.rejected };
}
