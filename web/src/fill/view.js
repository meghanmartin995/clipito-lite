/* What the person sees: the details window, the filled spots over a page, the text editor and the search marks.
   The prototype gives the window and the toast; the page texts come from the service and from index.js. */
import { coverBox, linesBox, placeOnSheet, validId } from './service.js';
import { fillIn, glow, scrollBehavior } from '../motion/index.js';
import { CONTACT_FORGET, CONTACTS_TITLE, FORGET_QUESTION, TOO_LONG_TITLE } from './strings.js';
import './fill.css';

/* what the browser's autofill calls each detail: Chrome and Safari offer the saved name, address, email and phone; DNI and IBAN have no standard name */
export const AUTOFILL = {
  name: { name: 'name', ac: 'name' },
  dni: { name: 'dni', ac: 'off' },
  address: { name: 'address', ac: 'street-address' },
  email: { name: 'email', ac: 'email' },
  phone: { name: 'tel', ac: 'tel' },
  iban: { name: 'iban', ac: 'off' },
};

export const DETAIL_LABELS = { name: 'Nombre', dni: 'DNI / NIE', address: 'Domicilio', email: 'Correo', phone: 'Teléfono', iban: 'IBAN' };
const EXAMPLES = {
  name: 'Laura Martín Ruiz', dni: '12345678Z', address: 'Calle del Pez 14, 28004 Madrid',
  email: 'laura@correo.es', phone: '600 000 000', iban: 'ES00 0000 0000 0000 0000 0000',
};
const ID_HINT = 'Revisa el DNI/NIE: la letra no coincide.';
const MISSING_TITLE = 'Falta este dato';

const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const muted = text => `<p class="muted" style="margin:-8px 0 0;font-size:12px">${text}</p>`;

/* The saved certificate in Tus datos: who and the issuer on one line (cut with «…», whole in the tooltip), the expiry under it. */
const certLine = summary => {
  const [, who = summary, day = ''] = summary.match(/^(.*), caduca (.+)$/) || [];
  return `<p class="muted dcert" title="${esc(summary)}"><span>Certificado: ${esc(who)}</span>${day ? `<span>Caduca el ${esc(day)}</span>` : ''}</p>`;
};

/* The fonts an edited text is drawn in, closest to the kind of font of the text it replaces (pdf/ readText); writer.js writes
   it in the same kind (Times, Helvetica or Courier). */
export const EDIT_FONTS = {
  serif: '"Times New Roman", Times, "Liberation Serif", serif',
  'sans-serif': 'Helvetica, Arial, "Liberation Sans", sans-serif',
  monospace: '"Courier New", Courier, "Liberation Mono", monospace',
};

/* Where the baseline of a font falls in a line box of line-height 1, in parts of the size from its top: the half-leading
   plus the ascent, as the browser lays it out. Measured once per font; typical values where the browser cannot measure. */
const baselines = new Map();
export function baselineIn(family, doc = document) {
  if (!baselines.has(family)) {
    let ascent = 0.9;
    let descent = 0.22;
    try {
      const ctx = doc.createElement('canvas').getContext('2d');
      ctx.font = `100px ${family}`;
      const m = ctx.measureText('Hg');
      if (m.fontBoundingBoxAscent > 0 && m.fontBoundingBoxDescent >= 0) {
        ascent = m.fontBoundingBoxAscent / 100;
        descent = m.fontBoundingBoxDescent / 100;
      }
    } catch { /* no canvas: typical values */ }
    baselines.set(family, (1 - ascent - descent) / 2 + ascent);
  }
  return baselines.get(family);
}

/* host: { modal(html) -> element, close(), push() } */
export function createFillView(host, root = document) {
  /* Olvidar asks first, in the same window: the row of buttons gives way to the question, Cancelar (back to the window)
     and Borrar. While it shows, Enter in a field presses nothing. */
  function askForget(s, onForget) {
    const row = s.querySelector('.actions');
    const en = root.documentElement.lang === 'en';
    row.hidden = true;
    const ask = root.createElement('div');
    ask.className = 'forgetask';
    ask.setAttribute('role', 'group');
    ask.setAttribute('aria-labelledby', 'dForgetQ');
    ask.innerHTML = `<p id="dForgetQ">${FORGET_QUESTION}</p><div class="actions"><button class="btn g" type="button" id="dForgetNo">Cancelar</button><button class="btn primary a-noi18n" type="button" id="dForgetYes">${en ? 'Delete' : 'Borrar'}</button></div>`;
    row.after(ask);
    const enter = e => { if (e.key === 'Enter' && !e.target.closest?.('button')) { e.preventDefault(); e.stopPropagation(); } };
    s.addEventListener('keydown', enter, true);
    ask.querySelector('#dForgetNo').onclick = () => {
      s.removeEventListener('keydown', enter, true);
      ask.remove();
      row.hidden = false;
      s.querySelector('#dForget')?.focus();
    };
    ask.querySelector('#dForgetYes').onclick = () => { host.close(); onForget(); };
    ask.querySelector('#dForgetNo').focus();
  }

  /* The window of the details. opts: { keys, edit, values, prefill, certificate, saved, onSave(entered), onForget(), onCancel() }:
     onCancel runs when the window closes without saving (Cancelar, Escape, a click outside or another window). */
  /* The saved contacts of the guided fill (#224), inside Tus datos: a name per line and Quitar. Nothing when there are none. */
  const contactList = contacts => (contacts?.length
    ? `<div class="contacts"><h3>${CONTACTS_TITLE}</h3><ul>${contacts.map(c => `<li><span>${esc(c.name || c.dni)}</span><button class="btn g sm" type="button" data-contact="${esc(c.id)}">${CONTACT_FORGET}</button></li>`).join('')}</ul></div>`
    : '');

  function openDetails({ keys, edit, values, prefill, certificate, saved, contacts = [], onSave, onForget, onCancel, onRemoveContact }) {
    const field = key => `<div class="field"><label for="d_${key}">${DETAIL_LABELS[key]}</label><input id="d_${key}" value="${esc(values[key] || (edit ? '' : prefill?.[key]) || '')}" placeholder="${EXAMPLES[key]}" name="${AUTOFILL[key].name}" autocomplete="${AUTOFILL[key].ac}"></div>`;
    const title = edit ? 'Tus datos' : keys.length === 1 ? 'Este documento pide 1 dato' : `Este documento pide ${keys.length} datos`;
    const note = edit && !saved ? 'Aún no hay nada guardado' : 'Se guardan solo en este navegador';
    const cert = edit && certificate ? certLine(certificate) : '';
    const forget = edit && saved ? '<button class="btn g" type="button" id="dForget" style="margin-right:auto">Olvidar</button>' : '';
    const privacy = edit ? `<p class="muted" style="margin:-4px 0 0;font-size:12px"><a href="/privacidad${root.documentElement.lang === 'en' ? '?lang=en' : ''}" target="_blank" rel="noopener" style="color:inherit">Privacidad</a></p>` : '';
    const s = host.modal(`<h2>${title}</h2>${muted(note)}${keys.map(field).join('')}${edit ? contactList(contacts) : ''}${privacy}
      ${cert}<div class="actions">${forget}<button class="btn g" type="button" id="dx">Cancelar</button><button class="btn primary" type="button" id="ds">${edit ? 'Guardar' : 'Rellenar'}</button></div>`);
    s.querySelector('input')?.focus();
    const save = s.querySelector('#ds');
    const anyValue = () => { if (!edit) save.disabled = ![...s.querySelectorAll('.field input')].some(i => i.value.trim()); };
    anyValue();
    s.querySelectorAll('.field input').forEach(i => i.addEventListener('input', anyValue));
    s.querySelector('#dx').onclick = host.close;
    s.querySelector('#dForget')?.addEventListener('click', () => askForget(s, onForget));
    s.querySelectorAll('[data-contact]').forEach(button => button.addEventListener('click', () => {
      onRemoveContact?.(button.dataset.contact);
      const item = button.closest('li');
      const list = item.closest('.contacts');
      item.remove();
      if (!list.querySelector('li')) list.remove();
    }));
    let kept = false;
    if (onCancel && s.parentNode) {
      const watch = new MutationObserver(() => {
        if (s.isConnected) return;
        watch.disconnect();
        if (!kept) onCancel();
      });
      watch.observe(s.parentNode, { childList: true });
    }
    save.onclick = () => {
      const dni = s.querySelector('#d_dni');
      if (dni && dni.value.trim() && !validId(dni.value)) {
        dni.classList.add('bad');
        dni.focus();
        s.querySelector('.idhint')?.remove();
        dni.insertAdjacentHTML('afterend', `<small class="idhint">${ID_HINT}</small>`);
        return;
      }
      const entered = Object.fromEntries(keys.map(key => [key, s.querySelector(`#d_${key}`).value.trim()]));
      kept = true;
      host.close();
      onSave(entered);
    };
  }

  const boxStyle = (rect, geo, size) => {
    const at = placeOnSheet(rect, geo, geo.rot);
    return {
      left: `${at.left}%`, top: `${at.top}%`, width: `${at.width}%`, height: `${at.height}%`,
      fontSize: size ? `${size * at.cqw}cqw` : '', transform: at.rotate ? `rotate(${at.rotate}deg)` : '',
    };
  };

  /* Lays a fitted fill out on its span: the rect of its lines, its size, and whether it takes several lines or is cut
     (a value that does not fit whole, marked and shown up to its last line with «…»). */
  const layOut = (span, fitted, geo) => {
    const lines = fitted.lines?.length ?? 1;
    span.classList.toggle('multi', lines > 1);
    span.classList.toggle('cut', Boolean(fitted.cut));
    span.style.setProperty('--lines', String(lines));
    span.title = fitted.cut ? TOO_LONG_TITLE : fitted.value || fitted.theirs || fitted.skipped ? '' : MISSING_TITLE;
    Object.assign(span.style, boxStyle(fitted.kind === 'field' ? fitted : { ...fitted, ...linesBox(fitted) }, geo, fitted.size));
  };

  /* A one-line value is checked where the browser really put it: its text should end about .03 em under its box (the box ends
     .2 em under the label's baseline, Helvetica's descent is .23 em). When it sits off by more than a third of a line (a Safari on
     the author's Mac drew values one line below their labels, 17 Dec, which no other WebKit did), it is moved back by that much.
     In em, so a zoom keeps it; never on a turned page or a value of several lines. */
  /* Since 17 Dec it measures the baseline itself: a copy of the span, laid out the same, carries a zero-size mark at the end of
     its text, and the mark's bottom edge is where the browser put the baseline. The value is moved by however far that is from
     .2 em above the box's bottom (the label's baseline), so it lands on the line in any browser and with any font metrics;
     Chrome measures 0 and moves nothing. While the span is being typed in, the last move stays; it is measured again on blur.
     Any move over .05 px is made: WebKit's column layout drops values about .06 em, which at a small size stayed under the old
     half-pixel threshold and showed under the line (21 Dec). */
  const settle = span => {
    if (!span.isConnected || span.dataset.kind !== 'gap' || span.classList.contains('multi') || span.classList.contains('cut') || span.style.transform) return;
    if (root.activeElement === span) return;
    if (!span.textContent.trim()) { span.style.translate = ''; return; }
    span.style.translate = '';
    const copy = span.cloneNode(false);
    copy.removeAttribute('contenteditable');
    copy.setAttribute('aria-hidden', 'true');
    copy.style.visibility = 'hidden';
    copy.style.pointerEvents = 'none';
    const text = root.createElement('span');
    text.style.font = 'inherit';
    text.textContent = span.textContent;
    const mark = root.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline;';
    text.append(mark);
    copy.append(text);
    span.after(copy);
    const base = mark.getBoundingClientRect().bottom;
    const box = copy.getBoundingClientRect();
    const em = parseFloat(root.defaultView?.getComputedStyle(copy).fontSize) || 0;
    copy.remove();
    if (!box.height || !em || !Number.isFinite(base)) return;
    const off = base - (box.bottom - 0.2 * em);
    if (Math.abs(off) > 0.05) span.style.translate = `0 ${(-off / em).toFixed(3)}em`;
  };
  const settleSoon = span => (root.defaultView?.requestAnimationFrame ?? (f => setTimeout(f, 0)))(() => settle(span));
  // a value whose box changes size (a zoom, a font that came late, the sheet drawn at another width) is measured again
  const RO = root.defaultView?.ResizeObserver;
  const resized = RO ? new RO(entries => entries.forEach(e => settleSoon(e.target))) : null;

  const layerOf = sheet => {
    const content = sheet.firstElementChild;
    let layer = content.querySelector(':scope > .filllayer');
    if (!layer) {
      layer = root.createElement('div');
      layer.className = 'filllayer';
      content.appendChild(layer);
    }
    return layer;
  };

  /* A spot holds one line of text: the <br> or <div> Safari puts in an editable span while typing (a <br> when it is
     emptied, line breaks of a paste) goes, as one text with the caret at its end. */
  const plainText = span => {
    if (![...span.childNodes].some(node => node.nodeType !== 3)) return;
    span.textContent = span.textContent.replace(/[\r\n]+/g, ' ');
    if (root.activeElement !== span) return;
    const caret = root.createRange();
    caret.selectNodeContents(span);
    caret.collapse(false);
    root.getSelection()?.removeAllRanges();
    root.getSelection()?.addRange(caret);
  };

  /* The invisible place to grab a value by: the value's box, at least 24 px each way, centred on it. */
  const placeGrip = (grip, fitted, geo) => {
    const at = placeOnSheet(fitted.kind === 'field' ? fitted : { ...fitted, ...linesBox(fitted) }, geo, geo.rot);
    Object.assign(grip.style, {
      left: `${at.left + at.width / 2}%`, top: `${at.top + at.height / 2}%`,
      width: `max(${at.width}%, 24px)`, height: `max(${at.height}%, 24px)`,
    });
  };
  const layOutAt = (span, grip, fitted, dx, dy, geo) => {
    const moved = { ...fitted, x: fitted.x + dx, y: fitted.y + dy, base: fitted.base + dy };
    Object.assign(span.style, boxStyle(fitted.kind === 'field' ? moved : { ...moved, ...linesBox(moved) }, geo, fitted.size));
    placeGrip(grip, moved, geo);
  };

  /* The caret in a value at x on the screen, as a range: between the letters there, before the first or after the last.
     Asked at the middle of its letters' height, as a line of the value has no height of its own in Chrome. */
  const caretIn = (span, x) => {
    const range = root.createRange();
    range.selectNodeContents(span);
    const text = [...span.childNodes].find(node => node.nodeType === 3);
    const box = text && range.getBoundingClientRect();
    range.collapse(!(box && x > box.left));
    if (!box || x <= box.left || x >= box.right) return range;
    const y = (box.top + box.bottom) / 2;
    const at = root.caretRangeFromPoint?.(x, y) ?? (pos => {
      if (!pos) return null;
      const r = root.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      return r;
    })(root.caretPositionFromPoint?.(x, y));
    return at && at.startContainer === text ? at : range;
  };

  /* A screen move of dx, dy pixels on a sheet of rect, in points of the page as it is stored (not turned). */
  const toPoints = (dx, dy, rect, geo) => {
    const [sw, sh] = geo.rot % 180 ? [geo.h, geo.w] : [geo.w, geo.h];
    const u = (dx / rect.width) * sw;
    const v = (dy / rect.height) * sh;
    return geo.rot === 90 ? [v, u] : geo.rot === 180 ? [-u, v] : geo.rot === 270 ? [-v, -u] : [u, -v];
  };

  /* Drags a value with the mouse or a finger, like a placed item: past 3 px it follows the pointer and drop(dx, dy) gets
     the move in points. A press that does not move puts the caret there, as a click would. While the value is being typed
     in, a press selects its text instead. Not while an item is being placed. */
  function dragFill(e, span, geo, { preview, drop }) {
    if (e.button !== 0 || span.closest('.placing') || root.body?.classList.contains('placing')) return;
    if (e.target === span && root.activeElement === span) return;
    e.preventDefault();
    e.stopPropagation();
    const sheet = span.closest('.sheet');
    const rect = (sheet ?? span).getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    let moved = false;
    let last = [0, 0];
    const win = root.defaultView;
    const mv = ev => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      if (!moved) { moved = true; span.classList.add('dragging'); span.blur(); }
      last = toPoints(ev.clientX - sx, ev.clientY - sy, rect, geo);
      preview(...last);
    };
    const up = ev => {
      win.removeEventListener('pointermove', mv);
      win.removeEventListener('pointerup', up);
      win.removeEventListener('pointercancel', up);
      span.classList.remove('dragging');
      if (moved) return drop(...last);
      if (ev.type === 'pointercancel') return;
      span.focus();
      const range = caretIn(span, ev.clientX);
      root.getSelection()?.removeAllRanges();
      root.getSelection()?.addRange(range);
    };
    win.addEventListener('pointermove', mv);
    win.addEventListener('pointerup', up);
    win.addEventListener('pointercancel', up);
  }

  /* Draws the fills and the edits of one page over its sheet. geo: { w, h, rot }. hooks.input(fill, value) tells a typed value. */
  function decorate(sheet, geo, { fills, edits, hooks, refit, lines = { marks: [], at: {} } }) {
    const layer = layerOf(sheet);
    // the lines of a template with placeholders filled: the printed rest of the line covered and drawn again after each value
    for (const mark of lines.marks) {
      if (mark.kind === 'cover') {
        const cover = root.createElement('div');
        cover.className = 'cover';
        Object.assign(cover.style, boxStyle(mark, geo));
        layer.append(cover);
        continue;
      }
      const family = EDIT_FONTS[mark.font] ?? EDIT_FONTS['sans-serif'];
      const text = root.createElement('span');
      text.className = 'edited relaid';
      text.textContent = mark.text;
      text.style.fontFamily = family;
      Object.assign(text.style, boxStyle({ x: mark.x, y: mark.y - (1 - baselineIn(family)) * mark.size, w: mark.w ?? mark.text.length * mark.size * 0.5, h: mark.size }, geo, mark.size));
      layer.append(text);
    }
    for (const edit of edits) {
      const family = EDIT_FONTS[edit.font] ?? EDIT_FONTS['sans-serif'];
      // a box one size tall (line-height 1) placed so the font's baseline is the original's
      const box = { x: edit.x, y: edit.y - (1 - baselineIn(family)) * edit.size, w: edit.w, h: edit.size };
      const cover = root.createElement('div');
      cover.className = 'cover';
      Object.assign(cover.style, boxStyle(coverBox(edit), geo));
      if (edit.bg?.color) cover.style.backgroundColor = `rgb(${edit.bg.color.join(' ')})`;
      if (edit.bg?.patch) cover.style.backgroundImage = `url("${edit.bg.patch}")`;
      const text = root.createElement('span');
      text.className = 'edited';
      text.dataset.item = String(edit.item);
      text.textContent = edit.text;
      text.style.fontFamily = family;
      Object.assign(text.style, boxStyle(box, geo, edit.size));
      layer.append(cover, text);
    }
    for (const placed of fills) {
      const laid = lines.at[placed.id];
      // a placeholder's value goes where its line was laid out again
      let fill = laid ? { ...placed, x: laid.x, w: laid.w + 2, size: laid.size, full: laid.size, base: laid.base, y: laid.base - 0.2 * laid.size, h: 1.2 * laid.size } : placed;
      const span = root.createElement('span');
      span.className = `blank fillspot${fill.value || fill.theirs || fill.skipped ? '' : ' missing'}`;
      span.dataset.k = fill.key;
      span.setAttribute('contenteditable', 'plaintext-only');
      span.spellcheck = false;
      span.dataset.kind = fill.kind;
      span.textContent = fill.value;
      let shown = fill;
      const show = fitted => { shown = fitted; layOut(span, fitted, geo); if (grip) placeGrip(grip, fitted, geo); };
      // a value in a small blank gets a wider, invisible place to grab it by (at least 24 px), under every value of the page
      const grip = fill.kind === 'field' ? null : root.createElement('span');
      if (grip) {
        grip.className = 'fillgrip';
        grip.setAttribute('aria-hidden', 'true');
        layer.prepend(grip);
      }
      show(fill);
      span.addEventListener('input', () => {
        if (!span._pushed) { span._pushed = true; host.push(); }
        plainText(span);
        const value = span.textContent.trim();
        span.classList.toggle('missing', !value && !fill.theirs);
        hooks.input(fill, value);
        fill = { ...fill, value };
        if (refit) show(value ? refit(fill) : { ...fill, size: fill.full ?? fill.size, lines: [value], lift: 0, cut: false });
        settleSoon(span);
      });
      span.addEventListener('blur', () => { span._pushed = false; settleSoon(span); });
      span.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); span.blur(); } });
      layer.appendChild(span);
      if (grip && hooks.move) {
        const moveBy = (dx, dy) => {
          fill = { ...fill, x: fill.x + dx, y: fill.y + dy, base: fill.base + dy, ...(fill.room ? { room: { ...fill.room, top: fill.room.top + dy, bottom: fill.room.bottom + dy } } : {}) };
          return { ...shown, x: shown.x + dx, y: shown.y + dy, base: shown.base + dy };
        };
        const start = e => dragFill(e, span, geo, {
          preview: (dx, dy) => layOutAt(span, grip, shown, dx, dy, geo),
          drop: (dx, dy) => { host.push(); hooks.move(fill, dx, dy, !span.isConnected); show(moveBy(dx, dy)); settleSoon(span); },
        });
        span.addEventListener('pointerdown', start);
        grip.addEventListener('pointerdown', start);
      }
      settleSoon(span);
      root.fonts?.ready?.then(() => settleSoon(span));
      resized?.observe(span);
    }
  }

  /* The filled spots come in one after another. */
  function typeIn(keys = null) {
    const spots = [...root.querySelectorAll('#pages .fillspot')];
    fillIn(keys ? spots.filter(spot => keys.has(spot.dataset.k)) : spots);
  }

  /* A brief glow on the spots of some details. */
  function glowSpots(keys, { scroll = false } = {}) {
    const spots = [...root.querySelectorAll('#pages .fillspot')].filter(b => keys.includes(b.dataset.k));
    if (scroll) spots[0]?.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
    glow(spots);
  }

  /* A brief glow on the edited texts of some items. */
  function glowEdits(items) {
    glow([...root.querySelectorAll('#pages .filllayer .edited')].filter(t => items.includes(Number(t.dataset.item))));
  }

  function flash(keys) {
    root.querySelectorAll('#pages .fillspot').forEach(b => {
      if (!keys.includes(b.dataset.k)) return;
      b.classList.add('hl');
      b.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
      setTimeout(() => b.classList.remove('hl'), 1500);
    });
  }

  /* Takes the person to the first value that does not fit whole, to edit it: scrolled to, lit and focused with the caret at its end. */
  function showCut() {
    const b = root.querySelector('#pages .fillspot.cut');
    if (!b) return;
    b.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
    b.classList.add('hl');
    setTimeout(() => b.classList.remove('hl'), 1500);
    b.focus();
    const caret = root.createRange();
    caret.selectNodeContents(b);
    caret.collapse(false);
    root.getSelection()?.removeAllRanges();
    root.getSelection()?.addRange(caret);
  }

  /* Marks the boxes of the matches over sheet number index; returns the first mark. */
  function showHits(index, geo, boxes) {
    const sheet = root.querySelectorAll('#pages .sheet')[index];
    if (!sheet) return null;
    const layer = layerOf(sheet);
    let first = null;
    for (const box of boxes) {
      const mark = root.createElement('mark');
      mark.className = 'hit';
      Object.assign(mark.style, boxStyle(box, geo));
      layer.appendChild(mark);
      first ||= mark;
    }
    return first;
  }

  function clearHits() {
    root.querySelectorAll('#pages mark.hit').forEach(m => m.remove());
  }

  /* A click (not a selection) on a text of a page opens it for editing in its place.
     api: { idle(), begin(sheetIndex, item) -> { text } | null, commit(sheetIndex, item, text) } */
  function bindTextEditing(api) {
    root.addEventListener('click', e => {
      const span = e.target.closest?.('#pages .pdftext span[data-item], #pages .filllayer .edited:not(.relaid)');
      if (!span || e.detail > 1 || span.hasAttribute('contenteditable') || String(root.getSelection?.() ?? '') || !api.idle()) return;
      const sheetIndex = [...root.querySelectorAll('#pages .sheet')].indexOf(span.closest('.sheet'));
      const item = Number(span.dataset.item);
      const start = api.begin(sheetIndex, item);
      if (!start) return;
      const before = span.textContent;
      let finished = false;
      const finish = keep => {
        if (finished) return;
        finished = true;
        const text = span.textContent;
        span.removeAttribute('contenteditable');
        span.classList.remove('editing');
        span.textContent = before;
        if (keep && text !== start.text) api.commit(sheetIndex, item, text);
      };
      span.textContent = start.text;
      span.setAttribute('contenteditable', 'plaintext-only');
      span.classList.add('editing');
      span.focus();
      const caret = root.createRange();
      caret.selectNodeContents(span);
      caret.collapse(false);
      root.getSelection().removeAllRanges();
      root.getSelection().addRange(caret);
      span.addEventListener('keydown', k => {
        if (k.key !== 'Enter' && k.key !== 'Escape') return;
        k.preventDefault();
        k.stopPropagation();
        finish(k.key === 'Enter');
        span.blur();
      });
      span.addEventListener('blur', () => finish(true), { once: true });
    });
  }

  return { openDetails, decorate, typeIn, glowSpots, glowEdits, flash, showCut, showHits, clearHits, bindTextEditing };
}
