// Records the public demo video of Clipito Lite, headless.
//
//   cd e2e && npm ci && node demo/record-demo.mjs            build, record, compose (everything against a local build and a fake API)
//   node demo/record-demo.mjs --no-build                     reuse web/dist
//   node demo/record-demo.mjs --compose-only                 compose again from the last takes
//   DEMO_URL=https://lite.clipito.app node demo/record-demo.mjs   record the live app (real API; sends a real link); the certificate take stays local
//
// The video (1920×1080, about 1:50): the logo, two cards with the problem, a real screen recording of the app framed on the deck's
// background (open a PDF, the chat asks the side, pasted details fill the lines, the date, sign, send a link, who signs opens it in
// another browser and signs, the news, Descargar, the + tools, then a firma digital with a test certificate and Descargar with Firma
// digital ticked) with plain Spanish subtitles, and the tech cards. The camera moves in on the part being used (r.zoom) and the waits
// on the network are cut (r.pause / r.resume).
// Outputs: web/public/demo/clipito-demo.mp4 and poster.png (served at lite.clipito.app/demo/), docs/demo/clipito-demo.gif,
// poster.png and steps.json (the time of each step).
// The firma digital take always runs on a local build (`vite preview` on localhost) with a fake API, a test time-stamping authority
// and a throwaway certificate made by web/src/test-support/test-certificate.js; no real certificate or password is ever typed.
// Only fictitious details are typed.
//
// The chat changes often. Its steps are in takeSender(), takeSigner(), takeFinish() and takeCertificate() below, each found by its
// visible text (chips, «Pégalo…», «Rellenado.», «Firmado.»): when a line changes, change it there. Captions are r.cue(...); the
// cards are in drawStills().
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createSignRequests } from '../fixtures/fake-api.js';
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { open, encodeFrames, signaturePath, FPS } from './recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DOCS = path.join(ROOT, 'docs', 'demo');
const PUBLIC = path.join(ROOT, 'web', 'public', 'demo');
const WORK = path.join(os.tmpdir(), 'clipito-demo-work');
const PORT = Number(process.env.DEMO_PORT) || 4823;
const LIVE = Boolean(process.env.DEMO_URL);
const LOCAL = `http://localhost:${PORT}`;
const ORIGIN = LIVE ? new URL(process.env.DEMO_URL).origin : LOCAL;
const CONTRACT = path.join(ROOT, 'docs', 'samples', 'funny', 'alquiler-trastero-gnomos.pdf');
const LOGO = path.join(HERE, 'logo.png'); // the app's logo (web/landing/logo.png) at 256 px
const CONSENT = 'Acepto firmar este documento de forma electrónica';
const SIDE = /^arrendatario$/i;
// Fictitious details, pasted the way people have them: in one go, out of order, with words around them.
const PASTE = 'Lucía Gómez Pardo, DNI 48392716A. Vivo en Calle Mayor 3 2ºB, 28013 Madrid. lucia.gomez@ejemplo.es, tel 612 345 678, cuenta ES91 2100 0418 4502 0005 1332';
const MISSING = { IBAN: 'ES91 2100 0418 4502 0005 1332', DNI: '48392716A', direcci: 'Calle Mayor 3 2ºB, 28013 Madrid', correo: 'lucia.gomez@ejemplo.es', tel: '612 345 678', nombre: 'Lucía Gómez Pardo' };
const SIGNER = 'Andrés Soto'; // the other party (fictitious)
const STAMP = 'Estudio Gómez, S.L.';
// A throwaway test certificate (self-made chain «Raiz de prueba» › «Intermedia de prueba»), never a real one.
const CERT = makeTestCertificate({ cn: 'GOMEZ PARDO LUCIA - 48392716A', chain: 3 });
const TSA = makeTestTsa();

const VIEW = { width: 1280, height: 720, scale: 2 }; // → 2560×1440 frames, so the camera can move in and stay sharp
const W = 1920, H = 1080;
const WIN = { x: 160, y: 40, w: 1600, h: 900, r: 14 };  // the app's window inside the frame; the caption goes below it
const CAP_Y = 1010;
// the deck's colours and type (Inter; 72 px titles, 32 px text)
const BG = '#120f26', INK = '#f1effb', MUTED = '#ada7cf', SURFACE = '#1d1938', ACCENT = '#8a83ff';
const SPEED = 1.45;
const ZMAX = 1.75, MOVE = 0.8; // the camera: the most it moves in, and how long a move takes (s)
const flags = new Set(process.argv.slice(2));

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
const json = (status, body) => ({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });

async function serve(ctx) {
  await ctx.route(url => url.origin !== LOCAL, route => { fake.blocked.push(route.request().url()); return route.abort(); });
  await ctx.route(url => url.origin === LOCAL && (url.pathname.startsWith('/api/') || url.pathname === '/healthz'), async route => {
    const req = route.request();
    const method = req.method();
    const p = new URL(req.url()).pathname;
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (p === '/healthz') return route.fulfill(json(200, { status: 'ok' }));
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    if (p.startsWith('/api/fields/')) return route.fulfill(json(503, { detail: 'sin modelo' }));
    if (p === '/api/timestamp') return route.fulfill(json(200, { token: Buffer.from(TSA.timestamp(Uint8Array.from(Buffer.from(body.hash, 'hex')))).toString('base64') }));
    if (p === '/api/cert-status') return route.fulfill(json(200, { status: 'good', notAfter: '2099-01-01T00:00:00Z' }));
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
    return route.fulfill(json(404, { detail: 'Not Found' }));
  });
}

async function startServer() {
  if (!flags.has('--no-build')) {
    execFileSync('npm', ['--prefix', path.join(ROOT, 'web'), 'run', 'build'], { stdio: 'inherit', env: { ...process.env, VITE_API_URL: LOCAL, VITE_SENTRY_DSN: '' } });
  }
  if (await fetch(LOCAL + '/app/').then(r => r.ok, () => false)) return null; // already served
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: path.join(ROOT, 'web'), stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    if (await fetch(LOCAL + '/app/').then(r => r.ok, () => false)) return server;
    await new Promise(res => setTimeout(res, 250));
  }
  throw new Error('vite preview did not start on ' + LOCAL);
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
// a wait on the app or the network, cut from the film
async function cut(r, fn) { r.pause(); try { return await fn(); } finally { r.resume(); } }
async function say(r, text, { delay = 28 } = {}) {
  await r.type('#askIn', text, { delay });
  await r.wait(250);
  await r.click('.go', { after: 300 });
}
const boxOf = async loc => loc.boundingBox().catch(() => null);
const union = boxes => {
  const b = boxes.filter(Boolean);
  if (!b.length) return null;
  const x = Math.min(...b.map(q => q.x)), y = Math.min(...b.map(q => q.y));
  return { x, y, width: Math.max(...b.map(q => q.x + q.width)) - x, height: Math.max(...b.map(q => q.y + q.height)) - y };
};
const chatBox = p => boxOf(p.locator('.askpanel').first());
const dialogBox = p => boxOf(p.getByRole('dialog').first());

// ---------- the takes ----------
// A: the sender, from opening her own PDF to the link sent.
async function takeSender(d, raw) {
  const { r, page: p } = d;
  await p.goto(ORIGIN + '/app/', { waitUntil: 'networkidle' });
  await p.locator('#drop').waitFor();
  await r.wait(600);
  await r.start(raw);
  await r.wait(600);

  r.mark('Abrir un PDF'); r.cue('Abre un PDF de tu ordenador');
  await r.hover('#drop', { settle: 400 });
  await r.chooseFile('#drop', CONTRACT, { after: 200 });
  await cut(r, () => p.locator('#pages .sheet').first().waitFor());
  await r.wait(1200);

  r.mark('Rellenar por mí'); r.cue('«Rellenar por mí» abre el chat');
  await r.click('#main', { after: 300 });
  await cut(r, () => until(p, async () => (await lastLine(p)).length > 0, 30000));
  await r.wait(300);
  r.zoom(await chatBox(p));
  await r.wait(500);
  // the chat asks, one thing at a time: the side (two neutral chips), the details (pasted in one go), what is missing, «¿Lo guardo…?», the date
  let pasted = false, prev = '';
  for (let i = 0; i < 12; i++) {
    const line = await lastLine(p);
    if (await chip(p, /^Guardar$/).isVisible().catch(() => false)) {
      await r.wait(700);
      await r.click(chip(p, /^Guardar$/), { after: 350 });
    } else if (await chip(p, /^Firmar$/).isVisible().catch(() => false)) {
      break;
    } else if (await chip(p, SIDE).isVisible().catch(() => false)) {
      r.cue('Pregunta de qué lado firmas');
      await r.wait(1200);
      await r.click(chip(p, SIDE), { after: 350 });
    } else if (/Pégalo|necesito/i.test(line) && !pasted) {
      r.mark('Pegar los datos'); r.cue('Pega tus datos como los tengas');
      await r.wait(1200);
      await say(r, PASTE, { delay: 12 });
      pasted = true;
    } else if (/fecha/i.test(line) && await chip(p, /^Sí/).isVisible().catch(() => false)) {
      r.cue('Pregunta si pone la fecha de hoy');
      await r.wait(1500);
      await r.click(chip(p, /^Sí/), { after: 350 });
    } else if (/Está bien/.test(await p.locator('.askthread').innerText()) && await chip(p, /^Está bien$/).isVisible().catch(() => false)) {
      await r.click(chip(p, /^Está bien$/), { after: 350 });
    } else {
      const key = Object.keys(MISSING).find(k => new RegExp(k, 'i').test(line));
      if (!key) throw new Error('unexpected question: ' + line);
      r.cue('Lo que falta, lo pregunta');
      await r.wait(900);
      await say(r, MISSING[key]);
    }
    prev = line;
    await cut(r, () => until(p, async () => (await lastLine(p)) !== prev || await chip(p, /^(Firmar|Guardar)$/).isVisible().catch(() => false), 30000));
    await r.wait(400);
  }
  await chip(p, /^Firmar$/).waitFor({ timeout: 20000 });
  r.mark('Rellenado'); r.cue('Cada dato va a su línea');
  const sheet = p.locator('#pages .sheet').first();
  await sheet.locator('.fillspot').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' })).catch(() => {});
  await r.wait(700);
  await r.moveTo(640, 160, { ms: 500 });
  await r.scroll(-60, { ms: 400 });
  await r.wait(300);
  const spots = await Promise.all((await sheet.locator('.fillspot').all()).slice(0, 6).map(s => boxOf(s)));
  const fields = union(spots.filter(b => b && b.y > 30 && b.y < 330));
  if (fields) r.zoom({ x: fields.x - 70, y: fields.y - 10, width: fields.width + 90, height: fields.height + 20 }, { pad: 1.25 });
  await r.wait(500);
  for (const b of spots.slice(0, 6).filter(q => q && q.y > 60 && q.y < 300).filter((q, i) => i % 2 === 0)) {
    await r.moveTo(b.x + b.width + 18, b.y + b.height / 2 + 10, { ms: 380 }); await r.wait(200);
  }
  await r.wait(500);

  r.mark('Firmar'); r.cue('Te pregunta si lo firmas o lo envías');
  r.zoom(await chatBox(p));
  const lastTurn = () => p.locator('#convoList > .convo-turn').last();
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 900 });
  await r.click(chip(p, /^Firmar$/), { after: 600 });
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  r.cue('Firma con el ratón');
  await r.wait(300);
  r.zoom(await dialogBox(p));
  await r.wait(700);
  const pad = await r.box(dlg.locator('canvas').first());
  const inset = { x: pad.x + pad.width * 0.06, y: pad.y + pad.height * 0.1, width: pad.width * 0.88, height: pad.height * 0.8 };
  await r.moveTo(inset.x + 10, inset.y + inset.height * 0.8, { ms: 500 });
  await r.draw(signaturePath(inset), { ms: 1800 });
  await r.wait(400);
  await r.click(dlg.getByRole('button', { name: 'Firmar', exact: true }), { after: 300 });
  await dlg.waitFor({ state: 'hidden' });
  r.cue('La firma va a su línea');
  await p.locator('#pages .pl-sig').first().waitFor({ timeout: 10000 });
  r.zoom(null);
  await r.wait(500);
  // the chat covers the lower half of the page: bring the signature above it
  await p.locator('#pages .pl-sig').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await r.wait(700);
  await r.moveTo(640, 200, { ms: 450 });
  await r.scroll(-110, { ms: 450 });
  await r.wait(400);
  const sig = await boxOf(p.locator('#pages .pl-sig').first());
  if (sig) {
    r.zoom({ x: sig.x - 220, y: sig.y - 60, width: sig.width + 300, height: sig.height + 100 });
    await r.moveTo(sig.x + sig.width + 60, sig.y + sig.height + 30);
  }
  await r.wait(1300);

  r.mark('Enviar'); r.cue('Envía un enlace a quien tiene que firmar');
  await until(p, async () => /descargas o lo envías/.test(await lastLine(p)) && await chip(p, /^Enviar$/).isVisible());
  r.zoom(await chatBox(p));
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 900 });
  await r.click(chip(p, /^Enviar$/), { after: 500 });
  await dlg.waitFor();
  r.zoom(await dialogBox(p));
  await r.wait(600);
  await r.type(dlg.getByLabel('Quién firma'), SIGNER, { delay: 45 });
  await r.wait(300);
  await r.click(dlg.getByRole('button', { name: 'Copiar enlace' }), { after: 200 });
  // the link goes to the clipboard; the window closes and the chat says «Enlace para … copiado. Cuando lo firme, lo verás aquí.»
  const link = dlg.getByLabel('Enlace para firmar');
  await cut(r, () => until(p, async () => /copiado/i.test(await lastLine(p)) || await link.isVisible().catch(() => false), 120000));
  let href = await link.isVisible().catch(() => false) ? await link.inputValue() : '';
  if (!href) href = await p.evaluate(() => navigator.clipboard.readText());
  if (!LIVE) fake.holdSender = true;
  if (await link.isVisible().catch(() => false)) await r.click(dlg.getByRole('button', { name: /Listo|Cerrar/ }).first(), { after: 400 });
  r.cue('Cuando firme, te avisa aquí');
  r.zoom(await chatBox(p));
  await r.hover(lastTurn(), { dx: 0.3, dy: 0.3, settle: 1700 });
  r.cueEnd();
  await r.stop();
  return href;
}

// B: who signs, in another browser: the link shows the document with the «Firma aquí» note. (A new tab of the same browser
// would reuse the sender's saved signature, so both lines would carry the same one.)
async function takeSigner(s, href, raw) {
  const { r, page: q } = s;
  await q.bringToFront();
  await q.goto(LIVE ? href : href.replace(/^https?:\/\/[^/]+/, ORIGIN), { waitUntil: 'domcontentloaded' });
  await q.locator('#doc').waitFor({ timeout: 120000 });
  // the page scrolls itself to where he signs; on a slow load it may not have yet
  await q.locator('.signpill').first().waitFor({ state: 'attached', timeout: 120000 });
  await q.waitForTimeout(2500);
  if (!(await q.locator('.signpill:visible').first().isVisible().catch(() => false))) {
    await q.locator('.signpill').first().evaluate(el => el.scrollIntoView({ block: 'center' }));
    await q.waitForTimeout(1200);
  }
  await r.start(raw);
  await r.wait(400);
  r.mark('Quien firma'); r.cue('Quien firma abre el enlace, sin cuenta');
  await r.wait(900);
  const dlg = q.getByRole('dialog');
  const pill = q.locator('.signpill:visible').first();
  const pb = await boxOf(pill);
  if (pb) r.zoom({ x: pb.x - 120, y: pb.y - 80, width: pb.width + 420, height: pb.height + 160 });
  await r.wait(1100);
  await r.click(pb ? pill : q.locator('#main'), { after: 500 });
  await dlg.waitFor();
  r.zoom(await dialogBox(q));
  await r.wait(400);
  const write = dlg.getByRole('button', { name: 'Escribir', exact: true });
  if (await write.isVisible().catch(() => false)) {
    // his own signature, typed, so the two on the page differ
    await r.click(write, { after: 400 });
    await r.type(dlg.getByLabel('Tu nombre', { exact: true }), SIGNER, { delay: 45 });
    await r.wait(600);
    await r.click(dlg.getByRole('button', { name: /^Firmar/ }).last(), { after: 500 });
  } else if (await dlg.locator('canvas').first().isVisible().catch(() => false)) {
    const pad = await r.box(dlg.locator('canvas').first());
    const inset = { x: pad.x + pad.width * 0.08, y: pad.y + pad.height * 0.12, width: pad.width * 0.8, height: pad.height * 0.76 };
    await r.moveTo(inset.x + 10, inset.y + inset.height * 0.8, { ms: 450 });
    await r.draw(signaturePath(inset), { ms: 1700 });
    await r.wait(400);
    await r.click(dlg.getByRole('button', { name: /^Firmar/ }).last(), { after: 500 });
  }
  r.cue('Acepta y firma');
  const consent = dlg.getByRole('checkbox', { name: CONSENT });
  await consent.waitFor({ timeout: 10000 });
  r.zoom(await dialogBox(q));
  await r.wait(500);
  await r.click(consent, { after: 400 });
  await r.click(dlg.getByRole('button', { name: 'Firmar y devolver', exact: true }), { after: 200 });
  await cut(r, () => q.getByText('¡Firmado!').first().waitFor({ timeout: 120000 }));
  await r.wait(1300);
  r.cueEnd();
  await r.stop();
}

// C: back with the sender: the news, Descargar, and the + tools.
async function takeFinish(d, raw) {
  const { r, page: p } = d;
  await r.start(raw);
  await r.wait(300);
  r.mark('Ha firmado'); r.cue('Te avisa cuando ha firmado');
  r.zoom(await chatBox(p));
  await r.moveTo(700, 330, { ms: 600 });
  if (!LIVE) fake.holdSender = false;
  await cut(r, async () => {
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await p.getByText(/ha firmado/).first().waitFor({ timeout: 120000 });
  });
  await r.wait(2000);

  r.mark('Descargar'); r.cue('Descarga el PDF firmado');
  r.zoom(null);
  await r.click(p.locator('#main, #dlBtn').filter({ hasText: 'Descargar' }).locator('visible=true').first(), { after: 500 });
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  await r.wait(700);
  const download = p.waitForEvent('download');
  await r.click(dlg.getByRole('button', { name: 'Descargar', exact: true }), { after: 300 });
  const file = await download;
  const saved = path.join(WORK, 'dl', file.suggestedFilename());
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  await file.saveAs(saved);
  await dlg.waitFor({ state: 'hidden' }).catch(() => {});
  await r.wait(800);

  // the + tools, each tried once on the first page
  r.mark('Más'); r.cue('En + hay más herramientas');
  const close = p.getByRole('button', { name: 'Ocultar conversación' }).first();
  if (await close.isVisible().catch(() => false)) await r.click(close, { after: 400 });
  await p.locator('#pages .sheet').first().evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await r.wait(700);
  const sheet = p.locator('#pages .sheet').first();
  const span = re => sheet.locator('.pdftext span').filter({ hasText: re }).first();
  const sb = await boxOf(sheet);
  await r.click('#fab', { after: 400 });
  const menu = await boxOf(p.locator('#addMenu'));
  if (menu) r.zoom({ x: menu.x - 40, y: menu.y - 20, width: menu.width + 80, height: menu.height + 40 }, { pad: 1.1 });
  await r.wait(500);
  for (const k of ['sig', 'stamp', 'text', 'hl', 'redact']) await r.hover(`#addMenu [data-add="${k}"]`, { settle: 150 });
  await r.wait(200);
  const pick = async k => {
    if (!(await p.locator('#addMenu').isVisible().catch(() => false))) await r.click('#fab', { after: 350 });
    await r.click(`#addMenu [data-add="${k}"]`, { after: 450 });
  };
  const sweep = async (b, ms = 700) => {
    await r.moveTo(b.x - 3, b.y + b.height / 2, { ms: 450 });
    await r.draw([0, 0.25, 0.5, 0.75, 1].map(k => ({ x: b.x - 3 + (b.width + 6) * k, y: b.y + b.height / 2 })), { ms });
  };
  const near = (b, h = 150) => ({ x: sb.x + 40, y: b.y - h / 2 + b.height / 2, width: Math.min(560, sb.width - 80), height: h });

  // Resaltar, in a colour
  r.cue('Resalta, en el color que quieras');
  const hlLine = await boxOf(span(/Uso exclusivo/));
  await pick('hl');
  if (hlLine) r.zoom(near(hlLine, 200));
  const pink = p.locator('.hlcolors button[aria-label="Rosa"]:visible').first();
  if (await pink.isVisible().catch(() => false)) await r.click(pink, { after: 300 });
  if (hlLine) await sweep(hlLine);
  await r.wait(500);
  await p.keyboard.press('Escape');
  await r.wait(300);

  // Tachar: the text under it goes when the PDF is downloaded
  r.cue('Tacha un dato: se borra del PDF');
  const dni = await boxOf(span(/12345678Z/));
  await pick('redact');
  if (dni) { r.zoom(near(dni, 200)); await sweep(dni, 600); }
  await r.wait(600);
  await p.keyboard.press('Escape');
  await r.wait(300);

  // Texto, then a bigger size with A+
  r.cue('Escribe donde quieras, del tamaño que quieras');
  const both = await boxOf(span(/Ambas partes/));
  const left = both ? both.x : sb.x + 62; // the text's left margin; a placed item is centred on the click
  const row = { x: left + 90, y: both ? both.y + 62 : sb.y + 420 };
  r.zoom({ x: left - 30, y: row.y - 90, width: 520, height: 230 });
  await pick('text');
  await r.moveTo(row.x, row.y, { ms: 450 });
  await p.mouse.down(); await r.wait(60); await p.mouse.up();
  await r.wait(400);
  await p.keyboard.type('Llaves entregadas', { delay: 55 });
  await r.wait(300);
  const bigger = p.getByRole('button', { name: 'Texto más grande' }).first();
  if (await bigger.isVisible().catch(() => false)) { await r.click(bigger, { after: 350 }); await r.click(bigger, { after: 500 }); }
  await p.keyboard.press('Escape');
  await r.wait(200);
  await p.keyboard.press('Escape');
  await r.wait(300);

  // Fecha and Marca
  r.cue('La fecha de hoy y una marca, con un clic');
  const at = async (k, x, y) => {
    await pick(k);
    await r.moveTo(x, y, { ms: 450 });
    await p.mouse.down(); await r.wait(60); await p.mouse.up();
    await r.wait(500);
    await p.keyboard.press('Escape');
    await r.wait(250);
  };
  r.zoom({ x: left - 30, y: row.y - 40, width: 520, height: 230 });
  await at('date', left + 90, row.y + 60);
  await at('check', left + 10, row.y + 110);
  await r.wait(500);

  // Sello de empresa
  r.cue('Y el sello de tu empresa');
  await pick('stamp');
  await dlg.waitFor();
  r.zoom(await dialogBox(p));
  await r.wait(300);
  await r.type(dlg.getByLabel('Nombre de la empresa'), STAMP, { delay: 28 });
  await r.wait(400);
  await r.click(dlg.getByRole('button', { name: 'Colocar sello' }), { after: 400 });
  await dlg.waitFor({ state: 'hidden' }).catch(() => {});
  if (await p.evaluate(() => document.body.classList.contains('placing'))) {
    await r.moveTo(row.x + 330, row.y + 70, { ms: 500 });
    await p.mouse.down(); await r.wait(60); await p.mouse.up();
    await r.wait(400);
  }
  await p.keyboard.press('Escape');
  r.zoom({ x: sb.x + 20, y: (hlLine?.y ?? row.y - 300) - 40, width: sb.width - 40, height: row.y + 170 - (hlLine?.y ?? row.y - 300) });
  await r.moveTo(sb.x + sb.width - 30, row.y + 200, { ms: 600 });
  await r.wait(1700);
  r.cueEnd();
  await r.stop();
  return saved;
}

// D: firma digital, on a local build (a test certificate and its password are typed only there), on the PDF downloaded in C.
async function takeCertificate(c, pdf, raw) {
  const { r, page: p } = c;
  const p12 = path.join(WORK, 'lucia-prueba.p12');
  fs.writeFileSync(p12, Buffer.from(CERT.bytes));
  await p.goto(LOCAL + '/app/', { waitUntil: 'networkidle' });
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#drop')]);
  await fc.setFiles(pdf);
  await p.locator('#pages .sheet').nth(2).waitFor();
  await p.waitForTimeout(1500);
  await r.start(raw);
  await r.wait(500);
  r.mark('Firma digital'); r.cue('Firma digital con tu certificado');
  // to the last page, where the two signatures are
  await r.click(p.locator('.thumb').nth(2), { after: 900 });
  await p.locator('#pages .sheet').nth(2).evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  await r.wait(700);
  await r.click('#fab', { after: 400 });
  const menu = await boxOf(p.locator('#addMenu'));
  if (menu) r.zoom({ x: menu.x - 40, y: menu.y - 20, width: menu.width + 80, height: menu.height + 40 }, { pad: 1.1 });
  await r.wait(400);
  await r.click('#addMenu [data-add="cert"]', { after: 400 });
  r.zoom(null);
  const sigs = await boxOf(p.locator('#pages .sheet').nth(2).locator('.pdftext span').filter({ hasText: /arrendatario/ }).first());
  const sb = await boxOf(p.locator('#pages .sheet').nth(2));
  const spot = sigs && sigs.y > 40 && sigs.y < 560 ? { x: sigs.x + 40, y: sigs.y + 150 } : { x: sb.x + sb.width * 0.62, y: Math.max(sb.y, 60) + 260 };
  await r.moveTo(spot.x, spot.y, { ms: 700 });
  await r.wait(300);
  await p.mouse.down(); await r.wait(60); await p.mouse.up();
  const dlg = p.getByRole('dialog');
  await dlg.waitFor();
  r.zoom(await dialogBox(p));
  await r.wait(700);
  r.cue('Eliges el archivo .p12 y pones su contraseña');
  await r.chooseFile(dlg.getByText('Elige tu certificado'), p12, { after: 600 });
  await r.type(dlg.getByLabel('Contraseña del certificado'), CERT.password, { delay: 40 });
  await r.wait(400);
  await r.click(dlg.getByRole('button', { name: 'Firmar', exact: true }), { after: 200 });
  await cut(r, () => dlg.waitFor({ state: 'hidden', timeout: 20000 }));
  const stamp = p.locator('#pages .pl-cert').first();
  await stamp.waitFor({ timeout: 10000 });
  await r.wait(300);
  r.cue('La firma con certificado queda en la página');
  const st = await boxOf(stamp);
  if (st) r.zoom({ x: st.x - 340, y: st.y - 130, width: st.width + 380, height: st.height + 170 });
  await r.moveTo(st ? st.x + st.width + 40 : 900, st ? st.y + st.height + 30 : 400, { ms: 600 });
  await r.wait(2000);

  r.mark('Descargar con firma digital'); r.cue('Al descargar, «Firma digital» ya va marcada');
  r.zoom(null);
  await r.click(p.getByRole('button', { name: 'Descargar', exact: true }).first(), { after: 400 });
  await dlg.waitFor();
  const firma = dlg.getByRole('checkbox', { name: /^Firma digital/ });
  await firma.waitFor();
  const fb = await boxOf(firma), db = await dialogBox(p);
  if (fb && db) r.zoom({ x: db.x, y: fb.y - 120, width: db.width, height: db.y + db.height - fb.y + 130 });
  await r.wait(900);
  // the take ends on the ticked option. (Pressing Descargar here signs once more at the chosen side's line.)
  if (fb) await r.moveTo(fb.x + 330, fb.y + fb.height + 26, { ms: 600 }); // beside the ticked box, not over it
  await r.wait(2000);
  r.cueEnd();
  await r.stop();
}

// ---------- composition ----------
const ff = args => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const probeDuration = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
const fontFile = w => path.join(ROOT, 'web', 'node_modules', '@fontsource', 'inter', 'files', `inter-latin-${w}-normal.woff2`);
const FONT_CSS = [400, 500, 600].map(w => `@font-face{font-family:I;font-weight:${w};src:url("file://${fontFile(w)}")}`).join('');

async function drawStills() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const css = `${FONT_CSS}html,body{margin:0;background:${BG}}*{box-sizing:border-box}body{font-family:I,system-ui;color:${INK}}
    .s{width:${W}px;height:${H}px;background:${BG};padding:128px;display:flex;flex-direction:column}
    .h{font-weight:600;font-size:72px;letter-spacing:-2.4px;line-height:1.08;margin:0}.lead{font-size:32px;line-height:1.35;color:${MUTED};margin:0}`;
  const shot = async (file, body) => {
    fs.writeFileSync(path.join(WORK, 'still.html'), `<!doctype html><meta charset="utf-8"><style>${css}</style>${body}`);
    await page.goto('file://' + path.join(WORK, 'still.html'));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: file });
  };
  const card = (big, small) => `<div class="s" style="justify-content:center;gap:24px"><p class="h">${big}</p><p class="lead">${small}</p></div>`;
  const stills = { intro: [], tech: [] };
  stills.logo = { f: path.join(WORK, 'logo.png'), secs: 1.8 };
  await shot(stills.logo.f, `<div class="s" style="align-items:center;justify-content:center"><div style="display:flex;align-items:center;gap:30px">
    <img src="file://${LOGO}" width="112" height="88" alt=""><span style="font-weight:600;font-size:80px;letter-spacing:-2.6px">Clipito Lite</span></div></div>`);
  for (const [i, c] of INTRO.entries()) { const f = path.join(WORK, `intro${i}.png`); await shot(f, card(c.big, c.small)); stills.intro.push({ f, secs: c.secs }); }
  // tech: the cards show one after another (one still per step)
  for (let k = 1; k <= TECH.cards.length; k++) {
    const f = path.join(WORK, `tech${k}.png`);
    await shot(f, `<div class="s" style="gap:64px"><p class="h">${TECH.title}</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:24px">
      ${TECH.cards.map(([h, t], j) => `<div style="background:${SURFACE};border-radius:20px;padding:40px 44px;min-height:220px;opacity:${j < k ? 1 : 0}">
        <div style="font-weight:500;font-size:24px;color:${ACCENT}">${h}</div>
        <div style="font-size:32px;line-height:1.35;margin-top:16px">${t}</div></div>`).join('')}
      </div></div>`);
    stills.tech.push({ f, secs: k < TECH.cards.length ? 1.1 : TECH.secs - 1.1 * (TECH.cards.length - 1) });
  }
  stills.outro = { f: path.join(WORK, 'outro.png'), secs: OUTRO.secs };
  await shot(stills.outro.f, card(OUTRO.big, OUTRO.small));
  await browser.close();
  return stills;
}

// A still shown for secs, as a clip.
const stillClip = (png, secs, out) => ff(['-loop', '1', '-framerate', String(FPS), '-t', secs.toFixed(3), '-i', png, '-vf', 'format=yuv420p,setsar=1',
  '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-r', String(FPS), out]);

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeIO = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
// The camera of a take: where it looks at time t (s of the film), as a centre and a zoom, in CSS px of the window.
function camera(zooms, view) {
  const { width: VW, height: VH } = view;
  const fit = s => { const z = clamp(s.z, 1, ZMAX), hw = VW / 2 / z, hh = VH / 2 / z; return { z, cx: clamp(s.cx, hw, VW - hw), cy: clamp(s.cy, hh, VH - hh) }; };
  const target = q => {
    if (!q.box) return { cx: VW / 2, cy: VH / 2, z: 1 };
    const pad = q.pad ?? 1.3;
    return fit({ z: q.z ?? Math.min(VW / (q.box.width * pad), VH / (q.box.height * pad)), cx: q.box.x + q.box.width / 2, cy: q.box.y + q.box.height / 2 });
  };
  const segs = [];
  const at = t => {
    const s = segs.filter(g => g.t <= t).at(-1);
    if (!s) return { cx: VW / 2, cy: VH / 2, z: 1 };
    const k = easeIO(clamp((t - s.t) / MOVE, 0, 1));
    return fit({ z: Math.exp(Math.log(s.from.z) + (Math.log(s.to.z) - Math.log(s.from.z)) * k), cx: s.from.cx + (s.to.cx - s.from.cx) * k, cy: s.from.cy + (s.to.cy - s.from.cy) * k });
  };
  for (const q of [...zooms].sort((a, b) => a.t - b.t)) segs.push({ t: q.t, from: at(q.t), to: target(q) });
  return at;
}

// Each take in its window on the deck's background, with the camera moves and the captions, drawn frame by frame in a canvas.
async function frameTakes(takes) {
  const browser = await chromium.launch({ headless: true, args: ['--allow-file-access-from-files'] });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const html = path.join(WORK, 'compose.html');
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${FONT_CSS}html,body{margin:0}</style><canvas id="c" width="${W}" height="${H}"></canvas>`);
  await page.goto('file://' + html);
  await page.evaluate(async ({ W, H, WIN, BG }) => {
    await document.fonts.load('500 36px I');
    // the background and the window's shadow, drawn once
    const bg = document.createElement('canvas'); bg.width = W; bg.height = H;
    const g = bg.getContext('2d');
    g.fillStyle = BG; g.fillRect(0, 0, W, H);
    g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 70; g.shadowOffsetY = 28;
    g.beginPath(); g.roundRect(WIN.x, WIN.y, WIN.w, WIN.h, WIN.r); g.fillStyle = '#0b0b0e'; g.fill(); g.restore();
    window.__bg = bg;
  }, { W, H, WIN, BG });
  for (const [k, t] of takes.entries()) {
    const src = path.join(WORK, `src-${k}`), out = path.join(WORK, `co-${k}`);
    for (const d of [src, out]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
    ff(['-i', t.mp4, '-vf', `setpts=PTS/${SPEED},fps=${FPS}`, '-q:v', '2', path.join(src, '%05d.jpg')]);
    const files = fs.readdirSync(src).filter(f => f.endsWith('.jpg')).sort();
    const cam = camera(t.zooms, t.view);
    const scale = t.size[0] / t.view.width;
    const frames = files.map((f, i) => {
      const time = i / FPS;
      const c = cam(time);
      const sw = t.view.width / c.z, sh = t.view.height / c.z;
      const q = t.cues.find(x => time >= x.start && time < x.end);
      const alpha = q ? Math.min(1, (time - q.start) / 0.2, (q.end - time) / 0.2) : 0;
      return { src: 'file://' + path.join(src, f), rect: [(c.cx - sw / 2) * scale, (c.cy - sh / 2) * scale, sw * scale, sh * scale], cap: q?.text ?? '', alpha };
    });
    for (let i = 0; i < frames.length; i += 12) {
      const urls = await page.evaluate(async ({ batch, WIN, INK, CAP_Y }) => {
        const c = document.getElementById('c'), g = c.getContext('2d');
        const res = [];
        for (const fr of batch) {
          const img = new Image(); img.src = fr.src; await img.decode();
          g.drawImage(window.__bg, 0, 0);
          g.save(); g.beginPath(); g.roundRect(WIN.x, WIN.y, WIN.w, WIN.h, WIN.r); g.clip();
          g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
          g.drawImage(img, ...fr.rect, WIN.x, WIN.y, WIN.w, WIN.h);
          g.restore();
          g.beginPath(); g.roundRect(WIN.x + 0.5, WIN.y + 0.5, WIN.w - 1, WIN.h - 1, WIN.r); g.strokeStyle = 'rgba(255,255,255,.09)'; g.lineWidth = 1; g.stroke();
          if (fr.cap && fr.alpha > 0) {
            g.globalAlpha = fr.alpha; g.fillStyle = INK; g.font = '500 36px I'; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(fr.cap, c.width / 2, CAP_Y); g.globalAlpha = 1;
          }
          res.push(c.toDataURL('image/jpeg', 0.94));
        }
        return res;
      }, { batch: frames.slice(i, i + 12), WIN, INK, CAP_Y });
      urls.forEach((u, j) => fs.writeFileSync(path.join(out, `${String(i + j).padStart(5, '0')}.jpg`), Buffer.from(u.split(',')[1], 'base64')));
    }
    t.framed = path.join(WORK, `framed-${k}.mp4`);
    t.dur = files.length / FPS;
    ff(['-framerate', String(FPS), '-i', path.join(out, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', '-r', String(FPS), t.framed]);
    fs.rmSync(src, { recursive: true, force: true });
  }
  await browser.close();
}

async function compose() {
  const takes = JSON.parse(fs.readFileSync(path.join(WORK, 'takes.json'), 'utf8'));
  for (const t of takes) {
    // the takes play a little faster than they were filmed, so the video stays short
    t.cues = t.cues.map(q => ({ ...q, start: q.start / SPEED, end: q.end / SPEED }));
    t.marks = t.marks.map(m => ({ ...m, t: m.t / SPEED }));
    t.zooms = (t.zooms || []).map(z => ({ ...z, t: z.t / SPEED }));
    for (let i = 0; i + 1 < t.cues.length; i++) t.cues[i].end = Math.min(t.cues[i].end, t.cues[i + 1].start);
  }
  const st = await drawStills();
  await frameTakes(takes);

  // cards → clips, then everything joined with short fades
  const parts = [];
  const logo = path.join(WORK, 'p-logo.mp4'); stillClip(st.logo.f, st.logo.secs, logo); parts.push({ f: logo, secs: st.logo.secs, fade: 0 });
  st.intro.forEach((c, i) => { const o = path.join(WORK, `p-intro${i}.mp4`); stillClip(c.f, c.secs, o); parts.push({ f: o, secs: c.secs, fade: 0.4 }); });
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
  // the logo fades in from the background
  fg.push(`[${acc}]fade=t=in:st=0:d=0.5:color=${BG}[final]`);
  const total = at;
  fs.mkdirSync(PUBLIC, { recursive: true }); fs.mkdirSync(DOCS, { recursive: true });
  const mp4 = path.join(PUBLIC, 'clipito-demo.mp4');
  ff([...ins, '-filter_complex', fg.join(';'), '-map', '[final]', '-t', total.toFixed(3), '-c:v', 'libx264', '-preset', 'slow', '-crf', '23',
    '-tune', 'stillimage', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-r', String(FPS), '-movflags', '+faststart', '-an', mp4]);

  const marks = takes.flatMap(t => t.marks.map(m => ({ step: m.step, t: +(m.t + starts[t.part]).toFixed(1) })));
  const cues = takes.flatMap(t => t.cues.map(q => ({ text: q.text, start: q.start + starts[t.part], end: q.end + starts[t.part] })));
  // poster: the filled contract
  const poster = path.join(PUBLIC, 'poster.png');
  const filled = marks.find(m => m.step === 'Rellenado').t;
  ff(['-ss', (filled + 2.2).toFixed(2), '-i', mp4, '-frames:v', '1', poster]);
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
if (flags.has('--retake-d')) {
  // record the firma digital take again, keeping the takes A–C of the last run
  const { takes, signed } = JSON.parse(fs.readFileSync(path.join(WORK, 'takes-abc.json'), 'utf8'));
  const server = await startServer();
  const c = await open(VIEW);
  await serve(c.ctx);
  try {
    await takeCertificate(c, signed, path.join(WORK, 'raw-d'));
    const meta = encodeFrames(path.join(WORK, 'raw-d'), path.join(WORK, 'd.mp4'));
    takes.push({ mp4: path.join(WORK, 'd.mp4'), cues: meta.cues, marks: meta.marks, zooms: meta.zooms, view: meta.view, size: meta.size });
    fs.writeFileSync(path.join(WORK, 'takes.json'), JSON.stringify(takes));
  } catch (e) {
    await c.page.screenshot({ path: path.join(WORK, 'error-d.png') }).catch(() => {});
    throw e;
  } finally {
    await c.browser.close();
    if (server) stopServer(server);
  }
} else if (!flags.has('--compose-only')) {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  const server = await startServer();
  const errors = [];
  const takes = [];
  const take = (name, raw) => { const meta = encodeFrames(raw, path.join(WORK, name + '.mp4')); takes.push({ mp4: path.join(WORK, name + '.mp4'), cues: meta.cues, marks: meta.marks, zooms: meta.zooms, view: meta.view, size: meta.size }); };
  const d = await open(VIEW);
  if (!LIVE) await serve(d.ctx);
  d.page.on('pageerror', e => errors.push(e.message));
  let s = null, c = null;
  try {
    const href = await takeSender(d, path.join(WORK, 'raw-a'));
    take('a', path.join(WORK, 'raw-a'));
    s = await open(VIEW); // who signs: another browser, nothing of the sender's in it
    if (!LIVE) await serve(s.ctx);
    s.page.on('pageerror', e => errors.push(e.message));
    await takeSigner(s, href, path.join(WORK, 'raw-b'));
    take('b', path.join(WORK, 'raw-b'));
    await s.browser.close(); s = null;
    await d.page.bringToFront();
    const signed = await takeFinish(d, path.join(WORK, 'raw-c'));
    take('c', path.join(WORK, 'raw-c'));
    fs.writeFileSync(path.join(WORK, 'takes-abc.json'), JSON.stringify({ takes, signed }));
    await d.browser.close();
    c = await open(VIEW); // the certificate: always the local build
    await serve(c.ctx);
    c.page.on('pageerror', e => errors.push(e.message));
    await takeCertificate(c, signed, path.join(WORK, 'raw-d'));
    take('d', path.join(WORK, 'raw-d'));
    fs.writeFileSync(path.join(WORK, 'takes.json'), JSON.stringify(takes));
  } catch (e) {
    for (const [n, x] of [['a', d], ['b', s], ['d', c]]) if (x) await x.page.screenshot({ path: path.join(WORK, `error-${n}.png`) }).catch(() => {});
    throw e;
  } finally {
    for (const x of [d, s, c]) if (x) await x.browser.close().catch(() => {});
    if (server) stopServer(server);
    if (fake.unknown.length) console.warn('unknown API calls:', fake.unknown);
    if (errors.length) console.warn('page errors:', errors);
  }
}
await compose();
