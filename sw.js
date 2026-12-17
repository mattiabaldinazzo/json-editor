// Service worker: rende l'app utilizzabile offline. Gestisce solo file dello stesso sito.
const CACHE = 'json-editor-v10';
const CORE = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg',
  'js/boot.js', 'js/main.js', 'js/i18n.js', 'js/icons.js', 'js/pane.js', 'js/jsonparse.js', 'js/ops.js', 'js/path.js',
  'js/convert.js', 'js/xlsx.js', 'js/tree.js', 'js/table.js', 'js/graph.js', 'js/timeline.js', 'js/dates.js', 'js/diff.js', 'js/sample.js', 'js/tour.js',
  'vendor/jsonpath-plus/jsonpath-plus.esm.min.js', 'vendor/js-yaml/js-yaml.mjs', 'vendor/json5/json5.min.mjs',
  'vendor/monaco/vs/loader.js', 'vendor/monaco/vs/editor/editor.main.js', 'vendor/monaco/vs/editor/editor.main.css',
  'vendor/monaco/vs/nls.messages.it.js', 'vendor/monaco/vs/base/worker/workerMain.js',
  'vendor/monaco/vs/language/json/jsonMode.js', 'vendor/monaco/vs/language/json/jsonWorker.js',
  'vendor/monaco/vs/base/browser/ui/codicons/codicon/codicon.ttf',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Librerie (versione fissa): prima la cache.
// File dell'app: prima la rete, cosi dopo un aggiornamento si vede subito la versione nuova.
// Senza rete si usa la copia salvata.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isVendor = url.pathname.includes('/vendor/');
  e.respondWith(caches.open(CACHE).then(async cache => {
    if (isVendor) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  }));
});
