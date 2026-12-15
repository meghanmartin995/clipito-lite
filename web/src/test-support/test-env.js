/* Test helper: installs the same polyfills the app loads, so tests do not cover a gap the app has. Import it before pdf.js. */
import '../pdf/compat.js';
