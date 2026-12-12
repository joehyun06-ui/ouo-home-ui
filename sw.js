/* Compatibility for installs that still launch at the historical root scope.
   The new shell and its updates are owned by /design-preview/sw.js. */
const ROOT = new URL('./', self.location.href);
const AI_NAME = "欧欧";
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
// ── Web Push (VAPID) ──────────────────────────────
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; }
  catch (_) { d = { body: (e.data && e.data.text && e.data.text()) || "" }; }
  const title = d.title || AI_NAME;
  const body  = d.body  || "你有一条新消息";
  const tag   = d.id ? ("companion-" + d.id) : "companion-msg";
  e.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      renotify: true,
      icon:  "./icon-192.png",
      badge: "./icon-192.png",
      vibrate: [80, 40, 80],
      data: { url: d.url || "./" },
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cls) => {
      for (const c of cls) {
        if ("focus" in c){ c.postMessage({ type: "backfill" }); return c.focus(); }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : null;
    })
  );
});
