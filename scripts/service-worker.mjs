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
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then(cache => cache.match('/')));
  } else if (ASSETS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(url.pathname)));
  }
});
`);
