/* Photos and scans: public API of the module. Connects the service, the photo conversion and the recognizer. */
import { MAX_OCR_SIDE, SHARPNESS_SIDE, isBlurry, isPhoto, measureSharpness, toPageItems } from './service.js';
import { HEIC_UNSUPPORTED, decodePhoto, grayCopy, photoPdf, scaledCopy } from './photo.js';
import { recognizeWords } from './recognizer.js';

export { isPhoto, HEIC_UNSUPPORTED, decodePhoto };

/* One-page PDF made from a photo: { bytes, name } with the name of the photo without its extension and .pdf. */
export async function convertPhoto(file) {
  let bytes;
  try {
    bytes = await photoPdf(file);
  } catch (cause) {
    if (cause?.code === HEIC_UNSUPPORTED) throw cause;
    throw new Error('photo could not be decoded', { cause });
  }
  return { bytes, name: `${(file.name || 'photo').replace(/\.[^./\\]+$/, '')}.pdf` };
}

/*
 Text of a page drawn as seen on `canvas`. w, h: unrotated page size in points; rot: own rotation of the page.
 Returns { items, blurry, confidence, sharpness }; items have the shape of the text of a PDF. A blurry page gives no items,
 and when its sharpness is already too low Tesseract is not loaded. sparse: read words alone in blanks too (sparse segmentation), not the page's layout.
*/
export async function findImageText(canvas, { w, h, rot = 0, sparse = false }) {
  const sharpness = measureSharpness(grayCopy(canvas, SHARPNESS_SIDE));
  if (isBlurry({ sharpness })) return { items: [], blurry: true, confidence: undefined, sharpness };
  const source = scaledCopy(canvas, MAX_OCR_SIDE);
  const vw = rot % 180 ? h : w;
  let read;
  try {
    read = await recognizeWords(source, { dpi: source.width / (vw / 72), sparse });
  } catch (cause) {
    throw new Error('text could not be read from the image', { cause });
  }
  const { words, confidence } = read;
  if (isBlurry({ sharpness, confidence })) return { items: [], blurry: true, confidence, sharpness };
  const items = toPageItems(words, { scale: source.width / vw, rot, w, h });
  return { items, blurry: false, confidence, sharpness };
}
