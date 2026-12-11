/* 归汀 — service worker (offline shell + Web Push).
   IMPORTANT: bump CACHE on every front-end change, or installed clients keep the
   old shell (the precached index.html won't refresh until the SW reinstalls). */
importScripts("./runtime-config.js");
const API_URL = new URL(self.GUITING_CONFIG.apiBase, self.location.href);
const AI_NAME = "欧欧"; // Keep in sync with index.html CONFIG.AI_NAME.
const CACHE = "companion-v18-recorded-question-20261212";
const SYNC_SCRIPT = "./autonomous-sync.js?v=20261003-pwa-1";
const PROVIDER_SWITCH_SCRIPT = "./provider-switch.js?v=20260830-p3f-1";
const LIFECYCLE_DELETE_SCRIPT = "./lifecycle-delete.js?v=20260830-p3g-2";
const PROVIDER_SETTINGS_SCRIPT = "./provider-settings.js?v=20261003-1";
const PRECACHE = [
  "./runtime-config.js",
  "./api-client.js",
  "./voice-question.js",
  PROVIDER_SETTINGS_SCRIPT,
  "./index.html",
  "./album.html",
  "./manifest.webmanifest",
  "./icon-192.png", "./icon-512.png",
  "./apple-touch-icon.png", "./favicon.png",
  SYNC_SCRIPT,
  PROVIDER_SWITCH_SCRIPT,
  LIFECYCLE_DELETE_SCRIPT,
  "./chat-light.webp", "./chat-harbor.webp",
  "./menu-light.webp", "./menu-harbor.webp",
  "./avatar-sea.png", "./avatar-sea.png.png", "./al-board.png",
  "./send.mp3",
];
const STATIC_URLS = new Set(PRECACHE.map((path) => new URL(path, self.location.href).href));

self.addEventListener("install", (e) => {
  // A missing shell asset must fail installation, leaving the current worker
  // usable. Updates wait until the user accepts or closes all open app windows.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") e.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const ks = await caches.keys();
    await Promise.all(ks.filter((k) => k.startsWith("companion-v") && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function withRuntimeAdapters(response){
  if (!response) return response;
  const type = response.headers.get("content-type") || "";
  if (!response.ok || !type.includes("text/html")) return response;

  let html = await response.text();
  if (!html.includes("api-client.js")) {
    html = html.replace(/<head>/i, '<head><script src="./runtime-config.js"></script><script src="./api-client.js"></script>');
  }
  const tags = [];
  if (!html.includes("autonomous-sync.js")) {
    tags.push(`<script src="${SYNC_SCRIPT}"></script>`);
  }
  if (!html.includes("provider-switch.js")) {
    tags.push(`<script src="${PROVIDER_SWITCH_SCRIPT}"></script>`);
  }
  if (!html.includes("lifecycle-delete.js")) {
    tags.push(`<script src="${LIFECYCLE_DELETE_SCRIPT}"></script>`);
  }
  if (!html.includes("provider-settings.js")) {
    tags.push(`<script src="${PROVIDER_SETTINGS_SCRIPT}"></script>`);
  }
  const injection = tags.join("\n");
  const patched = !tags.length ? html : /<\/body>/i.test(html)
    ? html.replace(/<\/body>/i, `${injection}\n</body>`)
    : `${html}\n${injection}`;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");

  return new Response(patched, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if ((url.origin === API_URL.origin && url.pathname.startsWith(API_URL.pathname.replace(/\/+$/, "") + "/")) || e.request.headers.has("Authorization") || url.searchParams.has("token")) return; // never intercept relay/API/SSE traffic, including a page-injected development base
  if (e.request.mode === "navigate" && url.origin === self.location.origin) {
    const root = new URL("./", self.location.href);
    const isChat = url.pathname === root.pathname || url.pathname === new URL("./index.html", root).pathname;
    const isAlbum = url.pathname === new URL("./album.html", root).pathname;
    if (!isChat && !isAlbum) return;
    // network-first for the page → an online reload always gets the latest index.html.
    // Inject provider authority, quick switch, then lifecycle controls after the
    // canonical shell declares its hooks.
    e.respondWith(
      fetch(e.request, { cache: "reload" })
        .then((res) => isChat ? withRuntimeAdapters(res) : res)
        .catch(async () => {
          const cache = await caches.open(CACHE);
          const cached = await cache.match(isChat ? "./index.html" : "./album.html");
          return cached ? (isChat ? withRuntimeAdapters(cached) : cached) : Response.error();
        })
    );
    return;
  }
  // Only known public shell files belong in Cache Storage. API responses,
  // unknown same-origin routes and token-bearing attachments never enter it.
  if (e.request.method === "GET" && STATIC_URLS.has(url.href)) {
    e.respondWith(
      caches.open(CACHE).then((c) => c.match(e.request)).then((r) => r || fetch(e.request))
    );
  }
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
