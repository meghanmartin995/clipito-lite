/* Root of the download module: the download window and the notice that follows. It imports nothing outside this folder:
   the prototype gives it the pages, how to prepare and save the file, the window, the notice and the language. */
import { BREAKS_SIGNATURE, NOT_SMALLER } from './strings.js';
export { DOWNLOAD_EN, DOWNLOAD_PATTERNS, BREAKS_SIGNATURE, NOT_SMALLER } from './strings.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/* What a choice prepares: the kind of PDF counts only for a PDF, the pages not for the signature record. */
const keyOf = choice => (choice.format === 'record' ? 'record' : choice.format === 'pdf' ? `pdf:${choice.variant ?? 'plain'}:${choice.pages}` : `${choice.format}:${choice.pages}`);

/* host: { pageCount(), currentPage() (1-based), selectedCount(), prepare(choice) -> Promise<{ blob, filename, skipped, before?, after?, smaller? }> (no blob for a demo document),
   save(blob, filename), modal(html) -> element, close(), toast(text, canUndo, action), lang(), onError(error), waiting() (optional: name of who has not signed),
   hasRecord() (optional: the document has a signed send with its record), certified() (optional: it carries a digital signature that a rewritten PDF breaks),
   preparing(choice, slot) (optional: shows in slot what is being prepared; returns { close() }) }.
   choice: { format: 'pdf' | 'png' | 'record', variant: 'plain' | 'small' | 'locked' (PDF only), pages: 'all' | 'current' | 'selected' }. */
export function startDownload(host) {
  let lastFormat = 'pdf';
  let lastVariant = 'plain';
  let lastUrl = null;

  const formatSize = bytes => {
    const mb = bytes >= 1024 * 1024;
    const n = new Intl.NumberFormat(host.lang() === 'en' ? 'en-GB' : 'es-ES', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    return `${n.format(mb ? bytes / (1024 * 1024) : Math.max(bytes, 1) / 1024)} ${mb ? 'MB' : 'KB'}`;
  };

  /* Only the last downloaded file keeps its address. */
  const addressOf = blob => {
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = blob ? URL.createObjectURL(blob) : null;
    return lastUrl;
  };

  const finish = ({ blob, filename, skipped }) => {
    if (blob) host.save(blob, filename);
    const url = addressOf(blob);
    const waiting = host.waiting?.();
    const text = ['Descargado · ' + filename, waiting && `falta la firma de ${waiting}`, skipped && 'Algunos caracteres no se han podido escribir en el PDF'].filter(Boolean).join(' · ');
    const canOpen = url && !/\.zip$/i.test(filename);
    host.toast(text, false, canOpen ? { label: 'Abrir', fn: () => window.open(url, '_blank', 'noopener') } : undefined);
  };

  const downloadNow = async choice => {
    const status = host.preparing?.(choice);
    try { const result = await host.prepare(choice); status?.close(); finish(result); } catch (error) { status?.close(); host.onError(error); }
  };

  const openDownload = format => {
    if (format === 'pdf' || format === 'png') lastFormat = format;
    const count = { all: host.pageCount(), current: host.currentPage(), selected: host.selectedCount() };
    const record = !!host.hasRecord?.();
    const choice = { format: format === 'record' && record ? 'record' : lastFormat, variant: lastVariant, pages: count.selected > 1 ? 'selected' : 'all' };
    const cache = new Map();
    let busy = false;

    const formats = [['pdf', 'PDF'], ['png', 'Imágenes'], ...(record ? [['record', 'Registro de firma']] : [])];
    const variants = [['plain', 'Normal'], ['small', 'Más pequeño'], ['locked', 'Bloqueado']];
    const pagesRow = ['all', 'current', ...(count.selected > 1 ? ['selected'] : [])];
    const labels = { all: 'Todas', current: 'Esta página', selected: 'Seleccionadas' };
    const root = host.modal(`<h2>Descargar</h2>
      <div class="dl-row"><span class="dl-label">Formato</span>
        <div class="dl-chips" role="radiogroup" aria-label="Formato">
          ${formats.map(([f, label]) => `<button type="button" role="radio" data-format="${f}">${label}</button>`).join('')}</div>
        <div class="dl-seg dl-variant" role="radiogroup" aria-label="Tipo de PDF">${variants.map(([v, label]) => `<button type="button" role="radio" data-variant="${v}"><span>${label}</span></button>`).join('')}</div></div>
      <div class="dl-row dl-pages"><span class="dl-label">Páginas</span>
        <div class="dl-seg" role="radiogroup" aria-label="Páginas">${pagesRow.map(p => `<button type="button" role="radio" data-pages="${p}"><span>${labels[p]}</span><small class="a-noi18n">${esc(count[p])}</small></button>`).join('')}</div></div>
      <p class="dl-note" hidden></p><div class="dl-status"></div>
      <div class="actions"><button class="linkbtn dl-cancel" type="button" data-dl="cancel">Cancelar</button><span class="dl-size a-noi18n" hidden></span><button class="btn primary" type="button" data-dl="go">Descargar</button></div>`);
    const size = root.querySelector('.dl-size');
    const note = root.querySelector('.dl-note');
    const go = root.querySelector('[data-dl="go"]');

    /* The file is prepared once per choice; a failed one is dropped so Descargar prepares it again. */
    const begin = current => {
      const key = keyOf(current);
      const promise = host.prepare(current);
      cache.set(key, promise);
      promise.catch(() => { if (cache.get(key) === promise) cache.delete(key); });
      return promise;
    };

    const rewrites = () => choice.format === 'pdf' && choice.variant !== 'plain';
    const showNote = text => { note.textContent = text; note.hidden = !text; };
    const baseNote = () => (rewrites() && host.certified?.() ? BREAKS_SIGNATURE : '');

    const showSize = () => {
      size.hidden = true;
      showNote(baseNote());
      if (choice.format === 'png') return;
      const current = { ...choice };
      (cache.get(keyOf(current)) ?? begin(current)).then(
        r => {
          if (!root.isConnected || keyOf(current) !== keyOf(choice) || !r?.blob) return;
          const small = current.format === 'pdf' && current.variant === 'small';
          size.textContent = small && r.smaller ? `${formatSize(r.before)} → ${formatSize(r.after)}` : formatSize(r.blob.size);
          size.hidden = false;
          // the normal PDF is what downloads, so a digital signature stays as it was
          if (small && r.smaller === false) showNote(NOT_SMALLER);
        },
        () => {},
      );
    };

    const paint = () => {
      const mark = (sel, on) => root.querySelectorAll(sel).forEach(b => { const yes = on(b); b.setAttribute('aria-checked', yes); b.classList.toggle('on', yes); b.tabIndex = yes ? 0 : -1; });
      mark('[data-format]', b => b.dataset.format === choice.format);
      mark('[data-variant]', b => b.dataset.variant === choice.variant);
      mark('[data-pages]', b => b.dataset.pages === choice.pages);
      root.querySelector('.dl-variant').hidden = choice.format !== 'pdf';
      root.querySelector('.dl-pages').hidden = choice.format === 'record';
      showSize();
    };

    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || busy) return;
      if (b.dataset.format) choice.format = b.dataset.format;
      else if (b.dataset.variant) choice.variant = b.dataset.variant;
      else if (b.dataset.pages) choice.pages = b.dataset.pages;
      else if (b.dataset.dl === 'cancel') return host.close();
      else return;
      paint();
    });
    root.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const group = e.target.closest('[role="radiogroup"]');
      if (!group || busy) return;
      const radios = [...group.querySelectorAll('[role="radio"]')];
      const next = radios[(radios.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : radios.length - 1)) % radios.length];
      e.preventDefault();
      next.click();
      next.focus();
    });

    go.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      go.disabled = true;
      if (choice.format !== 'record') lastFormat = choice.format;
      if (choice.format === 'pdf') lastVariant = choice.variant;
      const picked = { ...choice };
      const cached = cache.has(keyOf(picked));
      // what is being prepared, in the window, while it takes longer than a moment
      const status = host.preparing?.(picked, root.querySelector('.dl-status'));
      try {
        let result;
        try { result = await (cache.get(keyOf(picked)) ?? begin(picked)); }
        catch (error) { if (!cached) throw error; result = await host.prepare(picked); }
        status?.close();
        host.close();
        finish(result);
      } catch (error) {
        status?.close();
        host.close();
        host.onError(error);
      }
    });

    paint();
  };

  return { openDownload, downloadNow, lastFormat: () => lastFormat };
}
