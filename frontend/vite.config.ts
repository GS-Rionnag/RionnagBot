import { defineConfig } from 'vite';

/** In development the API runs beside Vite; both stay on one origin, as in production. */
const api = process.env.FRONTEND_API_ORIGIN;

export default defineConfig({
  build: {
    rolldownOptions: {
      // Libraries mark client modules for server rendering, which this app does not do.
      onwarn: (warning, handle) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') handle(warning);
      }
    }
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: api ? { '/api': api, '/auth': api } : undefined
  }
});
