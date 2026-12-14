/* Copies the OCR worker, core and language data from node_modules to public/ocr/, so the app serves them from its own origin. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const modules = join(web, 'node_modules');
const out = join(web, 'public', 'ocr');
const lang = join(out, 'lang');

rmSync(out, { recursive: true, force: true });
mkdirSync(lang, { recursive: true });

const missing = [];
function copy(from, to) {
  if (existsSync(from)) copyFileSync(from, to);
  else missing.push(from);
}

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

if (missing.length) {
  console.error(`OCR assets missing:\n${missing.map(m => `  ${m}`).join('\n')}`);
  process.exit(1);
}
console.log(`OCR assets copied to ${out}`);
