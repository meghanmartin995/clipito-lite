/* A grabber at the top of the chat panel: drag it up for a taller thread, down for a shorter one (down to the field alone).
   Double-click puts the default back. The height is kept for the session. */
const KEY = 'clipito-thread-h';
export function setupThreadResize(root = document) {
  const box = root.querySelector('.ask');
  const thread = root.querySelector('.ask .askthread');
  if (!box || !thread) return;
  const grip = root.createElement('div');
  grip.className = 'askgrip';
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-label', 'Cambiar el alto del chat');
  grip.title = 'Arrastra para cambiar el alto';
  box.prepend(grip);
  const apply = h => {
    if (h == null) { thread.style.removeProperty('max-height'); thread.style.removeProperty('height'); return; }
    const max = Math.max(0, innerHeight - 52 - 16 - 120); // under the top bar, with the field below
    const v = Math.min(Math.max(0, h), max);
    thread.style.maxHeight = thread.style.height = `${v}px`;
    thread.style.paddingBottom = v < 8 ? '0' : '';
  };
  try { const saved = sessionStorage.getItem(KEY); if (saved) apply(Number(saved)); } catch {}
  grip.addEventListener('pointerdown', e => {
    e.preventDefault();
    const startY = e.clientY, startH = thread.getBoundingClientRect().height;
    grip.setPointerCapture?.(e.pointerId);
    const move = ev => apply(startH + (startY - ev.clientY));
    const up = () => {
      grip.removeEventListener('pointermove', move);
      try { sessionStorage.setItem(KEY, String(thread.getBoundingClientRect().height)); } catch {}
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up, { once: true });
    grip.addEventListener('pointercancel', up, { once: true });
  });
  // the pages know how tall the panel is (--ask-h): they leave that room at their end and scroll what they show above it
  if (typeof ResizeObserver === 'function') {
    const panel = box.querySelector('.askpanel') ?? box;
    new ResizeObserver(() => { root.documentElement.style.setProperty('--ask-h', `${Math.round(panel.getBoundingClientRect().height)}px`); }).observe(panel);
  }
  grip.addEventListener('dblclick', () => { apply(null); try { sessionStorage.removeItem(KEY); } catch {} });
}
