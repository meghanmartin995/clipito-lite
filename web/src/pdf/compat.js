/* Polyfills of the APIs pdf.js uses that the target browsers (Chrome/Edge 120+, Safari 16.4+, Firefox ESR 115/128) may lack.
   Evaluated in the page and in the pdf.js worker before pdf.js. Each one installs only if missing, never over a native one. */
const proto = Uint8Array.prototype;

function define(target, key, value) {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
}

function install(target, key, value) {
  if (target && !(key in target)) define(target, key, value);
}

if (!proto.toHex) {
  Object.defineProperty(proto, 'toHex', {
    configurable: true,
    writable: true,
    value: function toHex() {
      let out = '';
      for (let i = 0; i < this.length; i++) out += this[i].toString(16).padStart(2, '0');
      return out;
    },
  });
}

if (!proto.toBase64) {
  Object.defineProperty(proto, 'toBase64', {
    configurable: true,
    writable: true,
    value: function toBase64() {
      let bin = '';
      for (let i = 0; i < this.length; i += 0x8000) bin += String.fromCharCode.apply(null, this.subarray(i, i + 0x8000));
      return btoa(bin);
    },
  });
}

if (!Uint8Array.fromBase64) {
  Object.defineProperty(Uint8Array, 'fromBase64', {
    configurable: true,
    writable: true,
    value: function fromBase64(text) {
      const bin = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    },
  });
}

if (!Uint8Array.fromHex) {
  Object.defineProperty(Uint8Array, 'fromHex', {
    configurable: true,
    writable: true,
    value: function fromHex(text) {
      const s = String(text);
      if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new SyntaxError('Invalid hex string');
      const out = new Uint8Array(s.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
      return out;
    },
  });
}

/* Map / WeakMap upsert */
for (const C of [Map, WeakMap]) {
  install(C.prototype, 'getOrInsert', function getOrInsert(key, value) {
    if (!this.has(key)) this.set(key, value);
    return this.get(key);
  });
  install(C.prototype, 'getOrInsertComputed', function getOrInsertComputed(key, callback) {
    if (!this.has(key)) this.set(key, callback(key));
    return this.get(key);
  });
}

/* Math.sumPrecise: Neumaier compensated sum */
install(Math, 'sumPrecise', function sumPrecise(items) {
  let sum = 0;
  let comp = 0;
  let plain = -0;
  let count = 0;
  for (const x of items) {
    if (typeof x !== 'number') throw new TypeError('Math.sumPrecise expects numbers');
    count++;
    plain += x;
    const t = sum + x;
    comp += Math.abs(sum) >= Math.abs(x) ? sum - t + x : x - t + sum;
    sum = t;
  }
  if (!count) return -0;
  return Number.isFinite(plain) ? sum + comp : plain;
});

/* Iterator global and helpers on %IteratorPrototype% */
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
if (typeof globalThis.Iterator !== 'function') {
  const Iterator = function Iterator() {
    if (new.target === undefined || new.target === Iterator) throw new TypeError('Abstract class Iterator not directly constructable');
  };
  Object.defineProperty(Iterator, 'prototype', { value: iteratorProto, writable: false, enumerable: false, configurable: false });
  define(iteratorProto, 'constructor', Iterator);
  define(globalThis, 'Iterator', Iterator);
}

const callable = fn => {
  if (typeof fn !== 'function') throw new TypeError(`${String(fn)} is not a function`);
  return fn;
};
const count = n => {
  const v = Number(n);
  if (Number.isNaN(v) || v < 0) throw new RangeError('count must be a non-negative number');
  return v;
};
const helpers = {
  map(fn) {
    callable(fn);
    const self = this;
    return (function* map() { let i = 0; for (const v of { [Symbol.iterator]: () => self }) yield fn(v, i++); })();
  },
  filter(fn) {
    callable(fn);
    const self = this;
    return (function* filter() { let i = 0; for (const v of { [Symbol.iterator]: () => self }) if (fn(v, i++)) yield v; })();
  },
  flatMap(fn) {
    callable(fn);
    const self = this;
    return (function* flatMap() { let i = 0; for (const v of { [Symbol.iterator]: () => self }) yield* fn(v, i++); })();
  },
  take(limit) {
    const n = count(limit);
    const self = this;
    return (function* take() {
      if (n === 0) { self.return?.(); return; }
      let i = 0;
      for (const v of { [Symbol.iterator]: () => self }) { yield v; if (++i >= n) return; }
    })();
  },
  drop(limit) {
    const n = count(limit);
    const self = this;
    return (function* drop() { let i = 0; for (const v of { [Symbol.iterator]: () => self }) if (i++ >= n) yield v; })();
  },
  toArray() {
    return [...{ [Symbol.iterator]: () => this }];
  },
  forEach(fn) {
    callable(fn);
    let i = 0;
    for (const v of { [Symbol.iterator]: () => this }) fn(v, i++);
  },
  some(fn) {
    callable(fn);
    let i = 0;
    for (const v of { [Symbol.iterator]: () => this }) if (fn(v, i++)) return true;
    return false;
  },
  every(fn) {
    callable(fn);
    let i = 0;
    for (const v of { [Symbol.iterator]: () => this }) if (!fn(v, i++)) return false;
    return true;
  },
  find(fn) {
    callable(fn);
    let i = 0;
    for (const v of { [Symbol.iterator]: () => this }) if (fn(v, i++)) return v;
    return undefined;
  },
  reduce(fn, ...init) {
    callable(fn);
    let i = 0;
    let acc;
    const it = { [Symbol.iterator]: () => this };
    if (init.length) acc = init[0];
    for (const v of it) {
      if (i === 0 && !init.length) acc = v;
      else acc = fn(acc, v, i);
      i++;
    }
    if (i === 0 && !init.length) throw new TypeError('Reduce of empty iterator with no initial value');
    return acc;
  },
};
for (const [name, fn] of Object.entries(helpers)) install(iteratorProto, name, fn);

/* Promise */
install(Promise, 'try', function promiseTry(fn, ...args) {
  return new Promise(resolve => resolve(fn(...args)));
});
install(Promise, 'withResolvers', function withResolvers() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
});

/* URL.parse */
install(URL, 'parse', function parse(url, base) {
  try {
    return base === undefined ? new URL(url) : new URL(url, base);
  } catch {
    return null;
  }
});

/* Response / Blob bytes */
const bytesOf = function bytes() {
  return this.arrayBuffer().then(buffer => new Uint8Array(buffer));
};
if (typeof Response !== 'undefined') install(Response.prototype, 'bytes', bytesOf);
if (typeof Blob !== 'undefined') install(Blob.prototype, 'bytes', bytesOf);

/* ArrayBuffer.prototype.transferToFixedLength */
install(ArrayBuffer.prototype, 'transferToFixedLength', function transferToFixedLength(newLength) {
  const length = newLength === undefined ? this.byteLength : newLength;
  const out = new ArrayBuffer(length);
  new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
  try { structuredClone(this, { transfer: [this] }); } catch { /* cannot detach: the copy is still valid */ }
  return out;
});

/* Set.prototype.intersection */
install(Set.prototype, 'intersection', function intersection(other) {
  const out = new Set();
  if (this.size <= other.size) {
    for (const v of this) if (other.has(v)) out.add(v);
  } else {
    for (const v of other.keys()) if (this.has(v)) out.add(v);
  }
  return out;
});

/* AbortSignal.any */
if (typeof AbortSignal !== 'undefined') {
  install(AbortSignal, 'any', function any(signals) {
    const controller = new AbortController();
    const list = [...signals];
    const done = list.find(s => s.aborted);
    if (done) {
      controller.abort(done.reason);
      return controller.signal;
    }
    const onAbort = event => {
      for (const s of list) s.removeEventListener('abort', onAbort);
      controller.abort(event.target.reason);
    };
    for (const s of list) s.addEventListener('abort', onAbort);
    return controller.signal;
  });
}

/* ReadableStream async iteration */
if (typeof ReadableStream !== 'undefined') {
  const streamValues = async function* values(options) {
    const reader = this.getReader();
    let finished = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) { finished = true; return; }
        yield value;
      }
    } catch (error) {
      finished = true;
      throw error;
    } finally {
      if (!finished && !options?.preventCancel) await reader.cancel();
      reader.releaseLock();
    }
  };
  install(ReadableStream.prototype, 'values', streamValues);
  install(ReadableStream.prototype, Symbol.asyncIterator, streamValues);
}
