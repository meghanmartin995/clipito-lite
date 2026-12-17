// Screen recorder for the README demo, adapted from the deck's video kit (clipito-deck/video/lib).
// It films every painted frame through the DevTools screencast, with its timestamp, draws a visible
// cursor (or a fingertip on the phone) and moves it at a calm, human pace. encodeFrames() turns the
// frames into a constant 30 fps clip.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium, devices } from '@playwright/test';

export const FPS = 30;
export const DESKTOP = { width: 1280, height: 720, scale: 1.5 }; // → 1920×1080 frames
export const PHONE = { width: 390, height: 844, scale: 2 };      // → 780×1688 frames
const CONTEXT = { locale: 'es-ES', timezoneId: 'Europe/Madrid', colorScheme: 'dark' };

// Injected in every page: a plain arrow cursor (desktop) or a round fingertip (phone) that follows
// the pointer, with a soft press. Chrome's built-in AI is hidden so the ask box uses the (fake) API.
const INIT = ({ touch }) => {
  for (const k of ['LanguageModel', 'Summarizer', 'Translator', 'LanguageDetector', 'Writer', 'Rewriter', 'ai']) {
    try { Object.defineProperty(globalThis, k, { value: undefined, configurable: true }); } catch { /* not there */ }
  }
  const boot = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div');
    c.id = '__cur';
    const hot = touch ? 17 : 2;
    c.innerHTML = touch
      ? '<div style="width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,.28);border:1.5px solid rgba(255,255,255,.75);box-sizing:border-box"></div>'
      : '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 25.5 L14.5 24 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none',
      transform: 'translate(-100px,-100px)', transition: 'scale 120ms ease, opacity 160ms ease', transformOrigin: `${hot}px ${hot}px`,
      filter: touch ? 'none' : 'drop-shadow(0 1px 1.5px rgba(0,0,0,.35))', opacity: touch ? '0' : '1' });
    document.documentElement.appendChild(c);
    const move = (x, y) => { c.style.transform = `translate(${x - hot}px,${y - hot}px)`; };
    addEventListener('pointermove', e => move(e.clientX, e.clientY), true);
    addEventListener('mousemove', e => move(e.clientX, e.clientY), true);
    addEventListener('pointerdown', e => {
      c.style.scale = touch ? '0.8' : '0.86'; if (touch) c.style.opacity = '1';
      if (touch) return;
      // a quiet ring where the click lands
      const r = document.createElement('div');
      Object.assign(r.style, { position: 'fixed', left: e.clientX - 14 + 'px', top: e.clientY - 14 + 'px', width: '28px', height: '28px', borderRadius: '50%',
        border: '1.5px solid rgba(255,255,255,.7)', boxSizing: 'border-box', pointerEvents: 'none', zIndex: 2147483646 });
      document.documentElement.appendChild(r);
      r.animate([{ transform: 'scale(.4)', opacity: .9 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 480, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => r.remove();
    }, true);
    addEventListener('pointerup', () => { c.style.scale = '1'; if (touch) setTimeout(() => { c.style.opacity = '0'; }, 220); }, true);
    // keep the pointer above dialogs moved to the top layer
    setInterval(() => { if (document.documentElement.lastElementChild !== c) document.documentElement.appendChild(c); }, 300);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
};

// The screencast films the real window, so the window gets the viewport's size and pixel ratio.
const windowArgs = v => ['--hide-scrollbars', '--force-color-profile=srgb', `--force-device-scale-factor=${v.scale}`, `--window-size=${v.width},${v.height}`];

/** A headless browser with one page, its recorder and the given context options. */
export async function open(view, { touch = false } = {}) {
  const browser = await chromium.launch({ headless: true, args: windowArgs(view) });
  const ctx = await browser.newContext({
    ...CONTEXT, viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.scale, acceptDownloads: true,
    ...(touch ? { isMobile: true, hasTouch: true, userAgent: devices['Pixel 7'].userAgent } : { permissions: ['clipboard-read', 'clipboard-write'] }),
  });
  await ctx.addInitScript(INIT, { touch });
  const page = await ctx.newPage();
  const r = new Rec(page, view, { touch });
  await r.init();
  return { browser, ctx, page, r };
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Rec {
  constructor(page, view, { touch = false } = {}) {
    this.p = page; this.view = view; this.touch = touch;
    this.mouse = { x: view.width * 0.62, y: view.height * 0.58 };
    this.recording = false;
  }
  async init() {
    this.cdp = await this.p.context().newCDPSession(this.p);
    this.cdp.on('Page.screencastFrame', f => this.#frame(f));
  }

  // ---------- capture ----------
  async start(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    Object.assign(this, { dir, frames: [], cues: [], marks: [], zooms: [], pending: [], t0: null, lag: 0, wall0: Date.now(), cut: 0, paused: null, held: null });
    if (!this.touch) await this.p.mouse.move(this.mouse.x, this.mouse.y);
    const w = this.view.width * this.view.scale, h = this.view.height * this.view.scale;
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: w, maxHeight: h, everyNthFrame: 1 });
    this.recording = true;
    await this.p.evaluate(() => { document.documentElement.style.outline = '0 solid transparent'; }); // nudge a first frame
    await this.p.waitForTimeout(150);
    await this.p.evaluate(() => { document.documentElement.style.outline = ''; });
  }
  #frame({ data, metadata, sessionId }) {
    this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    if (!this.recording) return;
    const ts = metadata.timestamp;
    if (this.t0 === null) { this.t0 = ts; this.lag = (Date.now() - this.wall0) / 1000; }
    if (this.paused !== null) { this.held = data; return; } // a wait that is cut out: keep only the last picture
    this.#push(data, ts - this.t0 - this.cut);
  }
  #push(data, t) {
    const name = `f${String(this.frames.length).padStart(6, '0')}.jpg`;
    this.frames.push({ name, t: Math.max(t, this.frames.at(-1)?.t ?? 0) });
    this.pending.push(fs.promises.writeFile(path.join(this.dir, name), Buffer.from(data, 'base64')));
  }
  now() { return this.recording ? (Date.now() - this.wall0) / 1000 - (this.lag || 0) - this.cut : 0; }
  // Waits on the network are cut from the film: pause() before one, resume() once it is over.
  pause() { if (this.recording && this.paused === null) { this.paused = this.now(); this.held = null; } }
  resume() {
    if (this.paused === null) return;
    const at = this.paused;
    this.cut += this.now() - at; // now() still counts the pause here
    this.paused = null;
    if (this.held) this.#push(this.held, at + 0.001);
    this.held = null;
  }
  // The camera: a box (CSS px of the window) to move in on, or null to show the whole window again.
  zoom(box, { z, pad } = {}) { if (this.recording) this.zooms.push({ t: this.now(), box: box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null, z, pad }); }
  async stop() {
    this.resume();
    const end = this.now();
    this.recording = false;
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    await Promise.all(this.pending);
    this.#closeCue(end);
    const meta = { frames: this.frames, end, cues: this.cues, marks: this.marks, zooms: this.zooms, view: { width: this.view.width, height: this.view.height }, size: [this.view.width * this.view.scale, this.view.height * this.view.scale] };
    fs.writeFileSync(path.join(this.dir, 'meta.json'), JSON.stringify(meta));
    return meta;
  }

  // ---------- captions and step marks ----------
  cue(text) { if (!this.recording) return; const t = this.now(); this.#closeCue(t); this.cues.push({ start: t, end: null, text }); }
  cueEnd() { if (this.recording) this.#closeCue(this.now()); }
  #closeCue(t) { const c = this.cues.at(-1); if (c && c.end === null) c.end = Math.max(t, c.start + 1.2); }
  mark(step) { if (this.recording) this.marks.push({ step, t: this.now() }); }

  // ---------- calm, human-like input ----------
  wait(ms) { return this.p.waitForTimeout(ms); }
  async moveTo(x, y, { ms } = {}) {
    if (this.touch) { this.mouse = { x, y }; return this.p.mouse.move(x, y); }
    const from = { ...this.mouse };
    const dist = Math.hypot(x - from.x, y - from.y);
    const dur = ms ?? Math.min(1000, Math.max(360, dist * 1.1));
    const steps = Math.max(8, Math.round(dur / 16));
    const bend = Math.min(36, dist * 0.08) * (x > from.x ? 1 : -1); // a slight arc
    for (let i = 1; i <= steps; i++) {
      const k = ease(i / steps);
      await this.p.mouse.move(from.x + (x - from.x) * k, from.y + (y - from.y) * k - Math.sin(Math.PI * k) * bend);
      await this.p.waitForTimeout(dur / steps);
    }
    this.mouse = { x, y };
  }
  async box(target, { timeout = 20000 } = {}) {
    const loc = typeof target === 'string' ? this.p.locator(target).first() : target;
    await loc.waitFor({ state: 'visible', timeout });
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const b = await loc.boundingBox();
    if (!b) throw new Error('no box for ' + target);
    return b;
  }
  async hover(target, { dx = 0.5, dy = 0.5, settle = 250 } = {}) {
    const b = await this.box(target);
    await this.moveTo(b.x + b.width * dx, b.y + b.height * dy);
    await this.wait(settle);
  }
  async click(target, opts = {}) {
    await this.hover(target, opts);
    if (this.touch) {
      // a real tap, so touch-only handlers run too
      await this.p.touchscreen.tap(this.mouse.x, this.mouse.y);
    } else {
      await this.p.mouse.down(); await this.wait(70); await this.p.mouse.up();
    }
    await this.wait(opts.after ?? 450);
  }
  async type(target, text, { delay = 55 } = {}) {
    await this.click(target, { after: 200 });
    await this.p.keyboard.type(text, { delay });
    await this.wait(300);
  }
  // A path (CSS px) drawn with the pointer held down, at a hand's pace.
  async draw(points, { ms = 1800 } = {}) {
    const [first, ...rest] = points;
    await this.p.mouse.move(first.x, first.y);
    await this.p.mouse.down();
    for (const pt of rest) { await this.p.mouse.move(pt.x, pt.y); await this.p.waitForTimeout(ms / rest.length); }
    await this.p.mouse.up();
    this.mouse = { ...points.at(-1) };
  }
  // A finger swipe (dy > 0 moves the finger up, so the page scrolls down).
  async swipe(dy, { x = this.view.width / 2, y = this.view.height * 0.55, ms = 650 } = {}) {
    const steps = Math.max(8, Math.round(ms / 16));
    const at = k => [{ x, y: y - dy * ease(k), radiusX: 8, radiusY: 8, force: 1, id: 1 }];
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let i = 1; i <= steps; i++) { await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) }); await this.p.waitForTimeout(ms / steps); }
    await this.p.waitForTimeout(60);
    await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await this.wait(300);
  }
  // Smooth wheel scroll inside whatever is under the pointer.
  async scroll(dy, { ms = 1000 } = {}) {
    const steps = Math.max(10, Math.round(ms / 16));
    let done = 0;
    for (let i = 1; i <= steps; i++) {
      const to = Math.round(dy * ease(i / steps));
      await this.p.mouse.wheel(0, to - done); done = to;
      await this.p.waitForTimeout(ms / steps);
    }
  }
  async chooseFile(target, file, opts = {}) {
    const [fc] = await Promise.all([this.p.waitForEvent('filechooser'), this.click(target, opts)]);
    await fc.setFiles(file);
  }
}

// A believable hand signature inside a box (a capital R, cursive loops, an underline), always the same.
export function signaturePath(b) {
  const pts = [];
  const P = (u, v) => pts.push({ x: b.x + b.width * (u + (0.8 - v) * 0.09), y: b.y + b.height * v });
  const curve = (a, c1, c2, z, n = 14) => {
    for (let i = 1; i <= n; i++) {
      const t = i / n, m = 1 - t;
      P(m * m * m * a[0] + 3 * m * m * t * c1[0] + 3 * m * t * t * c2[0] + t * t * t * z[0],
        m * m * m * a[1] + 3 * m * m * t * c1[1] + 3 * m * t * t * c2[1] + t * t * t * z[1]);
    }
  };
  P(0.10, 0.80);
  curve([0.10, 0.80], [0.11, 0.55], [0.11, 0.30], [0.12, 0.12]);
  curve([0.12, 0.12], [0.30, 0.05], [0.30, 0.42], [0.14, 0.44]);
  curve([0.14, 0.44], [0.20, 0.55], [0.22, 0.70], [0.27, 0.72], 10);
  let x = 0.27;
  for (const h of [0.18, 0.24, 0.22, 0.18, 0.46, 0.20, 0.22, 0.16]) {
    const w = 0.07;
    curve([x, 0.72], [x + w * 0.9, 0.72], [x + w * 1.1, 0.72 - h], [x + w * 0.55, 0.72 - h], 8);
    curve([x + w * 0.55, 0.72 - h], [x + w * 0.1, 0.72 - h], [x + w * 0.3, 0.74], [x + w, 0.72], 8);
    x += w;
  }
  curve([x, 0.72], [x + 0.06, 0.70], [x + 0.02, 0.86], [x - 0.12, 0.87], 8);
  curve([x - 0.12, 0.87], [x - 0.30, 0.89], [0.30, 0.84], [0.18, 0.86], 10);
  return pts;
}

// Frames with timestamps → constant 30 fps H.264 (near-lossless intermediate).
export function encodeFrames(dir, outMp4) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  const fr = meta.frames;
  if (!fr.length) throw new Error('no frames in ' + dir);
  const lines = ['ffconcat version 1.0'];
  for (let i = 0; i < fr.length; i++) {
    const next = i + 1 < fr.length ? fr[i + 1].t : Math.max(meta.end, fr[i].t + 1 / FPS);
    lines.push(`file '${fr[i].name}'`, `duration ${Math.max(0.001, next - fr[i].t).toFixed(4)}`);
  }
  lines.push(`file '${fr.at(-1).name}'`);
  fs.writeFileSync(path.join(dir, 'list.ffconcat'), lines.join('\n'));
  const [w, h] = meta.size;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.ffconcat'),
    '-vf', `fps=${FPS},scale=${w}:${h}:flags=lanczos:in_range=pc:out_range=tv,format=yuv420p,setsar=1`, '-color_range', 'tv', '-t', meta.end.toFixed(3),
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', '-an', outMp4], { stdio: 'inherit' });
  return meta;
}
