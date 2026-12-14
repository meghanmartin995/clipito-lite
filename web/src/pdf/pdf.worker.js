/* Entry point of the pdf.js worker. The worker is its own context, so it gets the same polyfills before pdf.js loads.
   The re-export is for the fake worker pdf.js uses where there is no Worker (Node, tests). */
import './compat.js';
export * from 'pdfjs-dist/build/pdf.worker.mjs';
