/* Compatibility for installs that still launch at the historical root scope.
   The new shell and its updates are owned by /design-preview/sw.js. */
const ROOT = new URL('./', self.location.href);
const LEGACY_CACHE = 'companion-v17-message-versions-20261004';
const ALBUM_ASSETS = new Set([
  'runtime-config.js', 'api-client.js', 'chat-light.webp',
  'avatar-sea.png', 'al-board.png', 'favicon.png'
].map(path => new URL(path, ROOT).href));

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== ROOT.origin ||
      request.headers.has('Authorization') || url.searchParams.has('token')) return;

  if (request.mode === 'navigate' && [ROOT.pathname, new URL('index.html', ROOT).pathname].includes(url.pathname)) {
    const target = new URL('design-preview/', ROOT);
    target.search = url.search;
    event.respondWith(Response.redirect(target.href, 302));
    return;
  }

  // Older root installs may already have the public album shell. Its route
  // still works, with a network-first fallback to that existing static cache.
  const album = new URL('album.html', ROOT);
  const isAlbum = request.mode === 'navigate' && url.pathname === album.pathname;
  if (!isAlbum && !ALBUM_ASSETS.has(url.href)) return;
  event.respondWith(fetch(request).catch(async error => {
    const cached = await caches.match(isAlbum ? album.href : request, {cacheName: LEGACY_CACHE});
    if (cached) return cached;
    throw error;
  }));
});
// Old root subscriptions cannot reliably identify sensitive conversations.
// Their alerts stay generic and always open the current protected shell.
self.addEventListener('push',event=>{
  event.waitUntil(self.registration.showNotification('归汀',{body:'你有一条新消息',tag:'guiting-legacy'}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil(self.clients.openWindow(new URL('design-preview/',ROOT).href));
});
