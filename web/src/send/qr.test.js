import { describe, expect, test } from 'vitest';
import { qrSvg } from './qr.js';

const LINK = 'https://lite.clipito.app/firmar/#abcDEF_123-token';

describe('qrSvg', () => {
  test('draws an SVG with dark modules over a white square', () => {
    const svg = qrSvg(LINK, { label: 'Código QR' });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Código QR"');
    expect(svg).toContain('fill="#fff"');
    expect(svg.match(/M\d+,\d+h4v4h-4z/g).length).toBeGreaterThan(100);
  });

  test('the link never appears as text in the SVG', () => {
    const svg = qrSvg(LINK, { label: 'Código QR' });
    expect(svg).not.toContain('abcDEF');
    expect(svg).not.toContain('firmar');
  });

  test('is deterministic and changes with the text', () => {
    expect(qrSvg(LINK)).toBe(qrSvg(LINK));
    expect(qrSvg(`${LINK}x`)).not.toBe(qrSvg(LINK));
  });

  test('escapes the label', () => {
    expect(qrSvg(LINK, { label: '"><script>' })).not.toContain('<script>');
  });
});
