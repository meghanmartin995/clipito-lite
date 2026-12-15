/* Records the landing's video and screenshots from the real app.
   node landing/scripts/record.mjs [--url https://lite.clipito.app/app/]
   Needs ffmpeg and the Playwright Chromium (npx playwright-core install chromium). Spends one request of the ask box.
   Everything is written to a temporary folder first; web/landing/media/ is replaced only if all of it worked. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const MEDIA = resolve(here, '../media');
const SAMPLE = resolve(here, '../../../docs/samples/funny/alquiler-trastero-gnomos.pdf');
const DEFAULT_URL = 'https://lite.clipito.app/app/';
const VIEW = { width: 1280, height: 800 };
const SHOT = { x: 382, width: 660 }; // CSS px, centred on the page; the files are 2x
const HEIGHT = { fill: 340, sign: 260, ask: 200 };
const MAX_SECONDS = 14.5;
const LIMITS = { video: 6 * 1024 * 1024, image: 500 * 1024 };
const QUESTION = '¿Cuánto dura el contrato?';

const fail = (message) => { console.error(`record:landing: ${message}`); process.exit(1); };
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : undefined; };
const url = arg('--url') || DEFAULT_URL;

const ff = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' });
if (ff.error || ff.status !== 0) fail('ffmpeg is missing. Install it (brew install ffmpeg) and run this again.');
let chromium;
try { ({ chromium } = await import('playwright-core')); } catch { fail('playwright-core is missing. Run npm ci in web/.'); }
if (!existsSync(chromium.executablePath())) fail('the Playwright Chromium is missing. Run: npx playwright-core install chromium');
if (!existsSync(SAMPLE)) fail(`the sample PDF is missing: ${SAMPLE}`);

const work = mkdtempSync(join(tmpdir(), 'clipito-landing-'));
const run = (args) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr.trim()}`);
};
const size = (file) => statSync(file).size;

/* The details and the signature that the app keeps in the browser; a hand-drawn stroke in the app's ink colour. */
const seed = () => {
  const c = document.createElement('canvas'); c.width = 600; c.height = 200;
  const g = c.getContext('2d');
  g.strokeStyle = '#1f2a6b'; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(20, 140);
  g.bezierCurveTo(50, 40, 80, 30, 90, 90); g.bezierCurveTo(95, 150, 120, 60, 150, 70); g.bezierCurveTo(170, 80, 160, 140, 190, 120);
  g.bezierCurveTo(220, 90, 250, 60, 270, 100); g.bezierCurveTo(290, 140, 320, 80, 350, 90); g.bezierCurveTo(380, 100, 400, 130, 470, 100);
  g.stroke();
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Laura Martín Ruiz', png: c.toDataURL('image/png'), ink: '#1f2a6b' } }));
  localStorage.setItem('clipito.details', JSON.stringify({ name: 'Laura Martín Ruiz', dni: '12345678Z', address: 'Calle del Pez 14, 28004 Madrid', email: 'laura@correo.es', phone: '600 123 456', iban: 'ES91 2100 0418 4502 0005 1332' }));
};

const browser = await chromium.launch();
const frames = []; // { file, t, k }
let capturing = true;
try {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, locale: 'es-ES', reducedMotion: 'no-preference', colorScheme: 'dark' });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(seed);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#drop').waitFor();
  await page.waitForTimeout(1500); // the app script has run and read what was saved

  /* The page is captured as 2560x1600 screenshots (a screencast only delivers 1280x800). A screenshot takes about 90 ms,
     so while a step runs the page animations are slowed to a factor k (and so is anything driven from here), and every
     frame lasts its capture interval times k in the video: the motion plays at its real speed, at about 30 frames a second. */
  const cdp = await context.newCDPSession(page);
  await cdp.send('Animation.enable');
  const framesDir = join(work, 'frames');
  mkdirSync(framesDir);
  let k = 1;
  let busy = Promise.resolve();
  const setRate = async (rate) => { k = rate; await cdp.send('Animation.setPlaybackRate', { playbackRate: rate }); };
  const seconds = (s) => page.waitForTimeout((s * 1000) / k); // video seconds
  const loop = (async () => {
    while (capturing) {
      await busy;
      if (!capturing) break;
      const started = performance.now();
      const file = join(framesDir, `${String(frames.length).padStart(5, '0')}.jpg`);
      let buffer;
      try { buffer = await page.screenshot({ type: 'jpeg', quality: 100 }); } catch (e) { if (capturing) throw e; break; }
      writeFileSync(file, buffer);
      frames.push({ file, t: (started + performance.now()) / 2000, k });
    }
  })();
  /* A still: the capture loop waits while it is taken. */
  const still = async (take) => {
    let release;
    const previous = busy;
    busy = new Promise((resolve) => { release = resolve; });
    await new Promise((resolve) => setTimeout(resolve, 150));
    try { await previous; return await take(); } finally { release(); }
  };
  const scrollBy = async (delta, duration) => {
    const from = await page.evaluate(() => document.querySelector('[data-rec-scroll]').scrollTop);
    const steps = Math.round(duration * 30);
    for (let i = 1; i <= steps; i += 1) {
      const top = from + delta * (1 - (1 - i / steps) ** 3);
      await page.evaluate((y) => document.querySelector('[data-rec-scroll]').scrollTo({ top: y, behavior: 'instant' }), top);
      await seconds(duration / steps);
    }
  };

  const shot = (name, y) => still(() => page.screenshot({ path: join(work, `${name}.png`), clip: { x: SHOT.x, y, width: SHOT.width, height: HEIGHT[name] } }));

  await seconds(0.5);
  await page.locator('#fileIn').setInputFiles(SAMPLE);
  await page.locator('#pages .sheet').first().waitFor();
  await setRate(0.4);
  const scroller = await page.evaluate(() => {
    for (let el = document.querySelector('#pages'); el; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.dataset.recScroll = '1'; return true; }
    return false;
  });
  if (!scroller) throw new Error('the page scroller was not found');
  await seconds(1.1);
  await page.click('#main'); // Rellenar por mí
  await seconds(2);
  await shot('fill', 70);
  await page.click('#main'); // Firmar por mí
  await seconds(1.4);
  const sheet3 = await page.locator('#pages .sheet').nth(2).boundingBox();
  await scrollBy(sheet3.y - 64, 0.7);
  await page.mouse.click(1160, 300); // off the page: the signature stops being selected
  await seconds(0.7);
  const sheet = await page.locator('#pages .sheet').nth(2).boundingBox();
  await shot('sign', Math.max(0, Math.round(sheet.y) + 40));
  await page.locator('#askIn').pressSequentially(QUESTION, { delay: 45 / k });
  await page.press('#askIn', 'Enter');
  await setRate(1);
  await page.locator('#askOut .answer').waitFor({ timeout: 30000 });
  await page.locator('#askIn').blur();
  await setRate(0.4);
  await seconds(1.6);
  await shot('ask', VIEW.height - HEIGHT.ask);
  await still(() => page.screenshot({ path: join(work, 'poster.png') }));
  capturing = false;
  await loop;
} catch (e) {
  capturing = false;
  await browser.close();
  rmSync(work, { recursive: true, force: true });
  fail(`the recording failed, and the files in media/ are as they were: ${e.message}`);
}
await browser.close();

try {
  if (frames.length < 30) throw new Error(`only ${frames.length} frames were captured`);
  /* Frames with their real durations, at a constant 30 fps, with a short fade at both ends so the loop reads as a loop. */
  const list = [];
  let total = 0;
  frames.forEach((f, i) => {
    const gap = frames[i + 1] ? (frames[i + 1].t - f.t) * f.k : 0.5;
    const duration = Math.min(Math.max(gap, 0.01), 0.25);
    total += duration;
    list.push(`file '${f.file}'`, `duration ${duration.toFixed(4)}`);
  });
  list.push(`file '${frames.at(-1).file}'`);
  writeFileSync(join(work, 'frames.txt'), list.join('\n'));
  const seconds = Math.min(MAX_SECONDS, total);
  if (seconds < 8) throw new Error(`the recording lasts ${seconds.toFixed(1)} s, under the 8 s minimum`);
  const fades = `fps=30,fade=t=in:st=0:d=0.4,fade=t=out:st=${(seconds - 0.5).toFixed(2)}:d=0.5`;
  const input = ['-f', 'concat', '-safe', '0', '-i', join(work, 'frames.txt'), '-t', seconds.toFixed(2), '-vf', fades, '-an'];
  run([...input, '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-pix_fmt', 'yuv420p', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', join(work, 'hero.webm')]);
  run([...input, '-c:v', 'libx264', '-crf', '20', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(work, 'hero.mp4')]);
  run(['-i', join(work, 'poster.png'), '-q:v', '3', join(work, 'hero-poster.jpg')]);
  for (const name of ['fill', 'sign', 'ask']) run(['-i', join(work, `${name}.png`), '-compression_level', '9', join(work, `shot-${name}.png`)]);

  for (const f of ['hero.webm', 'hero.mp4']) if (size(join(work, f)) > LIMITS.video) throw new Error(`${f} is over 6 MB`);
  for (const f of ['hero-poster.jpg', 'shot-fill.png', 'shot-sign.png', 'shot-ask.png']) if (size(join(work, f)) > LIMITS.image) throw new Error(`${f} is over 500 KB`);

  mkdirSync(MEDIA, { recursive: true });
  for (const f of ['hero.webm', 'hero.mp4', 'hero-poster.jpg', 'shot-fill.png', 'shot-sign.png', 'shot-ask.png']) copyFileSync(join(work, f), join(MEDIA, f));
  console.log(`record:landing: ${readdirSync(MEDIA).join(', ')} written to ${MEDIA} (${seconds.toFixed(1)} s)`);
  rmSync(work, { recursive: true, force: true });
} catch (e) {
  rmSync(work, { recursive: true, force: true });
  fail(`${e.message}. The files in media/ are as they were.`);
}
