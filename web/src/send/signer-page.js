/* Root of /firmar/: the page of the person who signs. Reads the token after the #, loads the document, and signs or declines. */
import '../styles.css';
import '../pdf/pdf.css';
import './send.css';
import '../status/status.css';
import { initSentry, captureError } from '../sentry.js';
import { openPdf, buildPdfBytes, downloadPdfBytes, pageSize, pageGeometry, textWidth } from '../pdf/index.js';
import { removeUnusedSources } from '../files/index.js';
import { createSignRequestsClient, toBase64 } from './sign-requests-client.js';
import { createSignerView } from './signer-view.js';
import { createCodeView } from './code-view.js';
import { lineOfSite } from './site-fit.js';
import { marksOfBlanks, signatureItem, tokenOf } from './service.js';
import { translate } from './strings.js';

const DEFAULT_API_URL = 'http://localhost:8000';

export const detectLang = (language = globalThis.navigator?.language) => (/^en\b/i.test(language ?? '') ? 'en' : 'es');

/* The logo is the icon that web/firmar/index.html declares, which Vite serves from this origin; src/ never imports from the landing. */
const pageLogo = () => globalThis.document?.querySelector('link[rel="icon"]')?.href ?? '';

export { lineOfSite };

const stemOf = name => String(name || 'document').replace(/\.pdf$/i, '');

/* The marks pdf/ writes for what she filled and drew: blanks as text or form values, the signature as an image on its page.
   lines and size (optional): the lines of the page where she signs and its size, so the signature fits the line of the site. */
export function marksOfSigning({ pages, srcId, blanks, values, png, at, measure, lines = [], size }) {
  const written = marksOfBlanks(blanks, values, measure);
  const marks = { fields: {}, pages: {}, items: pages.map(() => []) };
  if (Object.keys(written.fields).length) marks.fields[srcId] = written.fields;
  for (const m of written.texts) {
    const page = pages[m.page - 1];
    if (page) (marks.pages[page.id] ||= []).push({ kind: 'text', x: m.x, y: m.y, size: m.size, text: m.text });
  }
  const item = signatureItem(at, png, { lines, size });
  if (item && marks.items[at.page - 1]) marks.items[at.page - 1].push(item);
  return marks;
}

/* A computer: a window 900 px wide or more, or a mouse or trackpad. There the link opens the whole app (signerAppLink), not this page. */
export const DESKTOP = '(min-width: 900px), (pointer: fine)';
const isDesktop = () => globalThis.matchMedia?.(DESKTOP)?.matches === true;

/* The app with the document of the link open for signing (prototype/app.js reads the token from #firmar=). The token stays after the #. */
export const signerAppLink = token => `/app/#firmar=${encodeURIComponent(token)}`;

/* options: { root, hash, lang, client, desktop, goTo(url) }; the defaults are those of the page (desktop: what the window says). */
export async function startSignerPage({ root, hash = globalThis.location?.hash, lang = detectLang(), client, desktop = isDesktop(), goTo = url => globalThis.location.replace(url) } = {}) {
  const api = client ?? createSignRequestsClient({
    baseUrl: import.meta.env.VITE_API_URL || DEFAULT_API_URL,
    fetch: (...args) => globalThis.fetch(...args),
    clientId: () => '',
  });
  const t = translate(lang);
  document.documentElement.lang = lang;
  document.title = t('Te piden que firmes');
  const view = createSignerView({ root, t, lang, logo: pageLogo() });
  const codeView = createCodeView({ root, t, frame: view.frame });
  const token = tokenOf(hash);
  if (!token) return view.showProblem('not_found');

  const problem = reason => view.showProblem(reason, reason === 'network' || reason === 'unavailable' ? load : undefined);

  async function load() {
    view.showLoading();
    const info = await api.findForSigner(token);
    if (!info.ok) return problem(info.reason);
    if (info.status !== 'waiting') return view.showProblem('already_answered');
    if (info.kind === 'signature') { // opened from the QR of a computer: a pad and nothing else, no document
      return view.showSignaturePad({
        onSend: png => api.givePhoneSignature(token, toBase64(png)),
        afterSent: () => view.showSignatureSent(),
      });
    }
    if (info.kind !== 'document') return view.showProblem('not_found');
    // the sender asked for a code: it comes to her mobile or email, and the document opens once she types it
    // a server without the code step (404) or a failed check never blocks the document: no code is asked then
    const code = await api.findCode(token).catch(() => ({ ok: false, reason: 'network' }));
    if (!code.ok) return openDocument(info);
    if (code.needed && !code.verified) {
      return codeView.showCode({
        info, status: code,
        onSend: () => api.sendCode(token, lang),
        onVerify: value => api.verifyCode(token, value),
        afterVerified: () => { view.showLoading(); return openDocument(info); },
      });
    }
    return openDocument(info);
  }

  async function openDocument(info) {
    // on a computer the document opens in the app, as any other document, with Firmar y devolver as its main button
    if (desktop) return goTo(signerAppLink(token));
    const original = await api.findDocument(token);
    if (!original.ok) return problem(original.reason);

    let opened;
    try {
      opened = await openPdf(new File([original.bytes], `${stemOf(info.documentName)}.pdf`, { type: 'application/pdf' }), { askPassword: async () => null });
    } catch (error) {
      captureError(error);
      return view.showProblem('bad_document');
    }
    // pdf/ keeps the original in this browser's IndexedDB to reopen files. She only reads and signs: nothing of the document stays after the page
    // has it in memory. (pdf/ also asks the browser to keep storage; that is the only trace left.)
    await removeUnusedSources([opened.srcId]).catch(error => captureError(error));
    const pages = opened.pages;
    let signedBytes = null;

    view.showDocument({
      info,
      pages: pages.map(page => ({ page, size: pageSize(page), geo: pageGeometry(page) })),
      blanks: info.blanks,
      spot: info.spot,
      async onSign({ values, png, at, consent }) {
        // the sender's site has its line; a place she tapped keeps the signature's starting size
        const fit = info.spot ? await lineOfSite(pages, at) : {};
        const marks = marksOfSigning({ pages, srcId: opened.srcId, blanks: info.blanks, values, png, at, measure: textWidth, ...fit });
        let built;
        try {
          built = await buildPdfBytes(pages, marks);
        } catch (error) {
          captureError(error);
          return { ok: false, reason: 'bad_document' };
        }
        const result = await api.signDocument(token, built.bytes, { consent });
        if (result.ok) signedBytes = built.bytes;
        return result;
      },
      onDecline: reason => api.declineToSign(token, reason),
      afterSigned: () => view.showSigned({
        senderName: info.senderName,
        onDownload: () => downloadPdfBytes(signedBytes, `${stemOf(info.documentName)} (firmado)`),
      }),
      afterDeclined: () => view.showDeclined({ senderName: info.senderName }),
    });
  }

  return load();
}

const mount = typeof document === 'undefined' ? null : document.querySelector('#sgRoot');
if (mount) {
  initSentry(import.meta.env.VITE_SENTRY_DSN).catch(error => console.warn('Sentry did not start', error));
  startSignerPage({ root: mount }).catch(error => {
    captureError(error);
    createSignerView({ root: mount, t: translate(detectLang()), lang: detectLang(), logo: pageLogo() }).showProblem('unavailable');
  });
}
