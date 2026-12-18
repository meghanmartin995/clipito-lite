/* Root of /ver/: the page of a document sent only to read (Solo enviar). Reads the token after the #, shows the pages and lets the reader
   download the PDF as it was sent. No signature and no record. */
import '../styles.css';
import '../pdf/pdf.css';
import './send.css';
import { initSentry, captureError } from '../sentry.js';
import { openPdf, downloadPdfBytes, pageSize } from '../pdf/index.js';
import { removeUnusedSources } from '../files/index.js';
import { createSignRequestsClient } from './sign-requests-client.js';
import { createShareView } from './share-view.js';
import { tokenOf } from './service.js';
import { translate } from './strings.js';

const DEFAULT_API_URL = 'http://localhost:8000';

export const detectLang = (language = globalThis.navigator?.language) => (/^en\b/i.test(language ?? '') ? 'en' : 'es');

/* The logo is the icon that web/ver/index.html declares; src/ never imports from the landing. */
const pageLogo = () => globalThis.document?.querySelector('link[rel="icon"]')?.href ?? '';

/* «Abrir en Clipito»: the app opens the same document as a new file of this browser (prototype/app.js reads #ver=). */
export const shareAppLink = token => `/app/#ver=${encodeURIComponent(token)}`;

const stemOf = name => String(name || 'document').replace(/\.pdf$/i, '');

/* options: { root, hash, lang, client, download }; the defaults are those of the page. */
export async function startSharePage({ root, hash = globalThis.location?.hash, lang = detectLang(), client, download = downloadPdfBytes } = {}) {
  const api = client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: () => '',
  });
  const t = translate(lang);
  document.documentElement.lang = lang;
  document.title = `${t('Te han enviado un documento')} · Clipito Lite`;
  const view = createShareView({ root, t, lang, logo: pageLogo() });
  const token = tokenOf(hash);
  if (!token) return view.showProblem('not_found');

  const problem = reason => view.showProblem(reason, reason === 'network' || reason === 'unavailable' ? load : undefined);

  async function load() {
    view.showLoading();
    const info = await api.findShared(token);
    if (!info.ok) return problem(info.reason);
    const original = await api.findSharedDocument(token);
    if (!original.ok) return problem(original.reason);
    const name = stemOf(info.documentName);
    let opened;
    try {
      // a copy: pdf/ may move the buffer it reads, and Descargar gives the bytes exactly as they came
      opened = await openPdf(new File([original.bytes.slice()], `${name}.pdf`, { type: 'application/pdf' }), { askPassword: async () => null });
    } catch (error) {
      captureError(error);
      return view.showProblem('bad_document');
    }
    // pdf/ keeps the original in this browser's IndexedDB to reopen files; the reader only reads, so nothing of it stays.
    await removeUnusedSources([opened.srcId]).catch(error => captureError(error));
    view.showDocument({
      info,
      pages: opened.pages.map(page => ({ page, size: pageSize(page) })),
      onDownload: () => download(original.bytes, name),
      appLink: shareAppLink(token),
    });
  }

  return load();
}

const mount = typeof document === 'undefined' ? null : document.querySelector('#svRoot');
if (mount) {
  initSentry(import.meta.env.VITE_SENTRY_DSN).catch(error => console.warn('Sentry did not start', error));
  startSharePage({ root: mount }).catch(error => {
    captureError(error);
    createShareView({ root: mount, t: translate(detectLang()), lang: detectLang(), logo: pageLogo() }).showProblem('unavailable');
  });
}
