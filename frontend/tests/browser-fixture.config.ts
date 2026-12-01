import { mergeConfig, type ProxyOptions } from 'vite';
import config from '../vite.config.ts';

const frontendOrigins = new Set(['http://127.0.0.1:5282', 'http://localhost:5282']);
const backend = 'http://127.0.0.1:5281';
const fixture: ProxyOptions = {
  target: backend,
  configure(proxy) {
    proxy.on('proxyReq', (request, original) => {
      // The isolated fixture expects its listening address as Origin. Leave foreign origins intact.
      if (original.headers.origin && frontendOrigins.has(original.headers.origin)) {
        request.setHeader('origin', backend);
      }
    });
  }
};

export default mergeConfig(config, {
  server: { port: 5282, proxy: { '/api': fixture, '/auth': fixture, '/__fixture': fixture } }
});
