/* Test helper: polyfills pdf.js 6 needs and Node may lack. Import it before pdf.js. */
import '../pdf/compat.js';
Math.sumPrecise ??= list => [...list].reduce((a, b) => a + b, 0);
for (const C of [Map, WeakMap]) {
  C.prototype.getOrInsert ??= function (k, v) { if (!this.has(k)) this.set(k, v); return this.get(k); };
  C.prototype.getOrInsertComputed ??= function (k, f) { if (!this.has(k)) this.set(k, f(k)); return this.get(k); };
}
