/* Root of the download module: the Descargar window (as Exportar in Clipito for the Mac) and the notice that follows. It imports nothing
   outside this folder: the prototype gives it the pages, how to prepare and save the file, the sizes, the window, the notice and the language. */
import { BREAKS_SIGNATURE, BAD_RANGE, BAD_SPLIT } from './strings.js';
import { parseRange, splitGroups } from './pages.js';
export { DOWNLOAD_EN, DOWNLOAD_PATTERNS, BREAKS_SIGNATURE } from './strings.js';
export { parseRange, splitGroups } from './pages.js';

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const FORMATS = [['pdf', 'PDF'], ['jpg', 'JPG'], ['png', 'PNG'], ['heic', 'HEIC'], ['docx', 'Word'], ['xlsx', 'Excel'], ['pptx', 'PowerPoint'], ['txt', 'Texto'], ['md', 'Markdown'], ['html', 'HTML'], ['epub', 'EPUB']];
/* Shown, as on the Mac, but not offered: no browser writes HEIC (see the PRD). */
const UNAVAILABLE = { heic: 'No disponible en el navegador' };
const CLOSE = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const IMAGE = new Set(['jpg', 'png']);
const LEVELS = ['', 'low', 'medium', 'high'];
const LEVEL_LABEL = { es: ['No', 'Ligera', 'Recomendada', 'Máxima'], en: ['Off', 'Light', 'Recommended', 'Strongest'] };
const NUMBERS = [['', 'Ninguno'], ['n', '1, 2, 3'], ['n-of', '1 / 3'], ['es', 'Página 1 de 3'], ['en', 'Page 1 of 3']];
const GOV = [['', 'No'], ['2', 'Hasta 2 MB'], ['5', 'Hasta 5 MB'], ['10', 'Hasta 10 MB'], ['20', 'Hasta 20 MB']];
const SPLIT = [['', 'No dividir'], ['each', 'Un PDF por página'], ['every', 'Cada pocas páginas'], ['ranges', 'Intervalos']];
const GOV_NOTE = 'Con texto buscable, sin contraseña, un nombre de archivo sencillo y por debajo del tamaño que admite la sede.';

/* True when a choice writes the PDF again, so a digital signature on it stops being valid. */
export const rewrites = c => c.format === 'pdf' && Boolean(c.pageNumbers || c.watermark.trim() || c.searchable || c.gov || c.compress || c.password || c.locked || c.split);

/* host: { pageCount(), currentPage() (1-based), selectedCount(), prepare(choice) -> Promise<{ blob, filename, skipped, empty?, over? }> (no blob for a demo document),
   save(blob, filename), modal(html) -> element, close(owner): owner is the window, closed only while it is open, toast(text, canUndo, action), lang(), onError(error),
   waiting() (optional: name of who has not signed), hasRecord() (optional: the document has a signed send with its record),
   certified() (optional: it carries a digital signature that a rewritten PDF breaks),
   sizes(level) (optional: Promise<{ size, smaller }> of the whole PDF compressed at a level, '' for none; null for a demo document),
   preview(level, before, after) (optional: draws the close-up before and after compressing on two canvases; Promise<{ smaller }>),
   certificate() (optional: the holder of the certificate saved in this browser, '' with none), signExport(choice) (optional: signs with it
   once the window is closed, Promise<result | null>), signedHere() (optional: the document is already signed with that certificate as it is,
   so Firma digital starts unticked and the download is that signed PDF) }.
   choice: { format: 'pdf' | 'jpg' | 'png' | 'docx' | 'txt' | 'md' | 'html' | 'record', pages: 'all' | 'current' | 'selected' | 'range',
   range (0-based indexes), dpi, compress ('' | 'low' | 'medium' | 'high'), pageNumbers, watermark, password, locked, gov ('' or MB),
   searchable, certificate, split ([{ label, pages }] or null) }.
   preparing(choice, slot) (optional: shows in slot what is being prepared; returns { close() }). */
export function startDownload(host) {
  let lastFormat = 'pdf';
  let lastUrl = null;

  const formatSize = bytes => {
    const mb = bytes >= 1024 * 1024;
    const n = new Intl.NumberFormat(host.lang() === 'en' ? 'en-GB' : 'es-ES', { maximumFractionDigits: 1, minimumFractionDigits: mb ? 1 : 0 });
    return `${n.format(mb ? bytes / (1024 * 1024) : Math.max(1, Math.round(Math.max(bytes, 1) / 1024)))} ${mb ? 'MB' : 'KB'}`;
  };

  /* Only the last downloaded file keeps its address. */
  const addressOf = blob => {
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = blob ? URL.createObjectURL(blob) : null;
    return lastUrl;
  };

  const finish = ({ blob, filename, skipped, empty, over }, gov) => {
    if (blob) host.save(blob, filename);
    const url = addressOf(blob);
    const waiting = host.waiting?.();
    const text = ['Descargado · ' + filename, waiting && `falta la firma de ${waiting}`, skipped && 'Algunos caracteres no se han podido escribir en el PDF',
      empty && 'No se ha encontrado texto', over && `No baja de ${gov} MB`].filter(Boolean).join(' · ');
    const canOpen = url && /\.(pdf|png|jpe?g|txt|html)$/i.test(filename);
    host.toast(text, false, canOpen ? { label: 'Abrir', fn: () => window.open(url, '_blank', 'noopener') } : undefined);
  };

  const plain = over => ({ format: 'pdf', pages: 'all', range: null, dpi: 150, compress: '', pageNumbers: '', watermark: '', password: '', locked: false, gov: '', searchable: false, certificate: false, split: null, ...over });

  const downloadNow = async choice => {
    const status = host.preparing?.(choice);
    try { const result = await host.prepare(plain(choice)); status?.close(); finish(result); } catch (error) { status?.close(); host.onError(error); }
  };

  const openDownload = format => {
    const record = !!host.hasRecord?.();
    if (format && format !== 'record' && !UNAVAILABLE[format] && FORMATS.some(([f]) => f === format)) lastFormat = format;
    const count = { all: host.pageCount(), selected: host.selectedCount() };
    const showSelected = count.selected > 1;
    const holder = host.certificate?.() || '';
    const signs = Boolean(holder) && Boolean(host.hasCertSignature?.()); // ticked when the document carries her firma digital; never on a document without it
    const lang = host.lang() === 'en' ? 'en' : 'es';
    const c = plain({ format: format === 'record' && record ? 'record' : lastFormat, pages: showSelected && !signs ? 'selected' : 'all', certificate: signs });
    let busy = false;
    let splitMode = '';

    const formats = [...FORMATS.filter(([f]) => !UNAVAILABLE[f]), ...(record ? [['record', 'Registro de firma']] : [])]; // what the browser cannot write is not shown
    const options = (list, value) => list.map(([v, label]) => (label === 'No'
      ? `<option value="${v}" class="a-noi18n"${v === value ? ' selected' : ''}>${lang === 'en' ? 'Off' : 'No'}</option>`
      : `<option value="${v}"${v === value ? ' selected' : ''}>${label}</option>`)).join('');
    const root = host.modal(`<div class="dl-head"><h2>Descargar</h2><button type="button" class="dl-close" data-dl="cancel" aria-label="Cerrar" title="Cerrar">${CLOSE}</button></div>
      <div class="dl-body">
        <div class="dl-label" id="dlFormatL">Formato</div>
        <div class="dl-formats" role="radiogroup" aria-labelledby="dlFormatL">
          ${formats.map(([f, label]) => `<button type="button" role="radio" data-format="${f}"${f === 'record' ? ' class="dl-wide"' : ''}${UNAVAILABLE[f] ? ` disabled aria-disabled="true" title="${UNAVAILABLE[f]}"` : ''}>${label}</button>`).join('')}</div>
        <div class="dl-scope">
          <div class="dl-label" id="dlPagesL">Páginas</div>
          <div class="dl-radios" role="radiogroup" aria-labelledby="dlPagesL">
            <label><input type="radio" name="dlScope" value="all"><span>Todas las páginas</span> <span class="dl-count a-noi18n">(${esc(count.all)})</span></label>
            ${showSelected ? `<label><input type="radio" name="dlScope" value="selected"><span>Seleccionadas</span> <span class="dl-count a-noi18n">(${esc(count.selected)})</span></label>` : ''}
            <label><input type="radio" name="dlScope" value="range"><span>Intervalo</span> <input type="text" class="dl-input dl-range" inputmode="numeric" placeholder="p. ej. 1-3, 5" aria-label="Intervalo" spellcheck="false" autocomplete="off"></label>
          </div>
        </div>
        <div class="dl-img">
          <div class="dl-label" id="dlDpiL">Resolución</div>
          <div class="dl-seg" role="radiogroup" aria-labelledby="dlDpiL">${[72, 150, 300].map(d => `<button type="button" role="radio" data-dpi="${d}">${d} dpi</button>`).join('')}</div>
        </div>
        <div class="dl-pdf">
          <div class="dl-label" id="dlLevelL">Comprimir</div>
          <div class="dl-levels" role="radiogroup" aria-labelledby="dlLevelL">${LEVELS.map((l, i) => `<button type="button" role="radio" data-level="${l}"><span class="a-noi18n">${LEVEL_LABEL[lang][i]}</span><small class="a-noi18n" data-size="${l}"></small></button>`).join('')}</div>
          <div class="dl-compare" hidden>
            <figure><canvas class="dl-before"></canvas><figcaption>Original</figcaption></figure>
            <figure><canvas class="dl-after"></canvas><figcaption class="dl-after-label">Comprimido</figcaption></figure>
          </div>
          ${holder ? `<label class="dl-check"><input type="checkbox" data-opt="certificate"${signs ? ' checked' : ''}><span>Firma digital <span class="dl-holder a-noi18n">· ${esc(holder)}</span></span></label>` : ''}
          <details class="dl-more"><summary>Más opciones</summary>
          <div class="dl-opts">
            <label class="dl-opt"><span>Números de página</span><select class="dl-select" data-opt="pageNumbers">${options(NUMBERS, '')}</select></label>
            <label class="dl-opt"><span>Marca de agua</span><input type="text" class="dl-input" data-opt="watermark" placeholder="Ninguna" spellcheck="false" autocomplete="off"></label>
            <label class="dl-opt"><span>Contraseña</span><input type="password" class="dl-input" data-opt="password" placeholder="Ninguna" autocomplete="new-password"></label>
            <label class="dl-opt"><span>Bloqueado</span><input type="checkbox" role="switch" class="dl-switch" data-opt="locked"></label>
            <label class="dl-opt"><span>Para la administración</span><select class="dl-select" data-opt="gov">${options(GOV, '')}</select></label>
            <p class="dl-hint dl-gov-note" hidden>${GOV_NOTE}</p>
          </div>
          <label class="dl-check"><input type="checkbox" data-opt="searchable"><span>Hacer buscables las páginas escaneadas</span></label>
          <label class="dl-opt dl-split"><span>Dividir</span><span class="dl-split-ctl"><select class="dl-select" data-opt="split">${options(SPLIT, '')}</select><input type="text" class="dl-input dl-split-arg" spellcheck="false" autocomplete="off" aria-label="Páginas por archivo" hidden></span></label>
          </details>
        </div>
        <p class="dl-note" hidden></p><div class="dl-status"></div>
      </div>
      <div class="actions dl-actions"><button class="btn g dl-cancel" type="button" data-dl="cancel">Cancelar</button><button class="btn primary" type="button" data-dl="go">Descargar</button></div>`);
    const $ = sel => root.querySelector(sel);
    (root.classList.contains('modal') ? root : $('.modal'))?.classList.add('dl-modal');
    const note = $('.dl-note');
    const go = $('[data-dl="go"]');
    const rangeIn = $('.dl-range');
    const splitArg = $('.dl-split-arg');
    const field = name => $(`[data-opt="${name}"]`);
    let warning = '';

    const showNote = () => {
      const text = warning || (rewrites(c) && host.certified?.() ? BREAKS_SIGNATURE : '');
      note.textContent = text;
      note.hidden = !text;
      note.classList.toggle('bad', !!warning);
    };

    /* Sizes of each level, the plain one first, as the Mac app shows them. */
    const sizes = {};
    let sizing = false;
    const showSizes = () => root.querySelectorAll('small[data-size]').forEach(el => {
      const r = sizes[el.dataset.size];
      const base = sizes['']?.size;
      if (!host.sizes) return void (el.textContent = '');
      el.textContent = r === undefined ? '…' : r === null ? '' : el.dataset.size && base && r.smaller ? `${formatSize(r.size)} · −${Math.round((1 - r.size / base) * 100)} %` : formatSize(base ?? r.size);
    });
    const estimate = async () => {
      if (sizing || !host.sizes) return;
      sizing = true;
      showSizes();
      for (const level of ['', 'medium', 'low', 'high']) {
        if (!root.isConnected) return;
        try { sizes[level] = await host.sizes(level); } catch { sizes[level] = null; }
        if (!root.isConnected) return;
        showSizes();
        if (level === c.compress) showPreview();
      }
    };
    let previewToken = 0;
    const showPreview = async () => {
      const box = $('.dl-compare');
      const token = ++previewToken;
      if (!c.compress || c.gov || c.format !== 'pdf' || !host.preview || !sizes[c.compress]) { box.hidden = true; return; }
      try {
        const r = await host.preview(c.compress, $('.dl-before'), $('.dl-after'));
        if (token !== previewToken || !root.isConnected) return;
        $('.dl-after-label').textContent = r?.smaller === false ? 'Comprimido (no es más pequeño)' : 'Comprimido';
        box.hidden = false;
      } catch { box.hidden = true; }
    };

    const chosenCount = () => (c.pages === 'selected' ? count.selected : c.pages === 'range' ? (parseRange(rangeIn.value, count.all)?.length ?? 0) : count.all);

    const paint = () => {
      const mark = (sel, on) => root.querySelectorAll(sel).forEach(b => { const yes = on(b); b.setAttribute('aria-checked', yes); b.classList.toggle('on', yes); b.tabIndex = yes ? 0 : -1; });
      mark('[data-format]', b => b.dataset.format === c.format);
      mark('[data-dpi]', b => Number(b.dataset.dpi) === c.dpi);
      mark('[data-level]', b => b.dataset.level === (c.gov ? '' : c.compress));
      root.querySelectorAll('input[name="dlScope"]').forEach(r => { r.checked = r.value === c.pages; r.disabled = c.certificate; });
      rangeIn.disabled = c.certificate;
      $('.dl-scope').hidden = c.format === 'record';
      $('.dl-img').hidden = !IMAGE.has(c.format);
      $('.dl-pdf').hidden = c.format !== 'pdf';
      $('.dl-levels').classList.toggle('off', !!c.gov);
      root.querySelectorAll('[data-level]').forEach(b => { b.disabled = !!c.gov; });
      const pw = field('password');
      pw.disabled = !!c.gov || c.certificate;
      pw.placeholder = c.certificate ? 'No con firma digital' : 'Ninguna';
      if (pw.disabled) { pw.value = ''; c.password = ''; }
      field('locked').disabled = !!c.gov || c.certificate;
      field('locked').checked = c.locked && !field('locked').disabled;
      field('searchable').checked = c.searchable || !!c.gov;
      field('searchable').disabled = !!c.gov;
      field('split').disabled = c.certificate;
      $('.dl-gov-note').hidden = !c.gov;
      splitArg.hidden = !(splitMode === 'every' || splitMode === 'ranges');
      showNote();
      if (c.format === 'pdf') { estimate(); showPreview(); } else $('.dl-compare').hidden = true;
    };

    const read = el => {
      const name = el.dataset.opt;
      if (name === 'split') {
        splitMode = el.value;
        splitArg.placeholder = splitMode === 'every' ? 'p. ej. 2' : 'p. ej. 1-3, 4-6';
        splitArg.setAttribute('aria-label', splitMode === 'every' ? 'Páginas por archivo' : 'Intervalos');
        if (splitMode === 'every' && !/^\d+$/.test(splitArg.value)) splitArg.value = '2';
        if (splitMode === 'ranges' && /^\d+$/.test(splitArg.value)) splitArg.value = '';
        c.split = splitMode ? [] : null; // a marker until Descargar reads the parts
      } else if (el.type === 'checkbox') {
        c[name] = el.checked;
        if (name === 'certificate' && el.checked) { c.pages = 'all'; c.locked = false; c.split = null; splitMode = ''; field('split').value = ''; }
      } else c[name] = el.value;
    };

    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || busy) return;
      if (b.dataset.format) c.format = b.dataset.format;
      else if (b.dataset.dpi) c.dpi = Number(b.dataset.dpi);
      else if (b.dataset.level !== undefined) c.compress = b.dataset.level;
      else if (b.dataset.dl === 'cancel') return host.close();
      else return;
      warning = '';
      paint();
    });
    root.addEventListener('change', e => {
      const el = e.target;
      if (el.name === 'dlScope') c.pages = el.value;
      else if (el.dataset.opt) read(el);
      else return;
      warning = '';
      paint();
      if (el.dataset.opt === 'split' && !splitArg.hidden) splitArg.focus();
    });
    root.addEventListener('input', e => {
      const el = e.target;
      if (el === rangeIn) { c.pages = 'range'; root.querySelector('input[value="range"]').checked = true; }
      else if (el.dataset.opt === 'watermark' || el.dataset.opt === 'password') { c[el.dataset.opt] = el.value; showNote(); return; }
      else if (el !== splitArg) return;
      if (warning) { warning = ''; showNote(); }
    });
    rangeIn.addEventListener('focus', () => { if (!rangeIn.disabled && c.pages !== 'range') { c.pages = 'range'; paint(); } });
    root.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const group = e.target.closest('[role="radiogroup"]');
      if (!group || busy || e.target.matches('input')) return;
      const radios = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
      if (!radios.length) return;
      const next = radios[(radios.indexOf(e.target) + (e.key === 'ArrowRight' ? 1 : radios.length - 1)) % radios.length];
      e.preventDefault();
      next.click();
      next.focus();
    });

    /* What Descargar prepares: the pages and parts read from the fields, or a reason to stay open. */
    const picked = () => {
      const out = { ...c, watermark: c.watermark.trim() };
      if (out.format === 'record') return { choice: { ...plain(), format: 'record' } };
      if (out.pages === 'range') {
        out.range = parseRange(rangeIn.value, count.all);
        if (!out.range?.length) return { warning: BAD_RANGE, focus: rangeIn };
      }
      if (out.format !== 'pdf') return { choice: { ...plain(), format: out.format, pages: out.pages, range: out.range, dpi: out.dpi } };
      out.split = null;
      if (splitMode) {
        const groups = splitGroups(splitMode, splitArg.value, chosenCount());
        if (groups === false) return { warning: BAD_SPLIT, focus: splitArg };
        out.split = groups && groups.length > 1 ? groups : null;
      }
      if (out.gov) { out.password = ''; out.locked = false; out.searchable = true; out.compress = ''; }
      return { choice: out };
    };

    go.addEventListener('click', async () => {
      if (busy) return;
      const { choice, warning: why, focus } = picked();
      if (!choice) { warning = why; showNote(); focus?.focus(); return; }
      busy = true;
      go.disabled = true;
      if (choice.format !== 'record') lastFormat = choice.format;
      // what is being prepared, in the window, while it takes longer than a moment
      const status = host.preparing?.(choice, root.querySelector('.dl-status'));
      try {
        // already signed with the certificate as it is, and nothing rewrites the PDF: the download is that signed PDF, not a second signature
        if (choice.certificate && host.signedHere?.() && !rewrites({ ...choice, password: '', locked: false, split: null })) {
          const result = await host.prepare({ ...choice, certificate: false });
          status?.close();
          host.close(root);
          finish(result, choice.gov);
          return;
        }
        if (choice.certificate && host.signExport) {
          status?.close();
          host.close();
          const result = await host.signExport(choice);
          if (result) finish(result, choice.gov);
          return;
        }
        const result = await host.prepare(choice);
        status?.close();
        host.close(root); // only this window: another one opened meanwhile stays
        finish(result, choice.gov);
      } catch (error) {
        status?.close();
        host.close(root);
        host.onError(error);
      }
    });

    paint();
  };

  return { openDownload, downloadNow, lastFormat: () => lastFormat };
}
