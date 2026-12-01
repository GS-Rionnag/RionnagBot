import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

export function createFrontendServer({ root, apiOrigin }: { root: string; apiOrigin: string }) {
  const base = resolve(root);
  const api = new URL(apiOrigin);
  if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname)) throw new Error('API must use a loopback HTTP origin.');
  return createServer((req, res) => { void handle(req, res); });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
      const upstream = request(new URL(url.pathname + url.search, api), { method: req.method, headers: req.headers }, (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('API unavailable'); });
      req.pipe(upstream);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
    const candidate = resolve(base, `.${path}`);
    if (candidate !== base && !candidate.startsWith(base + sep)) { res.writeHead(404); res.end(); return; }
    let file = candidate;
    try { if (!(await stat(file)).isFile()) throw new Error('Not a file'); }
    catch {
      if (extname(path)) { res.writeHead(404); res.end(); return; }
      file = resolve(base, 'index.html');
    }
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    res.setHeader('x-content-type-options', 'nosniff');
    const stream = createReadStream(file);
    stream.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); });
    if (req.method === 'HEAD') { stream.destroy(); res.end(); } else stream.pipe(res);
  }
}
