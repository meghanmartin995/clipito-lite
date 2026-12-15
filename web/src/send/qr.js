/* The QR of a text as an SVG, made in the browser: no request, nothing leaves the page.
   The text (the link of a request, with its token) goes only into the modules of the drawing; the SVG has no other copy of it. */
import { QRCode } from '@liquid-js/qrcode-generator';

const QUIET = 4; // modules of white around the code, as the QR standard asks
const CELL = 4; // units of the viewBox per module; the SVG scales to its box

/* label: what a screen reader says (never the text of the code). The SVG is the code in dark modules over a white square. */
export function qrSvg(text, { label = '' } = {}) {
  const qr = new QRCode(0, 'M');
  qr.addData(String(text));
  qr.make();
  const count = qr.getModuleCount();
  const size = (count + QUIET * 2) * CELL;
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) path += `M${(col + QUIET) * CELL},${(row + QUIET) * CELL}h${CELL}v${CELL}h-${CELL}z`;
    }
  }
  const alt = String(label).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="168" height="168" shape-rendering="crispEdges" role="img" aria-label="${alt}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#1c1b22"/></svg>`;
}
