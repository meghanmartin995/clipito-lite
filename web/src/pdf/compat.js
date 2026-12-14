/* Minimal polyfills of the Uint8Array hex/base64 methods pdf.js uses. Each one installs only if missing. */
const proto = Uint8Array.prototype;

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
