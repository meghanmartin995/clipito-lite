// Records the README demo of Clipito Lite against a local build, headless, with a fake API.
//
//   cd e2e && npm ci && node demo/record-demo.mjs            build, record, compose
//   node demo/record-demo.mjs --no-build                     reuse web/dist
//   node demo/record-demo.mjs --compose-only                 compose again from the last takes
//
// Outputs: docs/demo/clipito-demo.mp4, clipito-demo.gif, poster.png (and steps.json with the time of each step).
// Nothing leaves this machine: the app is `vite preview` on localhost, every /api/* call is answered by the
// e2e fake (fixtures/fake-api.js) and the ask box by the real answers in ask-answers.json; any other request is
// aborted. Only the e2e fixture's fictitious details are typed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createSignRequests } from '../fixtures/fake-api.js';
import { DETAILS } from '../fixtures/app.js';
import { open, encodeFrames, signaturePath, DESKTOP, PHONE, FPS } from './recorder.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT = path.join(ROOT, 'docs', 'demo');
const WORK = path.join(os.tmpdir(), 'clipito-demo-work');
const PORT = Number(process.env.DEMO_PORT) || 4317;
const ORIGIN = `http://localhost:${PORT}`;
const SAMPLES = path.join(ROOT, 'docs', 'samples', 'funny');
const CONTRACT = path.join(SAMPLES, 'alquiler-trastero-gnomos.pdf');
const TRIP = path.join(SAMPLES, 'autorizacion-excursion-jamon.pdf');
const SIGNER = 'Remedios Ordóñez Gil';
const ORDER = 'rellénalo, fírmalo y pon la fecha';
const QUESTION = '¿Cuánto cuesta el trastero?';
const ANSWERS = JSON.parse(fs.readFileSync(path.join(HERE, 'ask-answers.json'), 'utf8'));
// Laura's DNI is 00000000T (a valid check letter), not the fixture's 12345678Z: the contract already gives that
// one to Remedios, the landlord, which would read as a mistake on screen and could flip the signing side.
const ME = { name: DETAILS.Nombre, dni: '00000000T', address: DETAILS.Domicilio, email: DETAILS.Correo, phone: DETAILS.Teléfono, iban: DETAILS.IBAN };

const flags = new Set(process.argv.slice(2));
const XFADE = 0.5;   // cross-fade between the desktop and the phone takes
const BAND = 120;    // caption band under the 1920×1080 picture

// ---------- local server and fake API ----------
const SIGN = '/api/sign-requests';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS' };
const store = createSignRequests();
const fake = { holdSender: false, unknown: [], blocked: [] };

async function serve(ctx) {
  // anything not on the local origin is refused (fonts and scripts are bundled)
  await ctx.route(url => url.origin !== ORIGIN, route => { fake.blocked.push(route.request().url()); return route.abort(); });
  await ctx.route(url => url.origin === ORIGIN && (url.pathname.startsWith('/api/') || url.pathname === '/healthz'), async route => {
    const req = route.request();
    const method = req.method();
    const p = new URL(req.url()).pathname;
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (p === '/healthz') return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: '{"status":"ok"}' });
    let body = null;
    try { body = req.postDataJSON(); } catch { body = null; }
    if (method === 'POST' && p === '/api/ask') {
      const reply = ANSWERS[body?.request];
      if (!reply) { fake.unknown.push(`ask «${body?.request}»`); return route.fulfill({ status: 503, headers: CORS, body: '' }); }
      await new Promise(res => setTimeout(res, 900)); // about the API's answer time
      return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(reply) });
    }
    if (p.startsWith(SIGN)) {
      // While held, the sender still sees «waiting», so the news arrives on camera after the phone take.
      const token = req.headers()['x-sign-token'];
      const item = fake.holdSender && p.startsWith(SIGN + '/sender') ? store.requests.find(r => r.senderToken === token) : null;
      const saved = item && { status: item.status, answeredAt: item.answeredAt, record: item.record };
      if (item) Object.assign(item, { status: 'waiting', answeredAt: null, record: null });
      const res = store.handle(method, p, req.headers(), body);
      if (item) Object.assign(item, saved);
      if (method === 'POST' && p === SIGN + '/signer/sign') realRecord(store.requests.find(r => r.signerToken === token));
      if (res) return route.fulfill(res);
    }
    fake.unknown.push(`${method} ${p}`);
    return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"detail":"Not Found"}' });
  });
}

// The e2e fake keeps short made-up hashes and no time stamp; the real API gives SHA-256 of both PDFs and an
// RFC 3161 stamp from its default authority (api/timestamp/wiring.py), so the record page is shown as it really looks.
function realRecord(item) {
  if (!item?.record) return;
  const sha = b64 => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');
  Object.assign(item.record, { document_sha256: sha(item.document), signed_sha256: sha(item.signed),
    timestamp: { token: '', time: item.record.signed_at, authority: 'timestamp.digicert.com' } });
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

// ---------- helpers on the app ----------
const mainText = async p => ((await p.locator('#main').innerText().catch(() => '')) || '').trim();
const dialogGone = p => p.getByRole('dialog').waitFor({ state: 'hidden' });

async function typeDetails(r) {
  const p = r.p;
  await p.getByRole('dialog').waitFor();
  await r.wait(400);
  for (const [k, v] of Object.entries(ME)) {
    const input = p.locator('#d_' + k);
    if (!(await input.count())) continue;
    await r.click(input, { after: 80, settle: 60 });
    await p.keyboard.type(v, { delay: 14 });
    await r.wait(120);
  }
  await r.click('#ds', { after: 300 });
  await dialogGone(p);
}
// The side step of «Firmar por mí» (issue #150): when the details do not decide the side, the app asks
// «¿Firmas como arrendador o como arrendatario?». In this demo the details are filled first, so the DNI sits
// next to «arrendatario» and the app should not ask; if it does, the side is picked here, on camera.
const SIDE = /arrendatario/i;
// It is checked before the signature window and again after it (the question sits at the foot of the page);
// when it shows, it stays on screen for a moment before the pick.
async function chooseSide(r, side, { ms = 5000, otherwise = null } = {}) {
  const p = r.p;
  const choice = p.getByRole('button', { name: side }).or(p.getByRole('radio', { name: side })).first();
  const until = otherwise ? choice.or(otherwise).first() : choice;
  if (!(await until.waitFor({ timeout: ms }).then(() => true, () => false))) return;
  if (!(await choice.isVisible().catch(() => false))) return;
  console.warn('the app asked for the side: picking', side);
  await r.wait(900);
  await r.click(choice, { after: 600 });
}

async function ask(r, text) {
  await r.type('#askIn', text, { delay: 40 });
  await r.wait(200);
  await r.click('.go', { after: 300 });
}
// Answers whatever window a step opens (details, signature) until the step bar is done.
async function followSteps(r) {
  const p = r.p, dlg = p.getByRole('dialog');
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await dlg.isVisible().catch(() => false)) {
      const sign = dlg.getByRole('button', { name: 'Firmar', exact: true });
      if (await sign.isVisible().catch(() => false)) { await r.wait(700); await r.click(sign, { after: 400 }); continue; }
      if (await dlg.locator('#ds').isVisible().catch(() => false)) { await typeDetails(r); continue; }
      throw new Error('unexpected window: ' + (await dlg.innerText()).slice(0, 120));
    }
    if (await p.getByRole('button', { name: 'Deshacer todo' }).isVisible().catch(() => false)) return;
    await r.wait(150);
  }
  throw new Error('the steps did not finish');
}
async function noToastError(p, where) {
  const bad = await p.locator('.toast, [role=alert], [role=status]').evaluateAll(els => els.filter(e => e.offsetParent).map(e => e.innerText.trim()).filter(t => /error|no se pudo|falló|inténtalo/i.test(t)));
  if (bad.length) throw new Error(`error shown at ${where}: ${bad.join(' | ')}`);
}

// ---------- the takes ----------
// A: desktop, from opening the contract to sending it.
async function takeDesktop1(d, raw) {
  const { r, page: p } = d;
  await p.goto(ORIGIN + '/app/', { waitUntil: 'networkidle' });
  await p.getByRole('button', { name: /Abre un documento/ }).waitFor();
  await r.wait(600);
  await r.start(raw);
  await r.wait(600);

  r.mark('1 Abrir el contrato'); r.cue('Abre el contrato del trastero');
  await r.hover('#drop', { settle: 600 });
  await r.chooseFile('#drop', CONTRACT, { after: 200 });
  await p.locator('#pages .sheet').first().waitFor();
  await r.wait(1800);

  r.mark('2 Rellenar por mí'); r.cue('Rellena con tus datos');
  await r.click('#main', { after: 600 });
  await typeDetails(r);
  await r.wait(600);
  await r.moveTo(700, 330); await r.wait(1500);
  await noToastError(p, 'fill');

  r.mark('2 Firmar por mí'); r.cue('Firma en su línea');
  if (!/Firmar por mí/.test(await mainText(p))) throw new Error('main button is ' + await mainText(p));
  await r.click('#main', { after: 700 });
  const dlg = p.getByRole('dialog');
  const signBtn = dlg.getByRole('button', { name: 'Firmar', exact: true });
  await chooseSide(r, SIDE, { otherwise: signBtn });
  await r.click(signBtn, { after: 300 });
  await dialogGone(p);
  await chooseSide(r, SIDE, { ms: 1200 });
  await r.wait(600);
  // go to page 3 and hold the new signature on «Fdo. El arrendatario» in view for about 2 s
  await r.click(p.locator('#rail [aria-label="Página 3"]'), { after: 700 });
  const sig = p.locator('#pages .sheet').nth(2).locator('.pl-sig').first();
  await sig.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await r.wait(600);
  const sb = await sig.boundingBox();
  await r.moveTo(sb.x + sb.width + 90, sb.y + sb.height + 70); // beside it, not over it
  await r.wait(2000);

  r.mark('3 Una frase'); r.cue('Una frase hace los pasos');
  await r.click('.back:visible', { after: 700 });
  await r.chooseFile('#drop', TRIP, { after: 200 });
  await p.locator('#pages .sheet').first().waitFor();
  await r.wait(1200);
  await ask(r, ORDER);
  await followSteps(r);
  await r.wait(1200);
  await noToastError(p, 'order');
  r.cue('Una orden común la planean reglas, sin IA');
  await r.hover(p.locator('.agent').getByText('Reglas', { exact: true }).first(), { settle: 1700 });
  await r.moveTo(760, 420);
  await p.locator('.agent').waitFor({ state: 'detached', timeout: 6000 }); // the finished bar leaves 2.5 s after the pointer
  await r.wait(300);

  r.mark('4 Enviar'); r.cue('Envíalo a quien tiene que firmar');
  await r.click('.back:visible', { after: 450 });
  await r.click(p.locator('[data-open][title="alquiler-trastero-gnomos"]').first(), { after: 300 });
  await p.locator('#pages .sheet').first().waitFor();
  await r.wait(500);
  await r.moveTo(760, 380);
  await r.scroll(-1600, { ms: 600 }); // the contract reopens where it was left; back to the filled details
  await r.wait(350);
  await r.click(p.getByRole('button', { name: 'Enviar', exact: true }).first(), { after: 400 });
  await r.type(dlg.getByLabel('Quién firma'), SIGNER, { delay: 45 });
  await r.click(dlg.getByRole('button', { name: 'Copiar enlace' }), { after: 300 });
  const link = dlg.getByLabel('Enlace para firmar');
  await link.waitFor();
  const href = await link.inputValue();
  fake.holdSender = true;
  await r.wait(1200);
  await r.click(dlg.getByRole('button', { name: /Listo|Cerrar/ }).first(), { after: 500 });
  await r.hover(p.getByRole('button', { name: /^Esperando a/ }), { settle: 1000 });
  r.cueEnd();
  await r.wait(300);
  await r.stop();
  return href;
}

// B: phone, who signs opens the link and signs with a finger.
async function takePhone(m, href, raw) {
  const { r, page: q } = m;
  await q.goto(href.replace(/^https?:\/\/[^/]+/, ORIGIN), { waitUntil: 'networkidle' });
  await q.getByText('te pide que firmes').waitFor();
  await q.waitForTimeout(2500); // the page scrolls itself to where she signs
  await r.start(raw);
  await r.wait(500);
  r.mark('4 Firma en el móvil'); r.cue('La otra persona firma en el móvil, sin cuenta');
  await r.wait(1100);
  const pad = await r.box('#sgPad canvas');
  const inset = { x: pad.x + pad.width * 0.06, y: pad.y + pad.height * 0.08, width: pad.width * 0.88, height: pad.height * 0.84 };
  await r.draw(signaturePath(inset), { ms: 2200 });
  await r.wait(700);
  await r.click(q.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }), { after: 300 });
  await r.click(q.getByRole('button', { name: 'Firmar', exact: true }), { after: 300 });
  await q.getByText('¡Firmado!').waitFor();
  await r.wait(1800);
  r.cueEnd();
  await r.stop();
}

// C: desktop again, the news, the record page, the download and a question.
async function takeDesktop2(d, raw) {
  const { r, page: p } = d;
  await r.start(raw);
  await r.wait(400);
  r.mark('4 Aviso «ha firmado»'); r.cue('Te avisa cuando ha firmado');
  await r.moveTo(700, 330, { ms: 900 });
  fake.holdSender = false;
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // what the tab does when it comes back
  await p.getByText(/ha firmado/).first().waitFor();
  await r.wait(3000);

  r.mark('4 Registro de firma'); r.cue('Al final va el registro de firma');
  const pages = await p.locator('#rail [aria-label^="Página "]').count();
  await r.click(p.locator(`#rail [aria-label="Página ${pages}"]`), { after: 1200 });
  const record = p.locator('#pages .sheet').last();
  const b = await record.boundingBox();
  for (const v of [0.15, 0.25, 0.35]) { await r.moveTo(b.x + b.width * 0.55, Math.min(640, b.y + b.height * v), { ms: 650 }); await r.wait(550); }
  await noToastError(p, 'record');

  r.mark('5 Descargar'); r.cue('Descarga el PDF firmado');
  await r.click(p.getByRole('button', { name: 'Descargar', exact: true }).first(), { after: 800 });
  const dlg = p.getByRole('dialog');
  const download = p.waitForEvent('download');
  await r.click(dlg.getByRole('button', { name: 'Descargar', exact: true }), { after: 300 });
  const file = await download;
  await file.saveAs(path.join(WORK, 'contrato-firmado.pdf'));
  await dialogGone(p).catch(() => {});
  await r.wait(1200);

  r.mark('6 Pregunta'); r.cue('Pregunta y responde con la cita');
  await ask(r, QUESTION);
  await p.locator('#askOut .quotes').waitFor();
  await r.wait(600);
  await r.hover(p.locator('#askOut .quotes button').first(), { settle: 1400 });
  await r.click(p.locator('#askOut .quotes button').first(), { after: 1900 }); // the quote takes you to its page
  await noToastError(p, 'question');
  r.cueEnd();
  await r.wait(600);
  await r.stop();
}

// ---------- composition ----------
const ff = args => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
const probeDuration = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());

// Caption bands, the phone's stage and its rounded mask, drawn by the browser with Inter.
async function drawStills(cues, bg) {
  const font = path.join(ROOT, 'web', 'node_modules', '@fontsource', 'inter', 'files', 'inter-latin-500-normal.woff2');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const html = body => `<!doctype html><meta charset="utf-8"><style>@font-face{font-family:I;src:url("file://${font}")}
    html,body{margin:0;background:transparent}*{box-sizing:border-box}</style>${body}`;
  const shot = async (file, body, w, h, transparent = true) => {
    fs.writeFileSync(path.join(WORK, 'still.html'), html(body));
    await page.setViewportSize({ width: w, height: h });
    await page.goto('file://' + path.join(WORK, 'still.html'));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: file, omitBackground: transparent });
  };
  const band = path.join(WORK, 'band.png');
  await shot(band, `<div style="width:1920px;height:${BAND}px;background:${bg};border-top:1px solid rgba(255,255,255,.07)"></div>`, 1920, BAND, false);
  for (const [i, c] of cues.entries()) {
    c.png = path.join(WORK, `cue${i}.png`);
    await shot(c.png, `<div style="width:1920px;height:${BAND}px;display:flex;align-items:center;justify-content:center">
      <span style="font:500 32px/1 I,system-ui;color:#f4f4f6;letter-spacing:-.005em;padding:14px 26px;border-radius:12px;background:rgba(0,0,0,.45)">${c.text}</span></div>`, 1920, BAND);
  }
  // phone: 780×1688 frames scaled to 470×1017, rounded like a screen, on the app's background
  const mask = path.join(WORK, 'mask.png');
  await shot(mask, '<div style="width:470px;height:1017px;border-radius:44px;background:#fff"></div>', 470, 1017);
  const stage = path.join(WORK, 'stage.png');
  await shot(stage, `<div style="width:1920px;height:1080px;background:${bg};display:flex;align-items:center;justify-content:center">
    <div style="width:482px;height:1029px;border-radius:50px;background:#1c1c20;border:1px solid rgba(255,255,255,.12)"></div></div>`, 1920, 1080, false);
  await browser.close();
  return { band, mask, stage };
}

async function compose() {
  const takes = JSON.parse(fs.readFileSync(path.join(WORK, 'takes.json'), 'utf8'));
  const [a, b, c] = takes.map(t => ({ ...t, dur: probeDuration(t.mp4) }));
  // where each take starts on the final timeline
  a.at = 0; b.at = a.dur - XFADE; c.at = b.at + b.dur - XFADE;
  const total = c.at + c.dur;
  const cues = takes.flatMap((t, i) => t.cues.map(q => ({ ...q, start: q.start + [a, b, c][i].at, end: q.end + [a, b, c][i].at })));
  for (let i = 0; i + 1 < cues.length; i++) cues[i].end = Math.min(cues[i].end, cues[i + 1].start);
  const marks = takes.flatMap((t, i) => t.marks.map(m => ({ step: m.step, t: +(m.t + [a, b, c][i].at).toFixed(1) })));
  const { band, mask, stage } = await drawStills(cues, takes[0].bg);

  const inputs = ['-i', a.mp4, '-i', b.mp4, '-i', c.mp4, '-loop', '1', '-i', stage, '-loop', '1', '-i', mask, '-loop', '1', '-i', band];
  for (const q of cues) inputs.push('-loop', '1', '-i', q.png);
  const F = 0.25; // caption fade
  const g = [
    `[1:v]scale=470:1017:flags=lanczos,format=rgba[ph]`, `[4:v]format=gray,scale=470:1017[mk]`, `[ph][mk]alphamerge[phr]`,
    `[3:v][phr]overlay=(W-w)/2:(H-h)/2:shortest=1,fps=${FPS},format=yuv420p,setsar=1[B]`,
    `[0:v]fps=${FPS},format=yuv420p,setsar=1[A]`, `[2:v]fps=${FPS},format=yuv420p,setsar=1[C]`,
    `[A][B]xfade=transition=fade:duration=${XFADE}:offset=${(b.at).toFixed(3)}[AB]`,
    `[AB][C]xfade=transition=fade:duration=${XFADE}:offset=${(c.at).toFixed(3)}[V]`,
    `[5:v]trim=duration=${total.toFixed(3)},fps=${FPS}[band]`, `[V][band]vstack[v0]`,
  ];
  cues.forEach((q, i) => {
    g.push(`[${6 + i}:v]format=rgba,trim=duration=${total.toFixed(3)},fps=${FPS},fade=t=in:st=${q.start.toFixed(2)}:d=${F}:alpha=1,fade=t=out:st=${(q.end - F).toFixed(2)}:d=${F}:alpha=1[c${i}]`);
    g.push(`[v${i}][c${i}]overlay=0:1080:enable='between(t,${q.start.toFixed(2)},${q.end.toFixed(2)})'[v${i + 1}]`);
  });
  g.push(`[v${cues.length}]scale=out_range=tv,format=yuv420p[out]`);
  fs.mkdirSync(OUT, { recursive: true });
  const mp4 = path.join(OUT, 'clipito-demo.mp4');
  ff([...inputs, '-filter_complex', g.join(';'), '-map', '[out]', '-t', total.toFixed(3), '-c:v', 'libx264', '-preset', 'slow', '-crf', '24',
    '-tune', 'stillimage', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-r', String(FPS), '-movflags', '+faststart', '-an', mp4]);

  // GIF: the one-sentence request, from the open form to the finished steps bar with its «Reglas» label;
  // 960 px wide, 12 fps, its own palette
  const order = marks.find(m => m.step === '3 Una frase').t, rulesCue = cues.find(q => /reglas/.test(q.text));
  const gs = order + 4.2, gd = Math.min(15, rulesCue.start + 3.8 - gs);
  const gif = path.join(OUT, 'clipito-demo.gif');
  const pal = path.join(WORK, 'palette.png');
  ff(['-ss', gs.toFixed(2), '-t', gd.toFixed(2), '-i', mp4, '-vf', 'fps=12,scale=960:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff', pal]);
  ff(['-ss', gs.toFixed(2), '-t', gd.toFixed(2), '-i', mp4, '-i', pal, '-lavfi', 'fps=12,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-loop', '0', gif]);

  // poster: the form after one sentence (filled, signed, dated, with the finished steps bar)
  const poster = path.join(OUT, 'poster.png');
  ff(['-ss', (rulesCue.start + 0.4).toFixed(2), '-i', mp4, '-frames:v', '1', poster]);

  fs.writeFileSync(path.join(OUT, 'steps.json'), JSON.stringify({ duration: +total.toFixed(2), gif: { start: +gs.toFixed(2), length: +gd.toFixed(2) }, steps: marks, captions: cues.map(q => ({ text: q.text, start: +q.start.toFixed(2), end: +q.end.toFixed(2) })) }, null, 1));
  for (const f of [mp4, gif, poster]) console.log(path.relative(ROOT, f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB');
  console.log('duration', total.toFixed(1), 's');
}

// ---------- run ----------
if (!flags.has('--compose-only')) {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  const server = await startServer();
  const d = await open(DESKTOP);
  const m = await open(PHONE, { touch: true });
  const errors = [];
  for (const x of [d, m]) { await serve(x.ctx); x.page.on('pageerror', e => errors.push(e.message)); }
  try {
    const takes = [];
    const href = await takeDesktop1(d, path.join(WORK, 'raw-a'));
    takes.push({ name: 'a', meta: encodeFrames(path.join(WORK, 'raw-a'), path.join(WORK, 'a.mp4')) });
    await takePhone(m, href, path.join(WORK, 'raw-b'));
    takes.push({ name: 'b', meta: encodeFrames(path.join(WORK, 'raw-b'), path.join(WORK, 'b.mp4')) });
    await takeDesktop2(d, path.join(WORK, 'raw-c'));
    takes.push({ name: 'c', meta: encodeFrames(path.join(WORK, 'raw-c'), path.join(WORK, 'c.mp4')) });
    const bg = await d.page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    fs.writeFileSync(path.join(WORK, 'takes.json'), JSON.stringify(takes.map(t => ({ mp4: path.join(WORK, t.name + '.mp4'), cues: t.meta.cues, marks: t.meta.marks, bg }))));
  } catch (e) {
    await d.page.screenshot({ path: path.join(WORK, 'error-desktop.png') }).catch(() => {});
    await m.page.screenshot({ path: path.join(WORK, 'error-phone.png') }).catch(() => {});
    throw e;
  } finally {
    await d.browser.close(); await m.browser.close();
    stopServer(server);
    if (fake.unknown.length) console.warn('unknown API calls:', fake.unknown);
    if (fake.blocked.length) console.warn('blocked requests:', [...new Set(fake.blocked)]);
    if (errors.length) console.warn('page errors:', errors);
  }
}
await compose();
