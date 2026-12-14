/* @signpdf reads the global Buffer, which browsers do not have. Imported first by pdf-signer.js, so it is in place before @signpdf loads.
   The 'buffer/' path (with the slash) is the npm package, not the Node built-in that Vite leaves out of browser builds. */
import { Buffer } from 'buffer/';

globalThis.Buffer ??= Buffer;
