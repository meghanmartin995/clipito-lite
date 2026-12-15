/* Subtle motion: a light over the first page, data one after another, the signature drawn, a glow on what changed.
   Every function is synchronous, returns nothing, takes an element or a list, and does nothing with reduced motion. */
const REDUCE = '(prefers-reduced-motion: reduce)';
const EASE = 'cubic-bezier(.16,1,.3,1)';
const SWEEP_MS = 800;
const SWEEP_BACKUP_MS = 900;
const FILL_STEP_MS = 80;
const FILL_BACKUP_MS = 600;
const GLOW_BACKUP_MS = 700;
const SIGN_MS = 400;

/* true when the person asked for less motion; asked again in every call, false without matchMedia */
export function prefersReducedMotion(win = globalThis) {
  return win.matchMedia?.(REDUCE)?.matches === true;
}

/* the behavior of scrollIntoView and scrollTo: instant with reduced motion, smooth otherwise */
export const scrollBehavior = (win = globalThis) => (prefersReducedMotion(win) ? 'auto' : 'smooth');

/* the elements of an Element, a NodeList or an array that are still in the document */
const alive = target => {
  if (!target) return [];
  const list = target.nodeType === 1 ? [target] : Array.from(target);
  return list.filter(el => el?.nodeType === 1 && el.isConnected);
};

/* one running cleanup per element and kind, so a repeated call restarts instead of piling up */
const running = new WeakMap();

function begin(el, kind, backupMs, end) {
  const kinds = running.get(el) ?? {};
  running.set(el, kinds);
  kinds[kind]?.();
  const stop = () => {
    clearTimeout(timer);
    el.removeEventListener('animationend', onEnd);
    el.removeEventListener('animationcancel', onEnd);
    delete kinds[kind];
    end();
  };
  const onEnd = event => { if (event.target === el) stop(); };
  const timer = setTimeout(stop, backupMs);
  el.addEventListener('animationend', onEnd);
  el.addEventListener('animationcancel', onEnd);
  kinds[kind] = stop;
}

/* removes the class, forces a reflow and puts it back, so the animation starts again */
function restart(el, className) {
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
}

/* A soft light crosses the page once, from top to bottom. */
export function sweepPage(sheet) {
  if (prefersReducedMotion()) return;
  for (const page of alive(sheet)) {
    page.querySelector(':scope > .mo-sweep')?.remove();
    const layer = page.ownerDocument.createElement('div');
    layer.className = 'mo-sweep';
    layer.setAttribute('aria-hidden', 'true');
    page.appendChild(layer);
    const stop = () => layer.remove();
    const done = event => { if (event.target === layer) stop(); };
    layer.addEventListener('animationend', done);
    layer.addEventListener('animationcancel', done);
    setTimeout(stop, SWEEP_BACKUP_MS);
  }
}

/* Each element appears in its place with a short glow, one step after the previous one. */
export function fillIn(elements, { step = FILL_STEP_MS } = {}) {
  if (prefersReducedMotion()) return;
  alive(elements).forEach((el, n) => {
    el.style.animationDelay = `${n * step}ms`;
    begin(el, 'fill', n * step + FILL_BACKUP_MS, () => {
      el.classList.remove('mo-fill');
      el.style.animationDelay = '';
    });
    restart(el, 'mo-fill');
  });
}

/* The signature is revealed from left to right. */
export function drawSignature(el) {
  if (prefersReducedMotion()) return;
  for (const target of alive(el)) {
    if (!target.animate) continue;
    const easing = target.ownerDocument.defaultView?.getComputedStyle?.(target.ownerDocument.documentElement).getPropertyValue('--ease-out').trim() || EASE;
    const inline = target.style.animation;
    target.style.animation = 'none';
    target.animate(
      [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% 0 -20% 0)' }],
      { duration: SIGN_MS, easing },
    );
    /* an inline animation comes back; the stylesheet one stays off so it does not play a second time */
    if (inline) setTimeout(() => { target.style.animation = inline; }, SIGN_MS);
  }
}

/* A brief accent glow on what the action changed. */
export function glow(elements) {
  if (prefersReducedMotion()) return;
  for (const el of alive(elements)) {
    begin(el, 'glow', GLOW_BACKUP_MS, () => el.classList.remove('mo-glow'));
    restart(el, 'mo-glow');
  }
}

/* Element.animate for the animations that were already in the page; nothing when it is missing or motion is reduced. */
export function animate(el, keyframes, options) {
  if (prefersReducedMotion()) return;
  el?.animate?.(keyframes, options);
}
