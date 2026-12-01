/**
 * The website: the built React app, with API and sign-in requests passed to the backend so the
 * browser sees one origin.
 */
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

const guards = {
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    // Motion writes positions into style attributes.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://cdn.discordapp.com",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; '),
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin'
};

export function createFrontendServer({ root, apiOrigin, apiTimeoutMs = 30_000 }: {
  root: string; apiOrigin: string;
  /** How long the API may take to answer before the browser is told it did not. */
  apiTimeoutMs?: number;
}) {
  const base = resolve(root);
  const hashed = resolve(base, 'assets') + sep;
  const api = new URL(apiOrigin);
  if (api.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname)) {
    throw new Error('API must use a loopback HTTP origin.');
  }
  return createServer((req, res) => {
    // Whatever goes wrong with one request must not take the site down for everyone.
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // A request target is not always an address Node can read: answer it, do not crash on it.
    let url: URL;
    try { url = new URL(req.url ?? '/', 'http://localhost'); } catch { res.writeHead(400); res.end(); return; }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
      const upstream = request(
        new URL(url.pathname + url.search, api),
        { method: req.method, headers: req.headers, timeout: apiTimeoutMs },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers);
          response.pipe(res);
          // The browser went away: stop reading from the API.
          res.on('close', () => response.destroy());
        }
      );
      const unreachable = (status: number) => {
        // Half an answer cannot be turned into a clean error: end the connection.
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'RIONNAG didn’t answer. Try again in a moment.' }));
      };
      upstream.on('timeout', () => { upstream.destroy(); unreachable(504); });
      upstream.on('error', () => unreachable(502));
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    for (const [name, value] of Object.entries(guards)) res.setHeader(name, value);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let path: string;
    try { path = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end(); return; }
    const candidate = resolve(base, `.${path}`);
    if (candidate !== base && !candidate.startsWith(base + sep)) { res.writeHead(404); res.end(); return; }
    let file = candidate;
    try { if (!(await stat(file)).isFile()) throw new Error('Not a file'); }
    catch {
      // A missing file stays missing; any other path is a page of the app.
      if (extname(path)) { res.writeHead(404); res.end(); return; }
      file = resolve(base, 'index.html');
    }
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    // Only files named after their contents may be kept; the rest must be asked for again.
    res.setHeader('cache-control', file.startsWith(hashed) ? 'public, max-age=31536000, immutable' : 'no-cache');
    const stream = createReadStream(file);
    stream.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); });
    if (req.method === 'HEAD') { stream.destroy(); res.end(); } else stream.pipe(res);
  }
}
