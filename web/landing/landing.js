import { STRINGS } from './strings.js';

export function langFrom(search) {
  return new URLSearchParams(search).get('lang') === 'en' ? 'en' : 'es';
}

export function applyLang(doc, lang) {
  doc.documentElement.lang = lang;
  for (const el of doc.querySelectorAll('[data-l]')) {
    const text = STRINGS[lang][el.dataset.l];
    if (text !== undefined) el.textContent = text;
  }
  const en = lang === 'en';
  const open = doc.querySelector('[data-l="open"]');
  if (open) open.setAttribute('href', en ? '/app/?lang=en' : '/app/');
  for (const el of doc.querySelectorAll('[data-lang]')) el.hidden = el.dataset.lang !== lang;
  const h1 = doc.querySelector(`[data-lang="${lang}"] h1`);
  if (h1) doc.title = `${h1.textContent} · Clipito Lite`;
  for (const a of doc.querySelectorAll('[data-keep-lang]')) {
    const base = a.dataset.keepLang || a.getAttribute('href').split('?')[0];
    a.dataset.keepLang = base;
    a.setAttribute('href', en ? `${base}?lang=en` : base);
  }
  const sw = doc.querySelector('[data-lang-switch]');
  if (sw) {
    const path = doc.location?.pathname || '/';
    sw.setAttribute('href', en ? path : `${path}?lang=en`);
    sw.textContent = en ? 'Español' : 'English';
  }
}

if (typeof document !== 'undefined') applyLang(document, langFrom(location.search));
