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
  const sw = doc.querySelector('[data-lang-switch]');
  if (sw) {
    sw.setAttribute('href', en ? '/' : '/?lang=en');
    sw.textContent = en ? 'Español' : 'English';
  }
}

if (typeof document !== 'undefined') applyLang(document, langFrom(location.search));
