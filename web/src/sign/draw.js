/* Drawing a mark on a page with the pointer (mouse, finger or pencil): the pen's line or a box dragged over the page, shown live
   while it is drawn, as in Clipito for Mac. Presentation (DOM). The marks themselves are in marks.js. */
import { boxFromDrag, inkFromPoints } from './marks.js';

const SVGNS = 'http://www.w3.org/2000/svg';

/* e: the pointerdown on the page; content: the page's .content; kind: ink, hl, white or redact; toPct(clientX, clientY): [x, y] in % of the page.
   Resolves with the new element ({ t, x, y, w, h, pts? }), or null when the press was a click (the tool ends then) or was cancelled. */
export function drawMark(e, { content, kind, toPct }) {
  const ratio = (content.offsetHeight || 1) / (content.offsetWidth || 1);
  const at = ev => { const [x, y] = toPct(ev.clientX, ev.clientY); return { x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) }; };
  const start = at(e);
  const points = [start];
  let end = start;
  const live = kind === 'ink' ? document.createElementNS(SVGNS, 'svg') : document.createElement('div');
  live.setAttribute('class', `marklive mark-${kind}`);
  live.setAttribute('aria-hidden', 'true');
  let path = null;
  if (kind === 'ink') {
    live.setAttribute('viewBox', '0 0 100 100');
    live.setAttribute('preserveAspectRatio', 'none');
    path = document.createElementNS(SVGNS, 'path');
    live.appendChild(path);
  }
  content.appendChild(live);
  const draw = () => {
    if (path) { path.setAttribute('d', points.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(2)} ${q.y.toFixed(2)}`).join('')); return; }
    const b = boxFromDrag(start, end, kind, ratio);
    live.hidden = !b;
    if (b) Object.assign(live.style, { left: `${b.x - b.w / 2}%`, top: `${b.y - b.h / 2}%`, width: `${b.w}%`, height: `${b.h}%` });
  };
  draw();
  try { e.target.releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
  return new Promise(resolve => {
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      ev.preventDefault();
      // a pencil gives several points per frame: each one, so fast strokes stay smooth
      const all = ev.getCoalescedEvents?.();
      for (const q of all?.length ? all : [ev]) {
        const p = at(q);
        const last = points.at(-1);
        if (Math.hypot(p.x - last.x, (p.y - last.y) * ratio) < 0.15) continue;
        points.push(p);
      }
      end = at(ev);
      draw();
    };
    const finish = ok => ev => {
      if (ev.pointerId !== e.pointerId) return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', cancel);
      live.remove();
      if (!ok) return resolve(null);
      end = at(ev);
      resolve(kind === 'ink' ? inkFromPoints(points, ratio) : boxFromDrag(start, end, kind, ratio));
    };
    const up = finish(true);
    const cancel = finish(false);
    addEventListener('pointermove', move, { passive: false });
    addEventListener('pointerup', up);
    addEventListener('pointercancel', cancel);
  });
}
