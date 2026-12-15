import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const KB = 1024;
const MB = 1024 * KB;

const file = (url) => resolve(root, url.replace(/^\//, ''));

/* Pixel size from the file header: PNG, JPEG and WebP. */
function imageSize(path) {
  const b = readFileSync(path);
  if (b.toString('latin1', 1, 4) === 'PNG') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
  }
  throw new Error(`formato de imagen desconocido: ${path}`);
}

/* Boxes of an MP4: finds a box by path (moov/trak/tkhd) without decoding anything else. */
function boxes(buf, start, end) {
  const out = [];
  let i = start;
  while (i + 8 <= end) {
    let size = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(i + 8)); head = 16; }
    if (size === 0) size = end - i;
    if (size < head) break;
    out.push({ type, body: i + head, end: i + size });
    i += size;
  }
  return out;
}
const child = (buf, box, type) => boxes(buf, box.body, box.end).find((x) => x.type === type);

function mp4Info(path) {
  const buf = readFileSync(path);
  const moov = boxes(buf, 0, buf.length).find((x) => x.type === 'moov');
  expect(moov, 'caja moov').toBeDefined();
  const mvhd = child(buf, moov, 'mvhd');
  const v = buf[mvhd.body];
  const timescale = buf.readUInt32BE(mvhd.body + (v === 1 ? 20 : 12));
  const duration = v === 1 ? Number(buf.readBigUInt64BE(mvhd.body + 24)) : buf.readUInt32BE(mvhd.body + 16);
  const tracks = boxes(buf, moov.body, moov.end).filter((x) => x.type === 'trak');
  let width = 0;
  let height = 0;
  let audio = false;
  for (const trak of tracks) {
    const hdlr = child(buf, child(buf, trak, 'mdia'), 'hdlr');
    const handler = buf.toString('latin1', hdlr.body + 8, hdlr.body + 12);
    if (handler === 'soun') audio = true;
    if (handler !== 'vide') continue;
    const tkhd = child(buf, trak, 'tkhd');
    const o = tkhd.body + (buf[tkhd.body] === 1 ? 88 : 76);
    width = buf.readUInt32BE(o) / 65536;
    height = buf.readUInt32BE(o + 4) / 65536;
  }
  return { seconds: duration / timescale, width, height, audio };
}

function shots() {
  return [...html.matchAll(/<img\b[^>]*\bsrc="(\/landing\/media\/[^"]+)"[^>]*>/g)].map((m) => ({
    src: m[1],
    w: Number(m[0].match(/\bwidth="(\d+)"/)?.[1]),
    h: Number(m[0].match(/\bheight="(\d+)"/)?.[1]),
    altKey: m[0].match(/data-l-alt="([^"]+)"/)?.[1],
    alt: m[0].match(/\balt="([^"]*)"/)?.[1],
  }));
}

describe('recursos de la landing', () => {
  it('cada captura existe, pesa poco y mide el doble de lo que se muestra', () => {
    const list = shots();
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.length).toBeLessThanOrEqual(4);
    for (const s of list) {
      expect(existsSync(file(s.src)), s.src).toBe(true);
      expect(s.w, `${s.src} declara ancho`).toBeGreaterThan(0);
      expect(s.h, `${s.src} declara alto`).toBeGreaterThan(0);
      expect(statSync(file(s.src)).size, `${s.src} pesa`).toBeLessThanOrEqual(500 * KB);
      const px = imageSize(file(s.src));
      expect(px.w, `${s.src} ancho real`).toBeGreaterThanOrEqual(s.w * 2);
      expect(px.h, `${s.src} alto real`).toBeGreaterThanOrEqual(s.h * 2);
      expect(s.altKey, `${s.src} clave de alt`).toBeTruthy();
      expect(s.alt.length, `${s.src} alt`).toBeGreaterThan(0);
    }
  });

  it('todas las capturas comparten el mismo marco', () => {
    const figures = [...html.matchAll(/<figure\b[^>]*class="([^"]*)"[^>]*>/g)].map((m) => m[1].split(/\s+/));
    expect(figures.length).toBeGreaterThanOrEqual(4);
    for (const classes of figures) expect(classes).toContain('frame');
    const css = readFileSync(resolve(__dirname, 'landing.css'), 'utf8');
    expect(css).toMatch(/\.frame\s*\{[^}]*border-radius[^}]*box-shadow/);
  });

  it('el vídeo del hero tiene WebM, MP4 y póster nítidos y ligeros', () => {
    const video = html.match(/<video\b[^>]*>/)[0];
    for (const attr of ['muted', 'playsinline', 'loop']) expect(video, attr).toMatch(new RegExp(`\\s${attr}(\\s|>|=)`));
    expect(video).toMatch(/preload="metadata"/);
    expect(video).not.toMatch(/\sautoplay|\scontrols/);
    const poster = video.match(/poster="([^"]+)"/)[1];
    const webm = html.match(/<source[^>]+src="([^"]+)"[^>]+type="video\/webm"/)[1];
    const mp4 = html.match(/<source[^>]+src="([^"]+)"[^>]+type="video\/mp4"/)[1];
    expect(html.indexOf(webm)).toBeLessThan(html.indexOf(mp4));
    for (const url of [poster, webm, mp4]) expect(existsSync(file(url)), url).toBe(true);
    expect(statSync(file(webm)).size).toBeLessThanOrEqual(6 * MB);
    expect(statSync(file(mp4)).size).toBeLessThanOrEqual(6 * MB);
    expect(statSync(file(poster)).size).toBeLessThanOrEqual(500 * KB);

    const info = mp4Info(file(mp4));
    expect(info.width).toBeGreaterThanOrEqual(2560);
    expect(info.seconds).toBeGreaterThanOrEqual(8);
    expect(info.seconds).toBeLessThanOrEqual(15);
    expect(info.audio).toBe(false);

    const shown = { w: Number(video.match(/\bwidth="(\d+)"/)[1]), h: Number(video.match(/\bheight="(\d+)"/)[1]) };
    const px = imageSize(file(poster));
    expect(px.w).toBeGreaterThanOrEqual(shown.w * 2);
    expect(px.h).toBeGreaterThanOrEqual(shown.h * 2);
    expect(Math.abs(info.width / info.height - px.w / px.h)).toBeLessThan(0.02);
  });

  it('el WebM es VP9 sin audio', () => {
    const webm = html.match(/<source[^>]+src="([^"]+)"[^>]+type="video\/webm"/)[1];
    const b = readFileSync(file(webm));
    expect(b.readUInt32BE(0)).toBe(0x1a45dfa3); // EBML
    expect(b.includes(Buffer.from('V_VP9'))).toBe(true);
    expect(b.includes(Buffer.from('A_OPUS'))).toBe(false);
    expect(b.includes(Buffer.from('A_VORBIS'))).toBe(false);
  });

  it('package.json declara record:landing y Playwright fijado', () => {
    expect(pkg.scripts['record:landing']).toBe('node landing/scripts/record.mjs');
    expect(existsSync(resolve(root, 'landing/scripts/record.mjs'))).toBe(true);
    const dev = pkg.devDependencies;
    const name = Object.keys(dev).find((n) => /^playwright(-core)?$/.test(n));
    expect(name, 'Playwright en devDependencies').toBeDefined();
    expect(dev[name]).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkg.dependencies?.[name]).toBeUndefined();
    expect(pkg.dependencies?.playwright).toBeUndefined();
  });

  it('el script de grabación no lo carga la página ni web/src', () => {
    expect(html).not.toMatch(/record\.mjs|playwright/i);
    const js = readFileSync(resolve(__dirname, 'landing.js'), 'utf8');
    expect(js).not.toMatch(/playwright|record\.mjs/i);
  });
});
