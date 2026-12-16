/* Which pages a download takes: a range such as «1-3, 5», and the parts of a split. Pure functions. */

/* 0-based indexes of a range like «1-3, 5» in a document of count pages, in the order written and without repeats;
   null when a part is not a page number or a range of them, or is outside the document. */
export function parseRange(text, count) {
  const parts = String(text ?? '').split(/[,;]/).map(p => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const out = [];
  for (const part of parts) {
    const m = part.match(/^(\d+)\s*(?:[-–—]\s*(\d+))?$/);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b < a || b > count) return null;
    for (let n = a; n <= b; n++) if (!out.includes(n - 1)) out.push(n - 1);
  }
  return out;
}

/* The parts of a split of count pages: [{ label, pages }] with 0-based indexes; null with no split (or a single page),
   false when the ranges cannot be read. mode: 'each' | 'every' (arg: pages per part) | 'ranges' (arg: «1-3, 4-6»). */
export function splitGroups(mode, arg, count) {
  if (!mode || count < 2) return null;
  const pad = n => String(n).padStart(String(count).length, '0');
  if (mode === 'each') return Array.from({ length: count }, (_, i) => ({ label: pad(i + 1), pages: [i] }));
  if (mode === 'every') {
    const n = Number.parseInt(arg, 10);
    if (!(n >= 1)) return false;
    const out = [];
    for (let i = 0; i < count; i += n) {
      const end = Math.min(count, i + n);
      out.push({ label: end - i > 1 ? `${pad(i + 1)}-${pad(end)}` : pad(i + 1), pages: Array.from({ length: end - i }, (_, k) => i + k) });
    }
    return out;
  }
  const out = [];
  for (const part of String(arg ?? '').split(/[,;]/).map(p => p.trim()).filter(Boolean)) {
    const pages = parseRange(part, count);
    if (!pages) return false;
    out.push({ label: part.replace(/\s+/g, '').replace(/[–—]/g, '-'), pages });
  }
  return out.length ? out : false;
}
