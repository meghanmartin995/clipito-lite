import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true, port: 5173, fs: { allow: ['..'] } },
  preview: { host: true, port: 5173 },
  worker: { format: 'es' },
  build: {
    rolldownOptions: {
      input: {
        landing: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app/index.html'),
        firmar: resolve(__dirname, 'firmar/index.html'),
        ver: resolve(__dirname, 'ver/index.html'),
        legal: resolve(__dirname, 'legal.html'),
        privacidad: resolve(__dirname, 'privacidad.html'),
        cookies: resolve(__dirname, 'cookies.html'),
        condiciones: resolve(__dirname, 'condiciones.html'),
      },
    },
  },
  test: { environment: 'jsdom' },
});
