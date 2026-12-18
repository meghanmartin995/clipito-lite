/* The model chip of the ask box: «Haiku ▾» opens a two-option menu, each with one muted line. */
import './model.css';

const TEXTS = {
  es: { label: 'Modelo', sonnet: 'Más lista', haiku: 'Más rápida y barata' },
  en: { label: 'Model', sonnet: 'Smarter', haiku: 'Faster and cheaper' },
};
const NAMES = { sonnet: 'Sonnet', haiku: 'Haiku' };
const CHEVRON = '<svg width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4l3 3 3-3"/></svg>';

export function createModelView(root = document, { lang = 'es', current = () => 'haiku', onChoose = () => {} } = {}) {
  const text = TEXTS[lang === 'en' ? 'en' : 'es'];
  const form = root.querySelector('#askForm');

  const chip = root.createElement('button');
  chip.type = 'button';
  chip.className = 'model-chip';
  chip.setAttribute('aria-haspopup', 'menu');
  chip.setAttribute('aria-expanded', 'false');
  const name = root.createElement('span');
  chip.append(name);
  chip.insertAdjacentHTML('beforeend', CHEVRON);
  form.insertBefore(chip, form.querySelector('.ownkey-btn') ?? form.querySelector('.go'));

  const menu = root.createElement('div');
  menu.className = 'model-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', text.label);
  menu.hidden = true;
  const items = Object.keys(NAMES).map(model => {
    const item = root.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    item.dataset.model = model;
    const title = root.createElement('b');
    title.textContent = NAMES[model];
    const note = root.createElement('small');
    note.textContent = text[model];
    item.append(title, note);
    item.addEventListener('click', () => {
      onChoose(model);
      close();
      refresh();
      chip.focus();
    });
    menu.append(item);
    return item;
  });
  // the own API key lives in this menu, last, after a hairline; it opens the same window as the old key button (now hidden)
  const keyItem = root.createElement('button');
  keyItem.type = 'button';
  keyItem.setAttribute('role', 'menuitem');
  keyItem.className = 'model-key';
  keyItem.innerHTML = lang === 'en' ? '<b>Your API key</b><small>Optional</small>' : '<b>Tu clave de API</b><small>Opcional</small>';
  keyItem.addEventListener('click', () => { close(); form.querySelector('.ownkey-btn')?.click(); });
  menu.append(keyItem);
  form.parentElement.insertBefore(menu, form);

  function refresh() {
    const model = current();
    name.textContent = NAMES[model] ?? NAMES.haiku;
    chip.title = `${text.label}: ${name.textContent}`;
    chip.setAttribute('aria-label', chip.title);
    for (const item of items) item.setAttribute('aria-checked', String(item.dataset.model === model));
  }

  function close() {
    menu.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
  }

  // the menu opens right above the chip, its right edge on the chip's (the panel around it changes with the chat, so it is measured each time)
  function place() {
    const win = root.defaultView;
    const at = chip.getBoundingClientRect?.();
    if (!win || !at || !at.width) return;
    Object.assign(menu.style, { position: 'fixed', zIndex: '60', right: `${Math.max(8, win.innerWidth - at.right)}px`, bottom: `${win.innerHeight - at.top + 6}px`, left: 'auto', top: 'auto' });
    // an ancestor with a filter or transform makes «fixed» relative to it: what is left over is measured and taken away
    const got = menu.getBoundingClientRect();
    const dx = got.right - at.right, dy = got.bottom - (at.top - 6);
    if (Math.abs(dx) > 1) menu.style.right = `${parseFloat(menu.style.right) + dx}px`;
    if (Math.abs(dy) > 1) menu.style.bottom = `${parseFloat(menu.style.bottom) + dy}px`;
  }
  function open() {
    refresh();
    menu.hidden = false;
    place();
    chip.setAttribute('aria-expanded', 'true');
    (items.find(item => item.getAttribute('aria-checked') === 'true') ?? items[0]).focus();
  }

  chip.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('keydown', event => {
    const at = items.indexOf(root.activeElement);
    if (event.key === 'Escape') {
      close();
      chip.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  });
  root.addEventListener('pointerdown', event => {
    if (!menu.hidden && !menu.contains(event.target) && !chip.contains(event.target)) close();
  });
  refresh();

  return { chip, menu, refresh, open, close };
}
