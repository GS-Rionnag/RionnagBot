import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFrontendServer } from './server.ts';

const port = Number(process.env.FRONTEND_PORT);
const apiOrigin = process.env.FRONTEND_API_ORIGIN;
if (!Number.isInteger(port) || port < 1 || port > 65535 || !apiOrigin) {
  throw new Error('Set FRONTEND_PORT and FRONTEND_API_ORIGIN to the local API origin.');
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), 'dist');
const server = createFrontendServer({ root, apiOrigin });
server.listen(port, '127.0.0.1', () => console.log(`Frontend listening on 127.0.0.1:${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close());
process.on('message', (message) => {
  if ((message as { type?: unknown } | null)?.type === 'shutdown') server.close(() => process.exit(0));
});
if (process.send) process.on('disconnect', () => server.close(() => process.exit(0)));
