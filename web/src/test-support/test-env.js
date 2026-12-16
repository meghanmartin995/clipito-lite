/* Test helper: installs the same polyfills the app loads, so tests do not cover a gap the app has. Import it before pdf.js. */
import { afterAll } from 'vitest';
import '../pdf/compat.js';

/* Before a test file's page is torn down, the files the app is still opening or adding finish, so their last steps (addCard, render)
   never run without a document. */
afterAll(async () => { const { settled } = await import('../pending.js'); await settled(); });
