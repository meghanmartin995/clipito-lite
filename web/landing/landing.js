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
  for (const open of doc.querySelectorAll('a[data-l="open"]')) {
    open.setAttribute('href', en ? '/app/?lang=en' : '/app/');
  }
  for (const el of doc.querySelectorAll('[data-l-label]')) {
    const text = STRINGS[lang][el.dataset.lLabel];
    if (text !== undefined) el.setAttribute('aria-label', text);
  }
  for (const el of doc.querySelectorAll('[data-lang]')) el.hidden = el.dataset.lang !== lang;
  const h1 = doc.querySelector(`[data-lang="${lang}"] h1`);
  if (h1) doc.title = `${h1.textContent} · Clipito Lite`;
  for (const link of doc.querySelectorAll('[data-keep-lang]')) {
    const base = link.dataset.keepLang || link.getAttribute('href').split('?')[0];
    link.dataset.keepLang = base;
    link.setAttribute('href', en ? `${base}?lang=en` : base);
  }
  const sw = doc.querySelector('[data-lang-switch]');
  if (sw) {
    const path = doc.location?.pathname || '/';
    sw.setAttribute('href', en ? path : `${path}?lang=en`);
    sw.textContent = en ? 'Español' : 'English';
  }
}

export function startMotion(doc, win) {
  if (!win.IntersectionObserver || !win.matchMedia) return false;
  if (win.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  doc.documentElement.classList.add('js');

  const reveal = new win.IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      reveal.unobserve(entry.target);
    }
  }, { threshold: 0.12 });
  for (const el of doc.querySelectorAll('.rv')) reveal.observe(el);

  const tabs = new Map();
  for (const tab of doc.querySelectorAll('.itab[data-sheet]')) tabs.set(tab.dataset.sheet, tab);
  const current = new win.IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      for (const [id, tab] of tabs) tab.classList.toggle('on', id === entry.target.id);
    }
  }, { rootMargin: '-35% 0px -55% 0px' });
  for (const id of tabs.keys()) {
    const sheet = doc.getElementById(id);
    if (sheet) current.observe(sheet);
  }

  const demo = doc.querySelector('.demo');
  if (demo) {
    const play = new win.IntersectionObserver((entries) => {
      for (const entry of entries) demo.classList.toggle('play', entry.isIntersecting);
    }, { threshold: 0.3 });
    play.observe(demo);
  }
  return true;
}

if (typeof document !== 'undefined') {
  applyLang(document, langFrom(location.search));
  startMotion(document, window);
}
