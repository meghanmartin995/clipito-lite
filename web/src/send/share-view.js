/* The screen of a document sent only to read, /ver/: who sends it, the pages and Descargar. Presentation. */
import { mountPage } from '../pdf/view.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const DOWNLOAD_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12M6 11l6 6 6-6M5 20h14"/></svg>';

/* Why there is nothing to read. */
const PROBLEMS = {
  not_found: ['Este enlace no existe o ha caducado.', 'Pídele a quien te lo envió que lo mande otra vez.'],
  unavailable: ['El servicio no está disponible ahora.', 'Inténtalo de nuevo en unos minutos.'],
  network: ['No se ha podido cargar el documento.', 'Comprueba la conexión e inténtalo de nuevo.'],
  bad_document: ['No se puede abrir este documento.', 'Pídele a quien te lo envió que lo mande otra vez.'],
};

const dateText = (iso, lang) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'es-ES', { dateStyle: 'long' }).format(date);
};

/* host: { root, t(text) -> text in the reader's language, lang, logo (the address of the logo image) }. */
export function createShareView({ root, t, lang, logo = '' }) {
  const text = value => esc(t(value));

  const frame = (info, body) => {
    const title = info.senderName ? t(`${info.senderName} te ha enviado un documento`) : t('Te han enviado un documento');
    const expires = info.expiresAt && dateText(info.expiresAt, lang);
    const sub = [info.documentName, expires ? t(`Caduca el ${expires}`) : ''].filter(Boolean).join(' · ');
    root.innerHTML = `<header class="sv-head"><img src="${esc(logo)}" alt="" width="22" height="17"><div class="sv-title"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${info.appLink ? `<a class="btn g" id="svApp" href="${esc(info.appLink)}">${text('Abrir en Clipito')}</a>` : ''}${info.download ? `<button class="btn primary" type="button" id="svDownload">${DOWNLOAD_ICON}<span>${text('Descargar')}</span></button>` : ''}</header>
      ${body}`;
  };

  const privacy = () => `<a class="sv-priv" href="/privacidad${lang === 'en' ? '?lang=en' : ''}" target="_blank" rel="noopener">${text('Privacidad')}</a>`;

  function showLoading() {
    frame({}, `<main class="sv-body sv-center"><span class="muted">${text('Abriendo el documento…')}</span></main>`);
  }

  /* kind: a key of PROBLEMS. onRetry (optional) shows a button to try again. */
  function showProblem(kind, onRetry) {
    const [title, hint] = PROBLEMS[kind] ?? PROBLEMS.unavailable;
    frame({}, `<main class="sv-body sv-center"><div class="signed-ok" role="status"><b>${text(title)}</b><span class="muted">${text(hint)}</span>${onRetry ? `<button class="btn g" type="button" id="svRetry">${text('Reintentar')}</button>` : ''}</div>${privacy()}</main>`);
    root.querySelector('#svRetry')?.addEventListener('click', onRetry);
  }

  /* info: { documentName, senderName, expiresAt }; pages: [{ page, size }] as pdf/ opens them; onDownload() saves the PDF as it came. */
  function showDocument({ info, pages, onDownload, appLink = '' }) {
    frame({ ...info, download: true, appLink }, `<main class="sv-body" id="svScroll"></main>`);
    const scroll = root.querySelector('#svScroll');
    for (const { page, size } of pages) {
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      sheet.style.aspectRatio = `${size.w} / ${size.h}`;
      const content = document.createElement('div');
      content.className = 'content';
      const draw = document.createElement('div');
      draw.style.cssText = 'position:absolute;inset:0';
      content.appendChild(draw);
      sheet.appendChild(content);
      scroll.appendChild(sheet);
      mountPage(draw, page, 600);
    }
    scroll.insertAdjacentHTML('beforeend', privacy());
    root.querySelector('#svDownload').onclick = onDownload;
  }

  return { showLoading, showProblem, showDocument };
}
