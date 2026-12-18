import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';

const files = (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && !['sw.js', '_headers'].includes(entry.name))
  .map(entry => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/')).sort();
const digest = createHash('sha256').update(await readFile(new URL(import.meta.url)));
for (const file of files) digest.update(file).update(await readFile(file));
const version = digest.digest('hex').slice(0, 16);
const assets = files.map(file => file === 'dist/index.html' ? '/' : file.slice('dist'.length));
await writeFile('dist/sw.js', `
const CACHE = 'churreria-shell-${version}';
const ASSETS = ${JSON.stringify(assets)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(ASSETS.map(url => new Request(url, { cache: 'reload', redirect: 'error' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('churreria-shell-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
// Cache storage can be evicted independently of the installed service worker.
// Always resolve respondWith to a real Response, even after cache/network failures.
async function shellResponse(request, key, navigation) {
  try {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key);
    if (cached) return cached;
  } catch {
    // Safari can reject cache access as well as return a missing entry.
  }
  try {
    return await fetch(request);
  } catch {
    // Do not clear IndexedDB, localStorage, or other origin data to fix the shell.
    const headers = { 'Cache-Control': 'no-store' };
    if (!navigation) {
      return new Response('Recurso no disponible sin conexión.', {
        status: 503, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
    return new Response(
      '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Pereyra CO — Sin conexión</title><style>body{font:16px system-ui,sans-serif;background:#f5f9fc;color:#222;padding:24px;max-width:480px;margin:15vh auto}a{display:inline-block;padding:12px 20px;background:#bfe9ff;color:#222;border-radius:8px;text-decoration:none;font-weight:600}</style><h1>No se pudo abrir el sistema</h1><p>Conectate a internet y volvé a intentar. No borres los datos del navegador: podrían contener ventas pendientes.</p><p><a href="/">Reintentar</a></p></html>',
      { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(shellResponse(event.request, '/', true));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(shellResponse(event.request, url.pathname, false));
  }
});
`);
