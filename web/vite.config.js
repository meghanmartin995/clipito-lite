import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true, port: 5173, fs: { allow: ['..'] } },
  preview: { host: true, port: 5173 },
  worker: { format: 'es' },
  test: { environment: 'jsdom' },
});
