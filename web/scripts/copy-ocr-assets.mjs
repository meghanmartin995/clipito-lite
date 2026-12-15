/* Copies the OCR worker, core and language data to public/ocr/, and the pdf.js cmaps and standard fonts to public/pdfjs/,
   from node_modules, so the app serves them from its own origin. */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');

/* Each function copies into publicDir and returns the source paths it could not find. */
export function copyOcrAssets(modules, publicDir) {
  const out = join(publicDir, 'ocr');
  const lang = join(out, 'lang');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(lang, { recursive: true });

  const missing = [];
  const copy = (from, to) => {
    if (existsSync(from)) copyFileSync(from, to);
    else missing.push(from);
  };

  copy(join(modules, 'tesseract.js', 'dist', 'worker.min.js'), join(out, 'worker.min.js'));

  const core = join(modules, 'tesseract.js-core');
  const cores = existsSync(core) ? readdirSync(core).filter(f => /^tesseract-core.*\.wasm\.js$/.test(f)) : [];
  for (const f of cores) copy(join(core, f), join(out, f));
  for (const f of ['tesseract-core.wasm.js', 'tesseract-core-simd.wasm.js', 'tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']) {
    if (!cores.includes(f)) missing.push(join(core, f));
  }

  for (const code of ['spa', 'eng']) {
    copy(join(modules, '@tesseract.js-data', code, '4.0.0_best_int', `${code}.traineddata.gz`), join(lang, `${code}.traineddata.gz`));
  }
  return missing;
}

/* pdf.js reads its cmaps (text of CJK and other CID fonts) and standard fonts (PDFs that do not embed them) from /pdfjs/. */
export function copyPdfjsAssets(modules, publicDir) {
  const out = join(publicDir, 'pdfjs');
  rmSync(out, { recursive: true, force: true });
  const missing = [];
  for (const dir of ['cmaps', 'standard_fonts']) {
    const from = join(modules, 'pdfjs-dist', dir);
    if (existsSync(from)) cpSync(from, join(out, dir), { recursive: true });
    else missing.push(from);
  }
  return missing;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const modules = join(web, 'node_modules');
  const publicDir = join(web, 'public');
  const missing = [...copyOcrAssets(modules, publicDir), ...copyPdfjsAssets(modules, publicDir)];
  if (missing.length) {
    console.error(`Assets missing:\n${missing.map(m => `  ${m}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`OCR and pdf.js assets copied to ${publicDir}`);
}
