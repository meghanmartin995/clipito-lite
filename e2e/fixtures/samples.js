import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'samples');
const pdfsIn = folder => readdirSync(folder).filter(name => name.endsWith('.pdf')).sort().map(name => join(folder, name));

export const CONTRACT = join(root, 'contrato-servicios.pdf');
export const DOCX = join(root, 'carta-ejemplo.docx');
export const FORM = join(root, 'formulario-domiciliacion.pdf');
export const FUNNY = pdfsIn(join(root, 'funny'));
export const ALL_SAMPLES = [CONTRACT, FORM, ...FUNNY];
/* The fake documents of the demo (docs/samples/demo); the acta's test password is tortilla2026. */
export const DEMO = pdfsIn(join(root, 'demo'));
/* A file of the corpus of hard cases (docs/samples/corpus, made by make_corpus.py). */
export const corpus = name => join(root, 'corpus', name);

export { openPdf, readPdf } from './app.js';
