// Records the public demo video of Clipito Lite against a local build, headless, with a fake API.
//
//   cd e2e && npm ci && node demo/record-demo.mjs            build, record, compose
//   node demo/record-demo.mjs --no-build                     reuse web/dist
//   node demo/record-demo.mjs --compose-only                 compose again from the last takes
//   DEMO_URL=https://lite.clipito.app node demo/record-demo.mjs   record the live app instead (real API; sends a real link)
//
// The video (1920×1080, about 70 s): a title card with the problem, a real screen recording of the app (open an example,
// the chat asks the side, pasted details fill the lines, sign, send a link, who signs opens it in another browser and signs,
// the news, Descargar and the + menu) with plain Spanish subtitles, and the tech cards.
// Outputs: web/public/demo/clipito-demo.mp4 and poster.png (served at lite.clipito.app/demo/), docs/demo/clipito-demo.gif,
// poster.png and steps.json (the time of each step).
// Without DEMO_URL nothing leaves this machine: the app is `vite preview` on localhost and every /api/* call is answered by the
// e2e fake (fixtures/fake-api.js); the field map answers 503, so the app uses its own rules, as it does when the API has no model.
// Only fictitious details are typed.
//
// The chat changes often. Its steps are in takeSender(), takeSigner() and takeFinish() below, each found by its visible text (chips, «Pégalo…», «Rellenado.»,
// «Firmado.»): when a line changes, change it there. Captions are r.cue(...); the cards are in CARDS and drawCards().
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createSignRequests } from '../fixtures/fake-api.js';
import { open, encodeFrames, signaturePath, FPS } from './recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DOCS = path.join(ROOT, 'docs', 'demo');
const PUBLIC = path.join(ROOT, 'web', 'public', 'demo');
const WORK = path.join(os.tmpdir(), 'clipito-demo-work');
const PORT = Number(process.env.DEMO_PORT) || 4823;
const LIVE = Boolean(process.env.DEMO_URL);
const ORIGIN = LIVE ? new URL(process.env.DEMO_URL).origin : `http://localhost:${PORT}`;
const CONTRACT = path.join(ROOT, 'docs', 'samples', 'funny', 'alquiler-trastero-gnomos.pdf');
const CONSENT = 'Acepto firmar este documento de forma electrónica';
const SIDE = /^arrendatario$/i;
// Fictitious details, pasted the way people have them: in one go, out of order, with words around them.
const PASTE = 'Lucía Gómez Pardo, DNI 48392716A. Vivo en Calle Mayor 3 2ºB, 28013 Madrid. lucia.gomez@ejemplo.es, tel 612 345 678, cuenta ES91 2100 0418 4502 0005 1332';
const MISSING = { IBAN: 'ES91 2100 0418 4502 0005 1332', DNI: '48392716A', direcci: 'Calle Mayor 3 2ºB, 28013 Madrid', correo: 'lucia.gomez@ejemplo.es', tel: '612 345 678', nombre: 'Lucía Gómez Pardo' };
const SIGNER = 'Andrés Soto'; // the other party (fictitious)

const VIEW = { width: 1280, height: 720, scale: 1.5 }; // → 1920×1080 frames
const W = 1920, H = 1080;
const PIC = { w: 1728, h: 972, x: 96, y: 8 };          // the recording inside the frame; captions go below it
const BG = '#0f0f12', INK = '#f4f4f6', MUTED = '#9b9ba6', LINE = 'rgba(255,255,255,.10)', ACCENT = '#8a83ff';
const SPEED = 1.3;
const flags = new Set(process.argv.slice(2));

// ---------- cards (plain text, Inter, one accent, hairlines) ----------
const INTRO = [
  { big: 'Rellenar, firmar y enviar un PDF', small: 'todavía es imprimir, escribir, firmar, escanear y enviar.', secs: 3.2 },
  { big: 'Clipito Lite lo hace en una conversación.', small: 'Abres el documento y le das tus datos como los tengas.', secs: 2.8 },
];
const TECH = {
  title: 'Cómo está hecho',
  cards: [
    ['IA', 'Claude Haiku responde en el chat; Claude Sonnet lee qué va en cada hueco.'],
    ['Servidor', 'API en FastAPI, en Render. La web, en Netlify.'],
    ['Calidad', '4.427 tests automáticos en cada cambio.'], // the README's count (web, API, evals, scripts, load test, e2e)
    ['Firma digital', 'PAdES con tu certificado, sin instalar nada.'],
  ],
  secs: 6.2,
};
const OUTRO = { big: 'lite.clipito.app', small: 'Código abierto en GitHub.', secs: 2.8 };

// ---------- local server and fake API ----------
const SIGN = '/api/sign-requests';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS' };
const store = createSignRequests();
const fake = { unknown: [], blocked: [], holdSender: false };

async function serve(ctx) {
  await ctx.route(url => url.origin !== ORIGIN, route => { fake.blocked.push(route.request().url()); return route.abort(); });
  await ctx.route(url => url.origin === ORIGIN && (url.pathname.startsWith('/api/') || url.pathname === '/healthz'), async route => {
    const req = route.request();
    const method = req.method();
    const p = new URL(req.url()).pathname;
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (p === '/healthz') return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: '{"status":"ok"}' });
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    if (p.startsWith('/api/fields/')) return route.fulfill({ status: 503, headers: CORS, contentType: 'application/json', body: '{"detail":"sin modelo"}' });
    if (p.startsWith(SIGN)) {
      // While held, the sender still sees «waiting», so the news arrives on camera after the signer's take.
      const token = req.headers()['x-sign-token'];
      const item = fake.holdSender && p.startsWith(SIGN + '/sender') ? store.requests.find(x => x.senderToken === token) : null;
      const saved = item && { status: item.status, answeredAt: item.answeredAt, record: item.record };
      if (item) Object.assign(item, { status: 'waiting', answeredAt: null, record: null });
      const res = store.handle(method, p, req.headers(), body);
      if (item) Object.assign(item, saved);
      if (res) return route.fulfill(res);
    }
    fake.unknown.push(`${method} ${p}`);
    return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"detail":"Not Found"}' });
  });
}

async function startServer() {
  if (!flags.has('--no-build')) {
    execFileSync('npm', ['--prefix', path.join(ROOT, 'web'), 'run', 'build'], { stdio: 'inherit', env: { ...process.env, VITE_API_URL: ORIGIN, VITE_SENTRY_DSN: '' } });
  }
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: path.join(ROOT, 'web'), stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    if (await fetch(ORIGIN + '/app/').then(r => r.ok, () => false)) return server;
    await new Promise(res => setTimeout(res, 250));
  }
  throw new Error('vite preview did not start on ' + ORIGIN);
}
const stopServer = server => { try { process.kill(-server.pid); } catch { /* already gone */ } };

// ---------- helpers on the chat ----------
// the open question sits in #askOut (or as the last turn of the conversation, with its chips)
const lastLine = async p => ((await p.locator('#askOut').innerText().catch(() => '')).trim()
  || await p.locator('#convoList > .convo-turn:not(.me)').last().innerText().catch(() => ''));
const chip = (p, name) => p.locator('.askthread button:visible').filter({ hasText: name }).last();
async function until(p, check, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await check()) return; await p.waitForTimeout(120); }
  throw new Error('timed out; the chat says: ' + (await lastLine(p)));
}
async function say(r, text, { delay = 28 } = {}) {
  await r.type('#askIn', text, { delay });
  await r.wait(250);
  await r.click('.go', { after: 300 });
}

// ---------- the takes ----------
// A: the sender, from opening her own PDF to the link sent.
async function takeSender(d, raw) {
  const { r, page: p } = d;
  await p.goto(ORIGIN + '/app/', { waitUntil: 'networkidle' });
  await p.locator('#drop').waitFor();
  await r.wait(600);
  await r.start(raw);
  await r.wait(700);

  r.mark('Abrir un PDF'); r.cue('Abre un PDF de tu ordenador');
  await r.hover('#drop', { settle: 500 });
  await r.chooseFile('#drop', CONTRACT, { after: 200 });
  await p.locator('#pages .sheet').first().waitFor();
  await r.wait(1400);

  r.mark('Rellenar por mí'); r.cue('«Rellenar por mí» abre el chat');
  await r.click('#main', { after: 900 });
  // the chat asks, one thing at a time: the side (two neutral chips), the details (pasted in one go), what is missing, «¿Lo guardo…?»
  let pasted = false, prev = '';
  await until(p, async () => (await lastLine(p)).length > 0, 30000);
  for (let i = 0; i < 10; i++) {
    const line = await lastLine(p);
    if (await chip(p, /^Guardar$/).isVisible().catch(() => false)) {
      await r.wait(800);
      await r.click(chip(p, /^Guardar$/), { after: 500 });
    } else if (await chip(p, /^Firmar$/).isVisible().catch(() => false)) {
      break;
    } else if (await chip(p, SIDE).isVisible().catch(() => false)) {
      r.cue('Pregunta de qué lado firmas');
      await r.wait(1300);
      await r.click(chip(p, SIDE), { after: 600 });
    } else if (/Pégalo|necesito/i.test(line) && !pasted) {
      r.mark('Pegar los datos'); r.cue('Pega tus datos como los tengas');
      await r.wait(1500);
      await say(r, PASTE, { delay: 12 });
      pasted = true;
    } else if (/fecha/i.test(line) && await chip(p, /^Sí/).isVisible().catch(() => false)) {
      r.cue('Pregunta si pone la fecha de hoy');
      await r.wait(1400);
      await r.click(chip(p, /^Sí/), { after: 500 });
    } else if (/Está bien/.test(await p.locator('.askthread').innerText()) && await chip(p, /^Está bien$/).isVisible().catch(() => false)) {
      await r.click(chip(p, /^Está bien$/), { after: 500 });
    } else {
      const key = Object.keys(MISSING).find(k => new RegExp(k, 'i').test(line));
      if (!key) throw new Error('unexpected question: ' + line);
      r.cue('Lo que falta, lo pregunta');
      await r.wait(1000);
      await say(r, MISSING[key]);
    }
    prev = line;
    await until(p, async () => (await lastLine(p)) !== prev || await chip(p, /^(Firmar|Guardar)$/).isVisible().catch(() => false), 30000);
    await r.wait(400);
  }
  await chip(p, /^Firmar$/).waitFor({ timeout: 20000 });
  r.mark('Rellenado'); r.cue('Cada dato va a su línea');
  const sheet = p.locator('#pages .sheet').first();
  await sheet.locator('.fillspot').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' })).catch(() => {});
  await r.wait(700);
  await r.moveTo(640, 160, { ms: 500 });
  await r.scroll(-60, { ms: 400 });
  for (const s of (await sheet.locator('.fillspot').all()).slice(0, 4)) {
    const b = await s.boundingBox().catch(() => null);
    if (b && b.y > 60 && b.y < 280) { await r.moveTo(b.x + b.width + 24, b.y + b.height / 2 + 12, { ms: 450 }); await r.wait(350); }
  }
  await r.wait(1000);

  r.mark('Firmar'); r.cue('Te pregunta si lo firmas o lo envías');
  const lastTurn = () => p.locator('#convoList > .convo-turn').last();
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 1400 });
  await r.click(chip(p, /^Firmar$/), { after: 900 });
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  r.cue('Firma con el ratón');
  await r.wait(800);
  const pad = await r.box(dlg.locator('canvas').first());
  const inset = { x: pad.x + pad.width * 0.06, y: pad.y + pad.height * 0.1, width: pad.width * 0.88, height: pad.height * 0.8 };
  await r.moveTo(inset.x + 10, inset.y + inset.height * 0.8, { ms: 500 });
  await r.draw(signaturePath(inset), { ms: 1800 });
  await r.wait(500);
  await r.click(dlg.getByRole('button', { name: 'Firmar', exact: true }), { after: 400 });
  await dlg.waitFor({ state: 'hidden' });
  r.cue('La firma va a su línea');
  await p.locator('#pages .pl-sig').first().waitFor({ timeout: 10000 });
  await r.wait(700);
  // the chat covers the lower half of the page: bring the signature above it
  await p.locator('#pages .pl-sig').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await r.wait(700);
  await r.moveTo(640, 200, { ms: 450 });
  await r.scroll(-110, { ms: 450 });
  await r.wait(400);
  const sig = await p.locator('#pages .pl-sig').first().boundingBox().catch(() => null);
  if (sig) await r.moveTo(sig.x + sig.width + 80, sig.y + sig.height + 40);
  await r.wait(1400);

  r.mark('Enviar'); r.cue('Envía un enlace a quien tiene que firmar');
  await until(p, async () => /descargas o lo envías/.test(await lastLine(p)) && await chip(p, /^Enviar$/).isVisible());
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 1100 });
  await r.click(chip(p, /^Enviar$/), { after: 700 });
  await dlg.waitFor();
  await r.wait(400);
  await r.type(dlg.getByLabel('Quién firma'), SIGNER, { delay: 40 });
  await r.click(dlg.getByRole('button', { name: 'Copiar enlace' }), { after: 400 });
  // the link goes to the clipboard; the window closes and the chat says «Enlace para … copiado. Cuando lo firme, lo verás aquí.»
  const link = dlg.getByLabel('Enlace para firmar');
  await until(p, async () => /copiado/i.test(await lastLine(p)) || await link.isVisible().catch(() => false), 20000);
  let href = await link.isVisible().catch(() => false) ? await link.inputValue() : '';
  if (!href) href = await p.evaluate(() => navigator.clipboard.readText());
  if (!LIVE) fake.holdSender = true;
  if (await link.isVisible().catch(() => false)) {
    await r.wait(1800);
    await r.click(dlg.getByRole('button', { name: /Listo|Cerrar/ }).first(), { after: 500 });
  }
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 1600 });
  // the top button stays «Enviar»
  await r.hover(p.getByRole('button', { name: /^Enviar$/ }).first(), { settle: 1400 }).catch(() => {});
  r.cueEnd();
  await r.stop();
  return href;
}

// B: who signs, in another browser: the link shows the document with «Firma aquí». (A new tab of the same browser
// would reuse the sender's saved signature, so both lines would carry the same one.)
async function takeSigner(s, href, raw) {
  const { r, page: q } = s;
  await q.bringToFront();
  await q.goto(LIVE ? href : href.replace(/^https?:\/\/[^/]+/, ORIGIN), { waitUntil: 'networkidle' });
  await q.locator('#doc').waitFor({ timeout: 30000 });
  await q.waitForTimeout(2500); // the page scrolls itself to where she signs
  await r.start(raw);
  await r.wait(500);
  r.mark('Quien firma'); r.cue('Quien firma abre el enlace, sin cuenta');
  await r.wait(1600);
  const dlg = q.getByRole('dialog');
  const pill = q.locator('.signpill:visible').first();
  await r.click((await pill.isVisible().catch(() => false)) ? pill : q.locator('#main'), { after: 800 });
  await dlg.waitFor();
  const write = dlg.getByRole('button', { name: 'Escribir', exact: true });
  if (await write.isVisible().catch(() => false)) {
    // her own signature, typed, so the two on the page differ
    await r.click(write, { after: 500 });
    await r.type(dlg.getByLabel('Tu nombre', { exact: true }), SIGNER, { delay: 45 });
    await r.wait(700);
    await r.click(dlg.getByRole('button', { name: /^Firmar/ }).last(), { after: 600 });
  } else if (await dlg.locator('canvas').first().isVisible().catch(() => false)) {
    const pad = await r.box(dlg.locator('canvas').first());
    const inset = { x: pad.x + pad.width * 0.08, y: pad.y + pad.height * 0.12, width: pad.width * 0.8, height: pad.height * 0.76 };
    await r.moveTo(inset.x + 10, inset.y + inset.height * 0.8, { ms: 450 });
    await r.draw(signaturePath(inset), { ms: 1700 });
    await r.wait(400);
    await r.click(dlg.getByRole('button', { name: /^Firmar/ }).last(), { after: 600 });
  }
  r.cue('Acepta y firma');
  const consent = dlg.getByRole('checkbox', { name: CONSENT });
  await consent.waitFor({ timeout: 10000 });
  await r.click(consent, { after: 500 });
  await r.click(dlg.getByRole('button', { name: 'Firmar y devolver', exact: true }), { after: 400 });
  await q.getByText('¡Firmado!').first().waitFor({ timeout: 20000 });
  await r.wait(1800);
  r.cueEnd();
  await r.stop();
}

// C: back with the sender: the news, Descargar, and the + menu.
async function takeFinish(d, raw) {
  const { r, page: p } = d;
  await r.start(raw);
  await r.wait(300);
  r.mark('Ha firmado'); r.cue('Te avisa cuando ha firmado');
  await r.moveTo(700, 330, { ms: 700 });
  if (!LIVE) fake.holdSender = false;
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.getByText(/ha firmado/).first().waitFor({ timeout: 30000 });
  await r.wait(2400);

  r.mark('Descargar'); r.cue('Descarga el PDF firmado');
  await r.click(p.locator('#main, #dlBtn').filter({ hasText: 'Descargar' }).locator('visible=true').first(), { after: 900 });
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  const download = p.waitForEvent('download');
  await r.click(dlg.getByRole('button', { name: 'Descargar', exact: true }), { after: 300 });
  await (await download).saveAs(path.join(WORK, 'firmado.pdf'));
  await dlg.waitFor({ state: 'hidden' }).catch(() => {});
  await r.wait(1400);

  r.mark('Más'); r.cue('En + hay más: dibujar, resaltar, tapar, sello');
  // the chat steps aside so the page shows
  const close = p.getByRole('button', { name: 'Ocultar conversación' }).first();
  if (await close.isVisible().catch(() => false)) await r.click(close, { after: 500 });
  await p.locator('#pages .sheet').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await r.wait(700);
  await r.click('#fab', { after: 700 });
  for (const k of ['ink', 'hl', 'white', 'redact', 'stamp']) await r.hover(`#addMenu [data-add="${k}"]`, { settle: 380 });
  await r.click('#addMenu [data-add="hl"]', { after: 700 });
  r.cue('Elige el color y resalta');
  const pink = p.locator('.hlcolors button[aria-label="Rosa"]:visible').first();
  if (await pink.isVisible().catch(() => false)) { await r.click(p.locator('.hlcolors button[aria-label="Verde"]:visible').first(), { after: 400 }); await r.click(pink, { after: 500 }); }
  const line = p.locator('#pages .sheet').first().locator('.pdftext span').filter({ hasText: /Uso exclusivo/ }).first();
  const lb = await line.boundingBox();
  if (lb) {
    await r.moveTo(lb.x - 2, lb.y + lb.height / 2, { ms: 600 });
    await r.draw([0, 0.25, 0.5, 0.75, 1].map(k => ({ x: lb.x - 2 + (lb.width + 4) * k, y: lb.y + lb.height / 2 })), { ms: 900 });
  }
  await r.wait(900);
  await p.keyboard.press('Escape');
  await r.moveTo(lb ? lb.x + lb.width + 120 : 900, lb ? lb.y + 90 : 300, { ms: 600 });
  await r.wait(1800);
  r.cueEnd();
  await r.stop();
}

// ---------- composition ----------
const ff = args => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const probeDuration = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

async function drawStills(cues) {
  const font = w => path.join(ROOT, 'web', 'node_modules', '@fontsource', 'inter', 'files', `inter-latin-${w}-normal.woff2`);
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const css = `@font-face{font-family:I;font-weight:400;src:url("file://${font(400)}")}@font-face{font-family:I;font-weight:500;src:url("file://${font(500)}")}
    @font-face{font-family:I;font-weight:600;src:url("file://${font(600)}")}html,body{margin:0;background:transparent}*{box-sizing:border-box}body{font-family:I,system-ui;color:${INK}}`;
  const shot = async (file, body, w = W, h = H, transparent = false) => {
    fs.writeFileSync(path.join(WORK, 'still.html'), `<!doctype html><meta charset="utf-8"><style>${css}</style>${body}`);
    await page.setViewportSize({ width: w, height: h });
    await page.goto('file://' + path.join(WORK, 'still.html'));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: file, omitBackground: transparent });
  };
  const card = (big, small) => `<div style="width:${W}px;height:${H}px;background:${BG};display:flex;flex-direction:column;justify-content:center;padding:0 200px">
    <div style="width:40px;height:3px;background:${ACCENT};margin-bottom:44px"></div>
    <div style="font-weight:600;font-size:68px;letter-spacing:-.02em;line-height:1.12">${big}</div>
    <div style="font-weight:400;font-size:40px;color:${MUTED};margin-top:26px;line-height:1.3">${small}</div></div>`;
  const stills = { intro: [], tech: [] };
  for (const [i, c] of INTRO.entries()) { const f = path.join(WORK, `intro${i}.png`); await shot(f, card(c.big, c.small)); stills.intro.push({ f, secs: c.secs }); }
  // tech: the cards show one after another (one still per step)
  for (let k = 1; k <= TECH.cards.length; k++) {
    const f = path.join(WORK, `tech${k}.png`);
    await shot(f, `<div style="width:${W}px;height:${H}px;background:${BG};padding:150px 200px">
      <div style="width:40px;height:3px;background:${ACCENT};margin-bottom:44px"></div>
      <div style="font-weight:600;font-size:60px;letter-spacing:-.02em">${TECH.title}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:28px;margin-top:64px">
      ${TECH.cards.map(([h, t], j) => `<div style="border:1px solid ${LINE};border-radius:16px;padding:36px 40px;min-height:210px;opacity:${j < k ? 1 : 0}">
        <div style="font-weight:500;font-size:28px;color:${ACCENT}">${h}</div>
        <div style="font-weight:400;font-size:36px;line-height:1.3;margin-top:16px">${t}</div></div>`).join('')}
      </div></div>`);
    stills.tech.push({ f, secs: k < TECH.cards.length ? 1.1 : TECH.secs - 1.1 * (TECH.cards.length - 1) });
  }
  stills.outro = { f: path.join(WORK, 'outro.png'), secs: OUTRO.secs };
  await shot(stills.outro.f, card(OUTRO.big, OUTRO.small));
  // the frame around the recording, and one caption per cue
  stills.frame = path.join(WORK, 'frame.png');
  await shot(stills.frame, `<div style="width:${W}px;height:${H}px;background:${BG}"><div style="position:absolute;left:${PIC.x - 1}px;top:${PIC.y - 1}px;width:${PIC.w + 2}px;height:${PIC.h + 2}px;border:1px solid ${LINE};border-radius:4px"></div></div>`);
  for (const [i, c] of cues.entries()) {
    c.png = path.join(WORK, `cue${i}.png`);
    await shot(c.png, `<div style="width:${W}px;height:${H - PIC.h - PIC.y}px;display:flex;align-items:center;justify-content:center">
      <span style="font-weight:500;font-size:38px;color:${INK};letter-spacing:-.005em">${c.text}</span></div>`, W, H - PIC.h - PIC.y, true);
  }
  await browser.close();
  return stills;
}

// A still shown for secs, as a clip.
const stillClip = (png, secs, out) => ff(['-loop', '1', '-framerate', String(FPS), '-t', secs.toFixed(3), '-i', png, '-vf', 'format=yuv420p,setsar=1',
  '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-r', String(FPS), out]);

async function compose() {
  const takes = JSON.parse(fs.readFileSync(path.join(WORK, 'takes.json'), 'utf8'));
  for (const t of takes) {
    // the takes play a little faster than they were filmed, so the video stays short
    t.dur = probeDuration(t.mp4) / SPEED;
    t.cues = t.cues.map(q => ({ ...q, start: q.start / SPEED, end: q.end / SPEED }));
    t.marks = t.marks.map(m => ({ ...m, t: m.t / SPEED }));
    for (let i = 0; i + 1 < t.cues.length; i++) t.cues[i].end = Math.min(t.cues[i].end, t.cues[i + 1].start);
  }
  const allCues = takes.flatMap(t => t.cues);
  const st = await drawStills(allCues);

  // each recording in its frame, with its captions under it
  const F = 0.2;
  takes.forEach((t, k) => {
    t.framed = path.join(WORK, `framed-${k}.mp4`);
    const inputs = ['-i', t.mp4, '-loop', '1', '-i', st.frame];
    for (const q of t.cues) inputs.push('-loop', '1', '-i', q.png);
    const g = [`[0:v]setpts=PTS/${SPEED},fps=${FPS},scale=${PIC.w}:${PIC.h}:flags=lanczos,setsar=1[rec]`, `[1:v]trim=duration=${t.dur.toFixed(3)},fps=${FPS}[bg]`, `[bg][rec]overlay=${PIC.x}:${PIC.y}[v0]`];
    t.cues.forEach((q, i) => {
      g.push(`[${2 + i}:v]format=rgba,trim=duration=${t.dur.toFixed(3)},fps=${FPS},fade=t=in:st=${q.start.toFixed(2)}:d=${F}:alpha=1,fade=t=out:st=${(q.end - F).toFixed(2)}:d=${F}:alpha=1[c${i}]`);
      g.push(`[v${i}][c${i}]overlay=0:${PIC.y + PIC.h}:enable='between(t,${q.start.toFixed(2)},${q.end.toFixed(2)})'[v${i + 1}]`);
    });
    g.push(`[v${t.cues.length}]format=yuv420p[out]`);
    ff([...inputs, '-filter_complex', g.join(';'), '-map', '[out]', '-t', t.dur.toFixed(3), '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-r', String(FPS), t.framed]);
  });

  // cards → clips, then everything joined with short fades
  const parts = [];
  st.intro.forEach((c, i) => { const o = path.join(WORK, `p-intro${i}.mp4`); stillClip(c.f, c.secs, o); parts.push({ f: o, secs: c.secs, fade: i === 0 ? 0 : 0.35 }); });
  takes.forEach(t => { t.part = parts.length; parts.push({ f: t.framed, secs: t.dur, fade: 0.4 }); });
  const techClips = st.tech.map((c, i) => { const o = path.join(WORK, `p-tech${i}.mp4`); stillClip(c.f, c.secs, o); return o; });
  const tech = path.join(WORK, 'p-tech.mp4');
  fs.writeFileSync(path.join(WORK, 'tech.txt'), techClips.map(f => `file '${f}'`).join('\n'));
  ff(['-f', 'concat', '-safe', '0', '-i', path.join(WORK, 'tech.txt'), '-c', 'copy', tech]);
  parts.push({ f: tech, secs: TECH.secs, fade: 0.4 });
  const outro = path.join(WORK, 'p-outro.mp4'); stillClip(st.outro.f, st.outro.secs, outro); parts.push({ f: outro, secs: st.outro.secs, fade: 0.35 });

  const ins = parts.flatMap(p => ['-i', p.f]);
  const fg = parts.map((p, i) => `[${i}:v]fps=${FPS},format=yuv420p,setsar=1[s${i}]`);
  let acc = 's0', at = parts[0].secs;
  const starts = [0];
  for (let i = 1; i < parts.length; i++) {
    const d = parts[i].fade;
    at -= d; starts.push(at);
    fg.push(`[${acc}][s${i}]xfade=transition=fade:duration=${d}:offset=${at.toFixed(3)}[x${i}]`);
    acc = `x${i}`; at += parts[i].secs;
  }
  const total = at;
  fs.mkdirSync(PUBLIC, { recursive: true }); fs.mkdirSync(DOCS, { recursive: true });
  const mp4 = path.join(PUBLIC, 'clipito-demo.mp4');
  ff([...ins, '-filter_complex', fg.join(';'), '-map', `[${acc}]`, '-t', total.toFixed(3), '-c:v', 'libx264', '-preset', 'slow', '-crf', '23',
    '-tune', 'stillimage', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-r', String(FPS), '-movflags', '+faststart', '-an', mp4]);

  const marks = takes.flatMap(t => t.marks.map(m => ({ step: m.step, t: +(m.t + starts[t.part]).toFixed(1) })));
  const cues = takes.flatMap(t => t.cues.map(q => ({ text: q.text, start: q.start + starts[t.part], end: q.end + starts[t.part] })));
  // poster: the filled contract with «Rellenado. ¿Lo firmas tú…?»
  const poster = path.join(PUBLIC, 'poster.png');
  const filled = marks.find(m => m.step === 'Rellenado').t;
  ff(['-ss', (filled + 2.5).toFixed(2), '-i', mp4, '-frames:v', '1', poster]);
  fs.copyFileSync(poster, path.join(DOCS, 'poster.png'));
  // GIF for the README: from the paste to the filled lines, 960 px, 12 fps
  const gs = marks.find(m => m.step === 'Pegar los datos').t, gd = Math.min(14, filled + 4 - gs);
  const gif = path.join(DOCS, 'clipito-demo.gif');
  const pal = path.join(WORK, 'palette.png');
  ff(['-ss', gs.toFixed(2), '-t', gd.toFixed(2), '-i', mp4, '-vf', 'fps=12,scale=960:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff', pal]);
  ff(['-ss', gs.toFixed(2), '-t', gd.toFixed(2), '-i', mp4, '-i', pal, '-lavfi', 'fps=12,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-loop', '0', gif]);

  fs.writeFileSync(path.join(DOCS, 'steps.json'), JSON.stringify({ duration: +total.toFixed(2), gif: { start: +gs.toFixed(2), length: +gd.toFixed(2) }, steps: marks,
    captions: cues.map(q => ({ text: q.text, start: +q.start.toFixed(2), end: +q.end.toFixed(2) })) }, null, 1));
  for (const f of [mp4, poster, gif]) console.log(path.relative(ROOT, f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB');
  console.log('duration', total.toFixed(1), 's');
}

// ---------- run ----------
if (!flags.has('--compose-only')) {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  const server = LIVE ? null : await startServer();
  const d = await open(VIEW);
  const errors = [];
  if (!LIVE) await serve(d.ctx);
  d.page.on('pageerror', e => errors.push(e.message));
  const s = await open(VIEW); // who signs: another browser, nothing of the sender's in it
  if (!LIVE) await serve(s.ctx);
  s.page.on('pageerror', e => errors.push(e.message));
  const takes = [];
  const take = (name, raw) => { const meta = encodeFrames(raw, path.join(WORK, name + '.mp4')); takes.push({ mp4: path.join(WORK, name + '.mp4'), cues: meta.cues, marks: meta.marks }); };
  try {
    const href = await takeSender(d, path.join(WORK, 'raw-a'));
    take('a', path.join(WORK, 'raw-a'));
    await takeSigner(s, href, path.join(WORK, 'raw-b'));
    take('b', path.join(WORK, 'raw-b'));
    await d.page.bringToFront();
    await takeFinish(d, path.join(WORK, 'raw-c'));
    take('c', path.join(WORK, 'raw-c'));
    fs.writeFileSync(path.join(WORK, 'takes.json'), JSON.stringify(takes));
  } catch (e) {
    await d.page.screenshot({ path: path.join(WORK, 'error-a.png') }).catch(() => {});
    await s.page.screenshot({ path: path.join(WORK, 'error-b.png') }).catch(() => {});
    throw e;
  } finally {
    await d.browser.close(); await s.browser.close();
    if (server) stopServer(server);
    if (fake.unknown.length) console.warn('unknown API calls:', fake.unknown);
    if (errors.length) console.warn('page errors:', errors);
  }
}
await compose();
