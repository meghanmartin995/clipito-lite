/* The demo in the hero: a window that recreates this app (the bar, the list of files, the paper of the document and
   the side panel) and plays four scenes with a pointer: fill in, ask, sign, send. The four tabs under it jump to a
   scene. It stops when it leaves the screen and picks up when it comes back. With reduced motion, or without
   IntersectionObserver, there is no pointer and no autoplay: each tab shows the end of its scene. */
import { STRINGS } from './strings.js';

const W = 1080;
const FIELDS = [
  ['f-name', 'Ana Pérez Gil'],
  ['f-dni', '87654321X'],
  ['f-addr', 'Calle del Olmo 14, Valladolid'],
  ['f-mail', 'ana.perez@example.com'],
];

const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const abortError = () => Object.assign(new Error('stopped'), { name: 'AbortError' });

export function startDemo(doc, win) {
  const box = doc.getElementById('demo');
  const stage = doc.getElementById('stage');
  const cur = doc.getElementById('cursor');
  if (!box || !stage || !cur) return false;
  const $ = (id) => doc.getElementById(id);
  const T = () => STRINGS[doc.documentElement.lang === 'en' ? 'en' : 'es'];
  const reduce = !win.IntersectionObserver || !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /* The stage is drawn at 1080 x 660 and scaled to the box. */
  const fit = () => stage.style.setProperty('--s', String((box.clientWidth || W) / W));
  if (win.ResizeObserver) new win.ResizeObserver(fit).observe(box);
  else win.addEventListener('resize', fit);
  fit();

  const sleep = (ms, sig) => new Promise((res, rej) => {
    if (sig.aborted) { rej(abortError()); return; }
    const stopped = () => { win.clearTimeout(t); rej(abortError()); };
    const t = win.setTimeout(() => { sig.removeEventListener('abort', stopped); res(); }, ms);
    sig.addEventListener('abort', stopped, { once: true });
  });
  /* Runs fn(progress) every frame for ms milliseconds. */
  const frames = (ms, fn, sig, ease = easeInOut) => new Promise((res, rej) => {
    const t0 = win.performance.now();
    let raf = 0;
    const stopped = () => { win.cancelAnimationFrame(raf); rej(abortError()); };
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      fn(ease(p));
      if (p < 1) raf = win.requestAnimationFrame(tick);
      else { sig.removeEventListener('abort', stopped); res(); }
    };
    raf = win.requestAnimationFrame(tick);
    sig.addEventListener('abort', stopped, { once: true });
  });

  /* Positions inside the stage, in its own pixels. */
  const scale = () => (stage.getBoundingClientRect().width / W) || 1;
  const toStage = (r, s, k) => ({ x: (r.left - s.left) / k, y: (r.top - s.top) / k, w: r.width / k, h: r.height / k });
  const rel = (el) => toStage(el.getBoundingClientRect(), stage.getBoundingClientRect(), scale());
  const rects = (el) => { const s = stage.getBoundingClientRect(); const k = scale(); return [...el.getClientRects()].map((r) => toStage(r, s, k)); };

  /* The pointer. */
  let cx = 900;
  let cy = 600;
  const place = (x, y, ms = 0) => {
    cur.style.transition = ms ? `transform ${ms}ms cubic-bezier(.45,.05,.2,1), opacity .4s ease` : 'opacity .4s ease';
    cur.style.transform = `translate(${x}px, ${y}px)`;
    cx = x;
    cy = y;
  };
  const glide = async (x, y, sig, min = 380) => {
    const ms = Math.round(Math.min(1050, min + Math.hypot(x - cx, y - cy) * 0.7));
    place(x, y, ms);
    await sleep(ms + 40, sig);
  };
  const moveTo = (el, sig, fx = 0.5, fy = 0.5) => { const r = rel(el); return glide(r.x + r.w * fx, r.y + r.h * fy, sig); };
  const tool = (name) => { cur.dataset.tool = name || ''; };
  const click = async (sig, target) => {
    cur.classList.add('down');
    if (target) target.classList.add('press');
    await sleep(130, sig);
    cur.classList.remove('down', 'click');
    if (target) target.classList.remove('press');
    void cur.offsetWidth;
    cur.classList.add('click');
    await sleep(110, sig);
  };

  /* The pieces. */
  const hl = $('hl');
  const sigPath = $('sigpath');
  const sigLine = $('sigline');
  const sigSvg = $('sigsvg');
  const lengthOf = (p) => (p.getTotalLength ? p.getTotalLength() : 300);
  const L1 = lengthOf(sigPath);
  const L2 = lengthOf(sigLine);
  sigPath.style.strokeDasharray = String(L1);
  sigLine.style.strokeDasharray = String(L2);
  const setInk = (p1, p2) => { sigPath.style.strokeDashoffset = String(L1 * (1 - p1)); sigLine.style.strokeDashoffset = String(L2 * (1 - p2)); };
  const setHl = (p) => { hl.style.backgroundSize = `${p * 100}% 100%`; };
  const setMain = (key) => {
    $('tb-main-l').textContent = T()[key];
    $('tb-down').hidden = key === 'dDownMain';
  };
  /* The Send button of the bar: Send, then Waiting for Laura, then Signed by Laura. */
  const setSend = (key) => {
    $('tb-send-l').textContent = T()[key || 'dBtnSend'];
    $('tb-send').classList.toggle('wait', !!key);
  };
  const setChip = (signed) => {
    const chip = $('st-t');
    chip.textContent = T()[signed ? 'dSignedChip' : 'dWaitChip'];
    chip.dataset.k = signed ? 'signed' : 'wait';
  };
  const setFields = (full) => { for (const [id, value] of FIELDS) $(id).textContent = full ? value : ''; };
  const lit = (id) => $(id).classList.add('lit');

  function showIns(id, now) {
    for (const v of doc.querySelectorAll('.ins-v')) {
      const on = v.id === id;
      v.classList.toggle('on', on);
      v.classList.toggle('lit', on && !!now);
      if (on) v.querySelectorAll('.ln').forEach((l, i) => l.style.setProperty('--ld', `${i * 90}ms`));
    }
  }

  function reset() {
    setFields(false);
    setMain('dFillMain');
    for (const id of ['tb-data', 'tb-down', 'tb-main']) $(id).classList.remove('on', 'press');
    showIns('ins-empty', true);
    setHl(0);
    setInk(0, 0);
    $('sigbox').classList.remove('ask');
    $('sigbadge').classList.remove('show');
    $('toast').classList.remove('show');
    $('toast-open').classList.remove('press');
    $('sigbox2').classList.remove('ask', 'signed');
    $('sheet').classList.remove('on');
    $('sheet-name').textContent = '';
    $('sheet-caret').classList.remove('on');
    $('sheet-copy').classList.remove('press');
    for (const id of ['tl1', 'tl2']) $(id).classList.remove('on');
    $('rec').classList.remove('show');
    setChip(false);
    setSend(null);
    $('askt').textContent = '';
    $('askph').classList.remove('gone');
    $('askcaret').classList.remove('on');
    $('askbar').classList.remove('focus', 'busy');
    $('aska').classList.remove('show');
    tool('');
    cur.classList.add('on');
    place(900, 600);
  }

  /* The four scenes. dur is how long the progress bar of the tab takes to fill. */
  const S = [
    { /* Fill in: the main button writes each detail onto its line. */
      dur: 6400,
      async run(sig) {
        await sleep(300, sig);
        await moveTo($('tb-main'), sig);
        await click(sig, $('tb-main'));
        showIns('ins-data');
        await sleep(140, sig);
        lit('ins-data');
        tool('ibeam');
        for (const [id, value] of FIELDS) {
          await moveTo($(id), sig, 0.06, 0.55);
          for (const ch of value) { $(id).textContent += ch; await sleep(22 + Math.random() * 22, sig); }
          await sleep(120, sig);
        }
        tool('');
        setMain('dSignMain');
        await glide(cx + 40, cy + 60, sig);
        await sleep(900, sig);
      },
      end() { setFields(true); setMain('dSignMain'); showIns('ins-data', true); },
    },
    { /* Ask: say it in your own words; the answer carries the AI label and the clause is highlighted. */
      dur: 6600,
      async run(sig) {
        showIns('ins-ask');
        await sleep(120, sig);
        lit('ins-ask');
        await moveTo($('askbar'), sig, 0.32, 0.5);
        await click(sig, $('askbar'));
        $('askbar').classList.add('focus');
        $('askph').classList.add('gone');
        $('askcaret').classList.add('on');
        await sleep(200, sig);
        for (const ch of T().dCmd) { $('askt').textContent += ch; await sleep(28 + Math.random() * 30, sig); }
        await sleep(380, sig);
        $('askcaret').classList.remove('on');
        $('askbar').classList.add('busy');
        await sleep(750, sig);
        $('askbar').classList.remove('busy');
        const lines = rects(hl);
        await glide(lines[0].x, lines[0].y + lines[0].h * 0.9, sig);
        tool('hl');
        await sleep(240, sig);
        const total = lines.reduce((sum, r) => sum + r.w, 0);
        await frames(1300, (p) => {
          let left = p * total;
          for (const r of lines) {
            if (left <= r.w) { place(r.x + left, r.y + r.h * 0.9); break; }
            left -= r.w;
          }
          setHl(p);
        }, sig, (p) => p);
        await sleep(200, sig);
        tool('');
        $('aska').classList.add('show');
        await glide(cx + 50, cy + 70, sig);
        await sleep(1500, sig);
      },
      end() {
        showIns('ins-ask', true);
        $('askt').textContent = T().dCmd;
        $('askph').classList.add('gone');
        $('askcaret').classList.remove('on');
        $('askbar').classList.add('focus');
        $('askbar').classList.remove('busy');
        $('aska').classList.add('show');
        setHl(1);
      },
    },
    { /* Sign: the pen on the line that asks for it, then the digital signature with the certificate. */
      dur: 6400,
      async run(sig) {
        await moveTo($('tb-main'), sig);
        await click(sig, $('tb-main'));
        $('sigbox').classList.add('ask');
        await sleep(500, sig);
        const r = rel(sigSvg);
        const kx = r.w / 160;
        const ky = r.h / 46;
        const at = (path, len) => {
          const q = path.getPointAtLength ? path.getPointAtLength(len) : { x: len / 2, y: 23 };
          return [r.x + q.x * kx, r.y + q.y * ky];
        };
        await glide(...at(sigPath, 0), sig);
        tool('pen');
        await sleep(300, sig);
        $('sigbox').classList.remove('ask');
        await frames(1500, (p) => { setInk(p, 0); place(...at(sigPath, L1 * p)); }, sig, (p) => p);
        const [lx, ly] = at(sigLine, 0);
        place(lx, ly, 260);
        await sleep(300, sig);
        await frames(420, (p) => { setInk(1, p); place(...at(sigLine, L2 * p)); }, sig);
        await sleep(200, sig);
        tool('');
        await glide(cx + 70, cy - 90, sig);
        $('sigbadge').classList.add('show');
        showIns('ins-sign');
        setMain('dDownMain');
        await sleep(140, sig);
        lit('ins-sign');
        await sleep(1700, sig);
      },
      end() { setInk(1, 1); $('sigbox').classList.remove('ask'); $('sigbadge').classList.add('show'); setMain('dDownMain'); showIns('ins-sign', true); },
    },
    { /* Send: the window asks who signs, the link is copied, the other person signs and the signed copy comes back. */
      dur: 9600,
      async run(sig) {
        await moveTo($('tb-send'), sig);
        await click(sig, $('tb-send'));
        $('sheet').classList.add('on');
        await sleep(450, sig);
        await moveTo($('sheet-name'), sig, 0.1, 0.5);
        await click(sig);
        $('sheet-caret').classList.add('on');
        tool('ibeam');
        for (const ch of T().dSendName) { $('sheet-name').textContent += ch; await sleep(60 + Math.random() * 40, sig); }
        await sleep(350, sig);
        tool('');
        $('sheet-caret').classList.remove('on');
        await moveTo($('sheet-copy'), sig);
        await click(sig, $('sheet-copy'));
        $('sheet').classList.remove('on');
        showIns('ins-status');
        await sleep(140, sig);
        lit('ins-status');
        $('tl1').classList.add('on');
        setSend('dSendWait');
        $('sigbox2').classList.add('ask');
        await glide(cx - 120, cy + 70, sig);
        await sleep(1500, sig);
        $('sigbox2').classList.remove('ask');
        $('sigbox2').classList.add('signed');
        await sleep(1900, sig);
        setChip(true);
        $('tl2').classList.add('on');
        $('rec').classList.add('show');
        setSend('dSendDone');
        await sleep(1300, sig);
        await moveTo($('tb-main'), sig);
        await click(sig, $('tb-main'));
        await sleep(300, sig);
        $('toast').classList.add('show');
        await sleep(900, sig);
        await moveTo($('toast-open'), sig);
        await click(sig, $('toast-open'));
        await sleep(1400, sig);
      },
      end() {
        $('sigbox2').classList.add('signed');
        showIns('ins-status', true);
        $('tl1').classList.add('on');
        $('tl2').classList.add('on');
        $('rec').classList.add('show');
        setChip(true);
        setSend('dSendDone');
        $('toast').classList.add('show');
      },
    },
  ];

  /* The step tabs under the window. */
  const steps = [...doc.querySelectorAll('.step')];
  function mark(i, ms) {
    steps.forEach((b, j) => {
      const f = b.querySelector('.bar i');
      f.style.transition = 'none';
      f.style.width = j < i ? '100%' : '0%';
      b.classList.toggle('on', j === i);
      b.setAttribute('aria-selected', String(j === i));
    });
    const f = steps[i].querySelector('.bar i');
    if (!ms) { f.style.width = '100%'; return; }
    void f.offsetWidth;
    f.style.transition = `width ${ms}ms linear`;
    f.style.width = '100%';
  }

  const instant = (fn) => { stage.classList.add('instant'); fn(); void stage.offsetWidth; stage.classList.remove('instant'); };
  let ctrl = null;
  let at = 0;
  let visible = false;
  let timer = 0;
  function stop() { if (ctrl) ctrl.abort(); ctrl = null; }
  async function play(from) {
    stop();
    const c = new win.AbortController();
    ctrl = c;
    const sig = c.signal;
    instant(() => { reset(); for (let j = 0; j < from; j++) S[j].end(); });
    let i = from;
    try {
      for (;;) {
        at = i;
        mark(i, S[i].dur);
        await S[i].run(sig);
        if (++i === S.length) {
          await sleep(1400, sig);
          stage.classList.add('fade');
          await sleep(600, sig);
          instant(reset);
          stage.classList.remove('fade');
          await sleep(450, sig);
          i = 0;
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') console.warn('demo', e);
    }
  }
  /* Reduced motion: no pointer and no autoplay; each tab shows the end of its scene. */
  function still(i) {
    at = i;
    instant(() => { reset(); cur.classList.remove('on'); for (let j = 0; j <= i; j++) S[j].end(); });
    mark(i, 0);
  }
  steps.forEach((b, i) => b.addEventListener('click', () => (reduce ? still(i) : play(i))));

  if (reduce) still(S.length - 1);
  else {
    instant(reset);
    /* The latest report counts: a resize can deliver "left view" and "back in view" together. */
    new win.IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible && !ctrl && !doc.hidden) play(at);
      else if (!visible) stop();
    }, { threshold: 0.25 }).observe(box);
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) stop();
      else if (visible && !ctrl) play(at);
    });
    /* And if it ever stops while it is on screen, it picks up again. */
    timer = win.setInterval(() => {
      if (ctrl || doc.hidden) return;
      const r = box.getBoundingClientRect();
      if (r.bottom > win.innerHeight * 0.15 && r.top < win.innerHeight * 0.85) { visible = true; play(at); }
    }, 3000);
  }
  return {
    restart: () => (reduce ? still(at) : visible ? play(0) : (at = 0)),
    stop: () => { stop(); win.clearInterval(timer); },
  };
}
