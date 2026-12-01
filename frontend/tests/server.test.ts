import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFrontendServer } from '../server.ts';

test('requires a loopback API origin', () => {
  assert.throws(() => createFrontendServer({ root: '.', apiOrigin: 'http://example.com' }), /loopback/);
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
