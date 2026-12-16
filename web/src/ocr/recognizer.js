/* Tesseract.js worker. Infrastructure: loads the library, its worker, the core and the language data from the app's own origin. */

const LANGS = ['spa', 'eng'];
const LSTM_ONLY = 1;
const PSM_AUTO = '3'; // automatic page segmentation, reads the labels next to the boxes
const PSM_SPARSE = '11'; // sparse text: also finds a word alone in a large blank, such as «Firma:» at the foot of a form

let workerPromise = null;

const ownUrl = path => new URL(path, globalThis.location.origin).href;

/* One worker for the whole visit. A failed creation is dropped so the next call tries again. */
function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const mod = await import('tesseract.js');
      const createWorker = mod.createWorker ?? mod.default.createWorker;
      const worker = await createWorker(LANGS, LSTM_ONLY, {
        workerPath: ownUrl('/ocr/worker.min.js'),
        corePath: ownUrl('/ocr'),
        langPath: ownUrl('/ocr/lang'),
      });
      await worker.setParameters({ tessedit_pageseg_mode: PSM_AUTO });
      worker.psm = PSM_AUTO;
      return worker;
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

/* Height of the baseline of a line at pixel column x. */
function baselineAt(baseline, x) {
  if (!baseline) return undefined;
  const dx = baseline.x1 - baseline.x0;
  if (!dx) return baseline.y0;
  return baseline.y0 + ((baseline.y1 - baseline.y0) * (x - baseline.x0)) / dx;
}

let queue = Promise.resolve();

/* Words with box, confidence and line baseline in canvas pixels, plus the mean word confidence (undefined with no words).
   dpi: the resolution of the canvas when it is known. Tesseract then does not guess it, nor write its guess to the console as an error.
   sparse: sparse segmentation instead of the automatic one. One reading at a time, so each one keeps its own parameters. */
export function recognizeWords(canvas, options = {}) {
  const run = queue.then(() => readWords(canvas, options));
  queue = run.catch(() => {});
  return run;
}

async function readWords(canvas, { dpi, sparse = false } = {}) {
  const worker = await getWorker();
  const psm = sparse ? PSM_SPARSE : PSM_AUTO;
  if (worker.psm !== psm) {
    await worker.setParameters({ tessedit_pageseg_mode: psm });
    worker.psm = psm;
  }
  if (dpi) await worker.setParameters({ user_defined_dpi: String(Math.round(dpi)) });
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const words = [];
  let lineIndex = 0;
  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        const index = lineIndex++;
        for (const word of line.words || []) {
          if (!word.text || !word.text.trim()) continue;
          words.push({
            text: word.text,
            bbox: word.bbox,
            confidence: word.confidence,
            baselineY: baselineAt(line.baseline, word.bbox.x0),
            lineHeight: line.bbox.y1 - line.bbox.y0,
            line: index,
          });
        }
      }
    }
  }
  const confidence = words.length ? words.reduce((s, w) => s + w.confidence, 0) / words.length : undefined;
  return { words, confidence };
}
