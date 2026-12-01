import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: fileURLToPath(new URL('../app/static', import.meta.url)),
  server: {
    host: '127.0.0.1',
    strictPort: true,
    proxy: process.env.FRONTEND_API_TARGET
      ? { '/api': process.env.FRONTEND_API_TARGET, '/auth': process.env.FRONTEND_API_TARGET }
      : undefined
  }
});
