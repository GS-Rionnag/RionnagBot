import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFrontendServer } from '../server.ts';

test('requires a loopback API origin', () => {
  assert.throws(() => createFrontendServer({ root: '.', apiOrigin: 'http://example.com' }), /loopback/);
});

test('guards the pages, and lets browsers keep only the files named after their contents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rionnag-headers-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<main></main>');
  await writeFile(join(dir, 'assets', 'app-3f9a.js'), '');
  await writeFile(join(dir, 'appearance.js'), '');
  const web = createFrontendServer({ root: dir, apiOrigin: 'http://127.0.0.1:9' });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
  try {
    const page = await fetch(`${origin}/dashboard`);
    const policy = page.headers.get('content-security-policy') ?? '';
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /script-src 'self';/);
    assert.match(policy, /img-src 'self' data: https:\/\/cdn\.discordapp\.com/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(page.headers.get('cache-control'), 'no-cache');
    assert.equal((await fetch(`${origin}/appearance.js`)).headers.get('cache-control'), 'no-cache');
    const asset = await fetch(`${origin}/assets/app-3f9a.js`);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    // A rebuild removes old files: the browser must hear that, not get the page in their place.
    assert.equal((await fetch(`${origin}/assets/old-1a2b.js`)).status, 404);
    assert.equal((await fetch(`${origin}/api/health`)).status, 502);
  } finally {
    await new Promise<void>((resolve) => web.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

test('answers a request line it cannot read, and keeps serving', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rionnag-odd-'));
  await writeFile(join(dir, 'index.html'), '<main>app</main>');
  const web = createFrontendServer({ root: dir, apiOrigin: 'http://127.0.0.1:9' });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  const port = (web.address() as { port: number }).port;
  const raw = (target: string) => new Promise<string>((resolve) => {
    const request = ['GET ' + target + ' HTTP/1.1', 'Host: x', 'Connection: close', '', ''].join(String.fromCharCode(13, 10));
    const socket = connect(port, '127.0.0.1', () => socket.write(request));
    let data = '';
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('close', () => resolve(data));
    // A server that never answers must fail the test, not hang it.
    setTimeout(() => socket.destroy(), 1500);
  });
  try {
    for (const target of ['//', '//:80/', '//[/', '//a:b/x']) {
      assert.match(await raw(target), /^HTTP\/1\.1 (400|404) /, target);
    }
    assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /app/);
  } finally {
    await new Promise<void>((resolve) => web.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});

test('lets go of the API when the browser goes away or the API stalls', async () => {
  let upstream: { closed: Promise<void> } | undefined;
  const api = createServer((req) => {
    // Never answers.
    upstream = { closed: new Promise<void>((resolve) => req.on('close', () => resolve())) };
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const apiPort = (api.address() as { port: number }).port;
  const web = createFrontendServer({ root: '.', apiOrigin: `http://127.0.0.1:${apiPort}`, apiTimeoutMs: 400 });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
  try {
    const controller = new AbortController();
    const abandoned = fetch(`${origin}/api/v1/site`, { signal: controller.signal }).catch(() => null);
    await new Promise((resolve) => setTimeout(resolve, 100));
    controller.abort();
    await abandoned;
    await Promise.race([upstream!.closed, new Promise((_, reject) => setTimeout(() => reject(new Error('API request stayed open')), 2000))]);
    const stalled = await fetch(`${origin}/api/v1/site`);
    assert.equal(stalled.status, 504);
  } finally {
    await new Promise<void>((resolve) => web.close(() => resolve()));
    api.closeAllConnections();
    await new Promise<void>((resolve) => api.close(() => resolve()));
  }
});

test('serves React deep links and proxies API and OAuth requests on the same origin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rionnag-frontend-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<main>React application</main>');
  await writeFile(join(dir, 'assets', 'app.js'), 'export default 1');
  const api = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ path: req.url, cookie: req.headers.cookie, origin: req.headers.origin }));
  });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const apiPort = (api.address() as { port: number }).port;
  const web = createFrontendServer({ root: dir, apiOrigin: `http://127.0.0.1:${apiPort}` });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
  try {
    assert.match(await (await fetch(`${origin}/team/123/scrims`)).text(), /React application/);
    assert.match((await fetch(`${origin}/assets/app.js`)).headers.get('content-type') ?? '', /javascript/);
    const response = await fetch(`${origin}/api/v1/site/dashboard`, { headers: { cookie: 'session=example', origin } });
    assert.deepEqual(await response.json(), { path: '/api/v1/site/dashboard', cookie: 'session=example', origin });
    const auth = await fetch(`${origin}/auth/login?invite=example`);
    assert.equal((await auth.json()).path, '/auth/login?invite=example');
    assert.equal((await fetch(`${origin}/assets/missing.js`)).status, 404);
  } finally {
    await Promise.all([new Promise<void>((resolve) => web.close(() => resolve())), new Promise<void>((resolve) => api.close(() => resolve()))]);
    await rm(dir, { recursive: true, force: true });
  }
});
