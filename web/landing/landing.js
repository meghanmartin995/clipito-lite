import { STRINGS } from './strings.js';
import { startDemo } from './demo.js';
import { wakeApi } from '../src/api-wake.js';

export function langFrom(search) {
  return new URLSearchParams(search).get('lang') === 'en' ? 'en' : 'es';
}

export function applyLang(doc, lang) {
  doc.documentElement.lang = lang;
  for (const el of doc.querySelectorAll('[data-l]')) {
    const text = STRINGS[lang][el.dataset.l];
    if (text !== undefined) el.textContent = text;
  }
  const en = lang === 'en';
  for (const open of doc.querySelectorAll('a[data-open], a[data-l="open"]')) {
    open.setAttribute('href', en ? '/app/?lang=en' : '/app/');
  }
  for (const link of doc.querySelectorAll('a[data-href-en]')) {
    if (!link.dataset.hrefEs) link.dataset.hrefEs = link.getAttribute('href');
    link.setAttribute('href', en ? link.dataset.hrefEn : link.dataset.hrefEs);
  }
  for (const el of doc.querySelectorAll('[data-l-label]')) {
    const text = STRINGS[lang][el.dataset.lLabel];
    if (text !== undefined) el.setAttribute('aria-label', text);
  }
  for (const el of doc.querySelectorAll('[data-l-alt]')) {
    const text = STRINGS[lang][el.dataset.lAlt];
    if (text !== undefined) el.setAttribute('alt', text);
  }
  for (const el of doc.querySelectorAll('[data-lang]')) el.hidden = el.dataset.lang !== lang;
  const h1 = doc.querySelector(`[data-lang="${lang}"] h1`);
  if (h1) doc.title = `${h1.textContent} · Clipito Lite`;
  else {
    if (STRINGS[lang].title) doc.title = STRINGS[lang].title;
    const meta = doc.querySelector('meta[name="description"]');
    if (meta && STRINGS[lang].meta) meta.setAttribute('content', STRINGS[lang].meta);
  }
  for (const link of doc.querySelectorAll('[data-keep-lang]')) {
    const base = link.dataset.keepLang || link.getAttribute('href').split('?')[0];
    link.dataset.keepLang = base;
    link.setAttribute('href', en ? `${base}?lang=en` : base);
  }
  const sw = doc.querySelector('[data-lang-switch]');
  if (sw) {
    const path = doc.location?.pathname || '/';
    sw.setAttribute('href', en ? path : `${path}?lang=en`);
    sw.textContent = en ? 'Español' : 'English';
  }
}

/* Reveal and sheets. Hidden only when the script runs, motion is allowed and IntersectionObserver exists:
   `.rv` blocks fade up when seen, and each sheet (`.leaf`) slides up out of the folder the first time it is seen. */
export function startMotion(doc, win) {
  if (!win.IntersectionObserver || !win.matchMedia) return false;
  if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  doc.documentElement.classList.add('js');

  const reveal = new win.IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      reveal.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
  for (const el of doc.querySelectorAll('.rv')) reveal.observe(el);

  const rise = new win.IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      rise.unobserve(entry.target);
    }
  }, { threshold: 0.06 });
  for (const sheet of doc.querySelectorAll('.leaf')) rise.observe(sheet);
  return true;
}

/* The folder: the index tab of the sheet in the middle of the screen comes to the front. */
export function startFolder(doc, win) {
  const tabs = new Map();
  for (const tab of doc.querySelectorAll('.itab[data-sheet]')) tabs.set(tab.dataset.sheet, tab);
  if (!tabs.size) return false;
  let current = null;
  const front = (id) => {
    if (!id || id === current || !tabs.has(id)) return;
    current = id;
    for (const [key, tab] of tabs) {
      tab.classList.toggle('on', key === id);
      if (key === id) tab.setAttribute('aria-current', 'true');
      else tab.removeAttribute('aria-current');
    }
  };
  front('overview');
  if (!win.IntersectionObserver) return true;
  const watch = new win.IntersectionObserver((entries) => {
    for (const entry of entries) if (entry.isIntersecting) front(entry.target.id);
  }, { rootMargin: '-45% 0px -50% 0px' });
  for (const id of tabs.keys()) {
    const sheet = doc.getElementById(id);
    if (sheet) watch.observe(sheet);
  }
  return true;
}

/* Questions open and close with a height transition; with reduced motion the browser toggles them at once. */
export function startFaq(doc, win) {
  const reduced = !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const items = [...doc.querySelectorAll('.faq details')];
  if (reduced) return items.length;
  for (const item of items) {
    const summary = item.querySelector('summary');
    const answer = item.querySelector('.ans');
    if (!summary || !answer || !answer.animate) continue;
    summary.addEventListener('click', (e) => {
      e.preventDefault();
      if (item.dataset.busy) return;
      item.dataset.busy = '1';
      const done = () => { delete item.dataset.busy; };
      if (item.open) {
        const an = answer.animate([{ height: `${answer.offsetHeight}px`, opacity: 1 }, { height: '0px', opacity: 0 }], { duration: 360, easing: 'cubic-bezier(.65,0,.35,1)' });
        an.onfinish = () => { item.open = false; done(); };
      } else {
        item.open = true;
        const an = answer.animate([{ height: '0px', opacity: 0 }, { height: `${answer.offsetHeight}px`, opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' });
        an.onfinish = done;
      }
    });
  }
  return items.length;
}

/* Fill in: hovering the picture empties each field and types the detail back, one character at a time. */
export function startFill(doc, win) {
  const tile = doc.querySelector('.pic-fill')?.closest('.tile');
  if (!tile) return false;
  if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
  const boxes = [...tile.querySelectorAll('.pp-box')].map((box) => ({ node: box.firstChild, value: box.firstChild.textContent }));
  let busy = false;
  const wait = (ms) => new Promise((r) => win.setTimeout(r, ms));
  tile.addEventListener('mouseenter', async () => {
    if (busy) return;
    busy = true;
    for (const { node, value } of boxes) {
      while (node.textContent.length) { node.textContent = node.textContent.slice(0, -1); await wait(30); }
      for (const ch of value) { node.textContent += ch; await wait(70); }
    }
    busy = false;
  });
  return true;
}

/* The pictures are drawn at 360 x 225 and scaled to their tile with --k. */
export function startFit(doc, win) {
  const minis = [...doc.querySelectorAll('.mini')];
  const fit = (mini) => mini.style.setProperty('--k', String((mini.clientWidth || 360) / 360));
  for (const mini of minis) fit(mini);
  if (win.ResizeObserver) {
    const watch = new win.ResizeObserver((entries) => entries.forEach((entry) => fit(entry.target)));
    for (const mini of minis) watch.observe(mini);
  }
  return minis.length;
}

/* Clips you can move. Pick one up and it lifts, swinging under the pointer. Over a picture or a section, a thin line
   marks the edge where it will go; let go and it snaps on with a small knock. Anywhere else it glides home.
   A click makes it shake. Never on the demo. */
const CLIP = { w: 15, h: 46, hit: 8 };
const HOSTS = ['.tile .mini', '.plan', 'section.leaf'];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const at = (cx, cy, rot, k = 1) => `translate(${cx - CLIP.w / 2 - CLIP.hit}px, ${cy - CLIP.h / 2 - CLIP.hit}px) rotate(${rot}deg) scale(${k})`;

export function startClips(doc, win) {
  const clips = [...doc.querySelectorAll('svg.clip')];
  try {
    const reduced = () => !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const angleOf = (el) => {
      const m = win.getComputedStyle(el).transform;
      if (!m || m === 'none') return 0;
      const [p, q] = m.slice(7, -1).split(',').map(Number);
      return Math.round((Math.atan2(q, p) * 180) / Math.PI);
    };
    const hostAt = (x, y) => {
      const stack = doc.elementsFromPoint ? doc.elementsFromPoint(x, y) : [];
      if (stack.some((el) => el.closest?.('#demo'))) return null;
      for (const el of stack) for (const sel of HOSTS) { const h = el.closest?.(sel); if (h) return h; }
      return null;
    };
    /* Where a clip goes on a thing: the edge nearest the pointer, a third of the clip over the edge. */
    const spot = (host, x, y, jitter) => {
      const r = host.getBoundingClientRect();
      const o = CLIP.h * 0.14;
      const m = 16;
      const d = { top: y - r.top, bottom: r.bottom - y, left: x - r.left, right: r.right - x };
      const side = Object.keys(d).reduce((p, q) => (d[q] < d[p] ? q : p));
      const along = (lo, hi, v) => clamp(v, lo + m, hi - m);
      if (side === 'top') return { cx: along(r.left, r.right, x), cy: r.top + o, rot: jitter, side };
      if (side === 'bottom') return { cx: along(r.left, r.right, x), cy: r.bottom - o, rot: 180 + jitter, side };
      if (side === 'left') return { cx: r.left + o, cy: along(r.top, r.bottom, y), rot: -90 + jitter, side };
      return { cx: r.right - o, cy: along(r.top, r.bottom, y), rot: 90 + jitter, side };
    };
    const animate = (el, frames, options) => (el.animate ? el.animate(frames, { ...options, duration: reduced() ? 1 : options.duration }) : null);
    const wiggle = (c, r) => animate(c, [{ transform: `rotate(${r}deg)` }, { transform: `rotate(${r - 14}deg) translateY(-4px) scale(1.06)` }, { transform: `rotate(${r + 9}deg)` }, { transform: `rotate(${r - 4}deg)` }, { transform: `rotate(${r}deg)` }], { duration: 620, easing: 'ease-out' });

    for (const c of clips) {
      c.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const r0 = c.getBoundingClientRect();
        const k0 = r0.height / (CLIP.h + CLIP.hit * 2) || 1;
        const home = { parent: c.parentNode, next: c.nextSibling, style: c.getAttribute('style') || '', cls: c.getAttribute('class') };
        const rot0 = angleOf(c);
        let x = e.clientX;
        let y = e.clientY;
        let lifted = false;
        let raf = 0;
        let target = null;
        let snap = null;
        const sx = x;
        const sy = y;
        const jitter = Math.round(Math.random() * 12 - 6);
        let px = r0.left + r0.width / 2;
        let py = r0.top + r0.height / 2;
        let ang = rot0;
        let k = k0;
        let va = 0;
        const setTarget = (host) => {
          if (host === target) return;
          if (target) target.classList.remove('clip-target');
          if (host) host.classList.add('clip-target');
          target = host;
        };
        const frame = () => {
          const calm = reduced();
          const vx = x - px;
          if (calm) { px = x; py = y; ang = rot0; k = k0; } else {
            px += (x - px) * 0.28;
            py += (y - py) * 0.28;
            /* A gentle swing against the motion, settling on a soft spring. */
            va += (clamp(-vx * 0.9, -16, 16) - ang) * 0.06;
            va *= 0.82;
            ang += va;
            k += (1.06 - k) * 0.18;
          }
          c.style.transform = at(px, py, ang, k);
          setTarget(hostAt(x, y));
          snap = target ? spot(target, x, y, jitter) : null;
          raf = win.requestAnimationFrame(frame);
        };
        const lift = () => {
          lifted = true;
          doc.body.appendChild(c);
          c.setAttribute('class', 'clip flying');
          c.style.cssText = `position:fixed;left:0;top:0;width:${CLIP.w}px;height:${CLIP.h}px;z-index:200;transition:none;transform:${at(px, py, ang, k)}`;
          doc.documentElement.classList.add('clip-dragging');
          raf = win.requestAnimationFrame(frame);
        };
        const move = (ev) => {
          x = ev.clientX;
          y = ev.clientY;
          if (!lifted && Math.hypot(x - sx, y - sy) > 4) lift();
        };
        const glide = (cx, cy, rot, kk, ms, easing, done) => {
          const an = animate(c, [{ transform: c.style.transform }, { transform: at(cx, cy, rot, kk) }], { duration: ms, easing, fill: 'forwards' });
          if (!an) { done(); return; }
          an.onfinish = () => { done(); an.cancel(); };
        };
        const up = (ev) => {
          win.removeEventListener('pointermove', move);
          win.removeEventListener('pointerup', up);
          win.removeEventListener('pointercancel', up);
          win.cancelAnimationFrame(raf);
          doc.documentElement.classList.remove('clip-dragging');
          const cancelled = ev && ev.type === 'pointercancel';
          const host = cancelled ? null : target;
          const place = cancelled ? null : snap;
          setTarget(null);
          if (!lifted) { if (!cancelled && !reduced()) wiggle(c, rot0); return; }
          if (host && place) {
            const hr = host.getBoundingClientRect();
            glide(place.cx, place.cy, place.rot, 1, 240, 'cubic-bezier(.3,1.4,.5,1)', () => {
              host.appendChild(c);
              c.setAttribute('class', 'clip');
              c.style.cssText = `left:${place.cx - hr.left - CLIP.w / 2 - CLIP.hit}px;top:${place.cy - hr.top - CLIP.h / 2 - CLIP.hit}px;width:${CLIP.w}px;height:${CLIP.h}px;transform:rotate(${place.rot}deg)`;
              if (reduced()) return;
              /* The snap: the clip squashes onto the edge and the paper takes the knock. */
              animate(c, [{ transform: `rotate(${place.rot}deg) scale(1.12, 0.86)` }, { transform: `rotate(${place.rot}deg) scale(0.96, 1.05)` }, { transform: `rotate(${place.rot}deg)` }], { duration: 300, easing: 'ease-out' });
              const push = { top: [0, 3], bottom: [0, -3], left: [3, 0], right: [-3, 0] }[place.side];
              animate(host, [{ transform: 'none' }, { transform: `translate(${push[0]}px, ${push[1]}px) rotate(${push[0] ? 0 : (Math.random() < 0.5 ? -0.3 : 0.3)}deg)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.3,1.6,.5,1)' });
            });
          } else {
            const ghost = c.cloneNode(true);
            ghost.setAttribute('class', home.cls);
            ghost.setAttribute('style', home.style);
            ghost.style.visibility = 'hidden';
            home.parent.insertBefore(ghost, home.next);
            const hb = ghost.getBoundingClientRect();
            const hrot = angleOf(ghost);
            ghost.remove();
            glide(hb.left + hb.width / 2, hb.top + hb.height / 2, hrot, hb.height / (CLIP.h + CLIP.hit * 2) || 1, 460, 'cubic-bezier(.2,.8,.2,1)', () => {
              home.parent.insertBefore(c, home.next);
              c.setAttribute('class', home.cls);
              c.setAttribute('style', home.style);
            });
          }
        };
        win.addEventListener('pointermove', move);
        win.addEventListener('pointerup', up);
        win.addEventListener('pointercancel', up);
      });
    }
  } catch (e) {
    console.warn('clips', e);
  }
  return clips.length;
}

/* Wakes the free API in the background (GET /healthz, once per page), so it is awake by the time the app needs it.
   Resolves true when it answered; never throws, also without fetch. */
export function startWake(doc, win) {
  return wakeApi({ baseUrl: import.meta.env.VITE_API_URL || 'http://localhost:8000', fetch: win?.fetch?.bind(win) });
}

/* Each start checks its own elements and, if it fails, warns and leaves the rest of the page working. */
function boot(doc, win) {
  const run = (name, start) => {
    try { start(doc, win); } catch (e) { console.warn(name, e); }
  };
  run('lang', (d) => applyLang(d, langFrom(win.location.search)));
  run('motion', startMotion);
  run('folder', startFolder);
  run('faq', startFaq);
  run('fit', startFit);
  run('demo', startDemo);
  run('fill', startFill);
  run('clips', startClips);
  run('wake', startWake);
}

if (typeof document !== 'undefined') boot(document, window);
