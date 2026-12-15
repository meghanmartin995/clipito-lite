/* Makes fixtures/formulario-foto.jpg: a phone photo of a printed Spanish form lying on a table. The paper is tilted in perspective,
   lit unevenly, with the shadow of the phone over one corner, grain, and saved as a JPEG, as a phone camera leaves it.
   The form has the labels Rellenar por mí knows (Nombre, DNI/NIE, Domicilio, Correo, Teléfono, Fecha), each with a ruled blank.
   Run from e2e/: node fixtures/make-form-photo.mjs */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'formulario-foto.jpg');
const W = 1200;
const H = 1600;

const rows = ['Nombre:', 'DNI/NIE:', 'Domicilio:', 'Correo:', 'Teléfono:'];

const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { background:
      radial-gradient(ellipse at 30% 20%, rgba(255, 244, 225, .35), transparent 60%),
      repeating-linear-gradient(93deg, #8a6a4c 0 14px, #84654a 14px 31px, #8f7052 31px 52px),
      #87684b; }
  .paper { position: absolute; left: 130px; top: 120px; width: 940px; height: 1330px; box-sizing: border-box; padding: 80px 86px;
    background: linear-gradient(118deg, #fbf9f3 0%, #f3efe6 55%, #e9e4d8 100%); color: #1d1c1a;
    font-family: Arial, Helvetica, sans-serif; transform-origin: 50% 100%;
    transform: perspective(2600px) rotateX(10deg) rotateY(-3deg) rotateZ(-1.8deg);
    box-shadow: 0 34px 60px rgba(0, 0, 0, .38), 0 6px 14px rgba(0, 0, 0, .28); filter: blur(.35px); }
  h1 { font-size: 40px; margin: 0 0 8px; letter-spacing: .5px; }
  .sub { font-size: 24px; margin: 0 0 54px; color: #3a3833; }
  h2 { font-size: 27px; margin: 0 0 34px; }
  .row { display: flex; align-items: flex-end; height: 86px; font-size: 32px; }
  .row b { font-weight: 400; white-space: nowrap; }
  .line { flex: 1; margin-left: 18px; border-bottom: 2px solid #b4afa4; height: 2px; transform: translateY(-6px); }
  .foot { position: absolute; left: 86px; right: 86px; bottom: 70px; font-size: 21px; color: #4a4741; }
  .shade { position: absolute; inset: 0; pointer-events: none;
    background:
      radial-gradient(ellipse 48% 34% at 96% 98%, rgba(0, 0, 0, .5), transparent 72%),
      radial-gradient(ellipse 60% 45% at 92% 6%, rgba(0, 0, 0, .3), transparent 70%),
      radial-gradient(ellipse at 50% 50%, transparent 55%, rgba(0, 0, 0, .35) 100%); }
  canvas { position: absolute; inset: 0; mix-blend-mode: overlay; opacity: .5; }
</style></head><body>
  <div class="paper">
    <h1>SOLICITUD DE INSCRIPCIÓN</h1>
    <p class="sub">Taller de cerámica · Centro Cultural La Prosperidad</p>
    <h2>Datos de la persona solicitante</h2>
    ${rows.map(label => `<div class="row"><b>${label}</b><span class="line"></span></div>`).join('')}
    <div class="row" style="margin-top:40px"><b>Fecha:</b><span class="line" style="flex:0 0 360px"></span></div>
    <div class="row" style="margin-top:40px"><b>Firma:</b></div>
    <p class="foot">Entregue este impreso en la secretaría del centro.</p>
  </div>
  <div class="shade"></div>
  <canvas width="${W}" height="${H}"></canvas>
  <script>
    // grain with a fixed seed, so the photo comes out the same every time
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const c = document.querySelector('canvas').getContext('2d');
    const img = c.createImageData(${W}, ${H});
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (rnd() - 0.5) * 70;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    c.putImageData(img, 0, 0);
  </script>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.screenshot({ path: OUT, type: 'jpeg', quality: 82 });
  console.log(`wrote ${OUT}`);
} finally {
  await browser.close();
}
