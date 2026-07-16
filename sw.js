/* 欧欧之家 service worker: offline shell, fresh runtime config and Web Push. */
const AI_NAME = "欧欧之家";
const SHELL_CACHE = "ouo-home-shell-v4-usage-backup-security";
const CONFIG_CACHE = "ouo-home-config-v1";
const KNOWN_OLD_CACHES = Object.freeze([
  "companion-v1",
  "companion-v2-api-loop",
  "companion-v3-foundation-sessions",
  "ouo-home-shell-v1-foundation-sessions",
  "ouo-home-shell-v2-chat-generation",
  "ouo-home-shell-v3-chat-ui-browser-qa",
]);
const PRECACHE = Object.freeze([
  "./index.html",
  "./usage-backup.js",
  "./chat-light.webp", "./chat-harbor.webp",
  "./menu-light.webp", "./menu-harbor.webp",
  "./avatar-sea.png",
]);
const CONFIG_URL = new URL("./config.js", self.registration.scope).href;

async function responseHasValidConfig(response){
  try{
    const source = await response.clone().text();
    const match = source.match(/const RAW_CONFIG = Object\.freeze\((\{[\s\S]*?\})\);/);
    if (!match) return false;
    const raw = JSON.parse(match[1]);
    const allowedKeys = new Set(["APP_NAME", "AI_NAME", "HUMAN_NAME", "SINCE", "MODE", "API_BASE", "CHAT_ENDPOINT", "ALLOWED_API_ORIGINS", "MODEL_PRICING"]);
    if (Object.keys(raw).some((key) => !allowedKeys.has(key) || /(secret|token|password|passwd|api[_-]?key|authorization|credential)/i.test(key))) return false;
    if (typeof raw.APP_NAME !== "string" || !raw.APP_NAME.trim() || typeof raw.AI_NAME !== "string" || !raw.AI_NAME.trim()) return false;
    if (raw.MODE !== "mock" && raw.MODE !== "real") return false;
    if (raw.CHAT_ENDPOINT !== "/chat" && raw.CHAT_ENDPOINT !== "/app/send") return false;
    if (typeof raw.API_BASE !== "string" || !raw.API_BASE.trim()) return false;
    if (raw.ALLOWED_API_ORIGINS !== undefined && !Array.isArray(raw.ALLOWED_API_ORIGINS)) return false;
    if (raw.MODEL_PRICING !== undefined) {
      if (!raw.MODEL_PRICING || Object.prototype.toString.call(raw.MODEL_PRICING) !== "[object Object]") return false;
      const pricingFields = new Set(["currency", "unitTokens", "input", "cachedInput", "output", "reasoning", "cachedInputIncludedInInput", "reasoningIncludedInOutput"]);
      for (const [model, price] of Object.entries(raw.MODEL_PRICING)) {
        if (!model.trim() || model.length > 500 || ["__proto__", "prototype", "constructor"].includes(model) || !price || Object.prototype.toString.call(price) !== "[object Object]") return false;
        if (Object.keys(price).some((key) => !pricingFields.has(key))) return false;
        if (!Number.isSafeInteger(Number(price.unitTokens)) || Number(price.unitTokens) <= 0 || !/^[A-Z]{3}$/i.test(String(price.currency || ""))) return false;
        for (const key of ["input", "cachedInput", "output", "reasoning"]) if (price[key] !== undefined && !/^\d+(?:\.\d{1,9})?$/.test(String(price[key]))) return false;
        for (const key of ["cachedInputIncludedInInput", "reasoningIncludedInOutput"]) if (price[key] !== undefined && typeof price[key] !== "boolean") return false;
      }
    }
    if (raw.MODE === "real") {
      const base = raw.API_BASE.trim();
      if (/^\/(?!\/)/.test(base)) {
        if (base.includes("?") || base.includes("#") || base.split("/").includes("..")) return false;
      } else {
        const apiUrl = new URL(base);
        const allowed = [];
        for (const value of (raw.ALLOWED_API_ORIGINS || [])) {
          const originUrl = new URL(String(value));
          const localHttp = originUrl.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(originUrl.hostname);
          if (originUrl.username || originUrl.password || originUrl.search || originUrl.hash || originUrl.pathname !== "/") return false;
          if (originUrl.protocol !== "https:" && !localHttp) return false;
          allowed.push(originUrl.origin);
        }
        if (apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash || !allowed.includes(apiUrl.origin)) return false;
      }
    }
    return true;
  }catch(_){
    return false;
  }
}

async function fetchAndCacheConfig({ requireValid = false } = {}){
  const response = await fetch(CONFIG_URL, { cache:"no-store" });
  if (!response.ok) throw new Error("config.js " + response.status);
  const valid = await responseHasValidConfig(response);
  if (!valid) {
    if (requireValid) throw new Error("config.js validation failed");
    return response;
  }
  const cache = await caches.open(CONFIG_CACHE);
  await cache.put(CONFIG_URL, response.clone());
  return response;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(PRECACHE);
    await fetchAndCacheConfig({ requireValid:true });
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(KNOWN_OLD_CACHES.filter((name) => names.includes(name)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

function isSensitiveRequest(request, url){
  const accept = request.headers.get("Accept") || "";
  return request.headers.has("Authorization")
    || accept.includes("text/event-stream")
    || url.searchParams.has("token")
    || /(?:^|\/)(?:usage|stats|backup|export|import)(?:\/|$)/i.test(url.pathname);
}

function safeNotificationTarget(value){
  try{
    const url = new URL(String(value || "./"), self.registration.scope);
    if (url.origin !== self.location.origin || url.username || url.password) return "./";
    if (Array.from(url.searchParams.keys()).some((key) => /(secret|token|password|api[_-]?key|authorization|credential)/i.test(key))) return "./";
    return url.href;
  }catch(_){ return "./"; }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (isSensitiveRequest(request, url)) return;

  if (request.method === "GET" && url.href === CONFIG_URL) {
    event.respondWith((async () => {
      try{
        return await fetchAndCacheConfig();
      }catch(networkError){
        const cached = await (await caches.open(CONFIG_CACHE)).match(CONFIG_URL);
        if (cached) return cached;
        throw networkError;
      }
    })());
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(fetch(request, { cache:"no-store" }).catch(async () => {
      const shell = await caches.open(SHELL_CACHE);
      return shell.match("./index.html");
    }));
    return;
  }

  if (request.method === "GET" && url.origin === self.location.origin) {
    event.respondWith((async () => {
      const shell = await caches.open(SHELL_CACHE);
      const cached = await shell.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await shell.put(request, response.clone());
      return response;
    })());
  }
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch (_) { data = { body:(event.data && event.data.text && event.data.text()) || "" }; }
  const title = data.title || AI_NAME;
  const body = data.body || "你有一条新消息";
  const tag = data.id ? ("ouo-home-" + data.id) : "ouo-home-message";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag,
    renotify:true,
    icon:"./icon-192.png",
    badge:"./icon-192.png",
    vibrate:[80, 40, 80],
    data:{ url:safeNotificationTarget(data.url) },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil(self.clients.matchAll({ type:"window", includeUncontrolled:true }).then((clients) => {
    for (const client of clients) {
      if ("focus" in client){ client.postMessage({ type:"backfill" }); return client.focus(); }
    }
    return self.clients.openWindow ? self.clients.openWindow(target) : null;
  }));
});
