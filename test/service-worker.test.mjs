import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

// Build the real generated SW in a disposable directory, then exercise its
// fetch handler with controlled cache and network outcomes.
const dir = mkdtempSync(join(tmpdir(), 'churreria-sw-'));
let script;
try {
  mkdirSync(join(dir, 'dist', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'dist', 'index.html'), '<h1>POS</h1>');
  writeFileSync(join(dir, 'dist', 'assets', 'app.js'), 'console.log("POS")');
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/service-worker.mjs', import.meta.url))], { cwd: dir });
  script = readFileSync(join(dir, 'dist', 'sw.js'), 'utf8');
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function harness({ cached, cacheError = false, matchError = false, networkError = false } = {}) {
  const handlers = {};
  const calls = [];
  runInNewContext(script, {
    URL, Response, Request,
    self: { location: { origin: 'https://pos.test' }, addEventListener: (type, handler) => { handlers[type] = handler; } },
    caches: { async open() {
      if (cacheError) throw new Error('Cache inaccessible');
      return { async match(key) {
        calls.push(['cache', key]);
        if (matchError) throw new Error('Cache lookup failed');
        return cached;
      } };
    } },
    async fetch(request) {
      calls.push(['network', request.url]);
      if (networkError) throw new Error('Offline');
      return new Response('network response');
    }
  });
  return { calls, dispatch(path = '/', mode = 'navigate', method = 'GET', origin = 'https://pos.test') {
    let result;
    handlers.fetch({ request: { url: origin + path, mode, method }, respondWith(value) { result = value; } });
    return result;
  } };
}

test('cached navigation stays offline-capable with no network call', async () => {
  const h = harness({ cached: new Response('cached shell'), networkError: true });
  assert.equal(await (await h.dispatch()).text(), 'cached shell');
  assert.deepEqual(h.calls, [['cache', '/']]);
});
test('missing cached navigation falls back to network', async () => {
  const h = harness();
  assert.equal(await (await h.dispatch('/?retry=1')).text(), 'network response');
  assert.deepEqual(h.calls, [['cache', '/'], ['network', 'https://pos.test/?retry=1']]);
});
test('cache storage failure falls back to network', async () => {
  const h = harness({ cacheError: true });
  assert.equal(await (await h.dispatch()).text(), 'network response');
});
test('failed cache lookup falls back to network', async () => {
  const h = harness({ matchError: true });
  assert.equal(await (await h.dispatch()).text(), 'network response');
});
test('missing offline shell returns helpful HTML, never undefined', async () => {
  const h = harness({ networkError: true });
  const r = await h.dispatch();
  assert.equal(r.status, 503);
  assert.match(r.headers.get('Content-Type'), /text\/html/);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.match(await r.text(), /No borres los datos del navegador/);
});
test('missing static asset falls back to network', async () => {
  const h = harness();
  assert.equal(await (await h.dispatch('/assets/app.js', 'cors')).text(), 'network response');
});
test('missing offline static asset returns an HTTP error, not HTML or undefined', async () => {
  const h = harness({ networkError: true });
  const r = await h.dispatch('/assets/app.js', 'cors');
  assert.equal(r.status, 503);
  assert.match(r.headers.get('Content-Type'), /text\/plain/);
});
test('API requests, writes and cross-origin requests are not intercepted', () => {
  const h = harness();
  assert.equal(h.dispatch('/api/sales', 'cors'), undefined);
  assert.equal(h.dispatch('/api/sales', 'cors', 'POST'), undefined);
  assert.equal(h.dispatch('/assets/app.js', 'cors', 'GET', 'https://other.test'), undefined);
  assert.deepEqual(h.calls, []);
});
