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
      },
    },
  },
  test: { environment: 'jsdom' },
});
