/* Shared HTTP, SSE and attachment authentication for web/PWA/Android. */
((root, factory) => {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GuiTingApi = api;
})(globalThis, () => {
  "use strict";
  function create({apiBase, attachmentBase, getToken, onUnauthorized = () => {}, fetchImpl = (...args) => fetch(...args), eventSourceFactory = url => new EventSource(url)}) {
    const base = new URL(apiBase, globalThis.location?.href);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
    if ((base.protocol !== "https:" && !(base.protocol === "http:" && local)) || base.username || base.password || base.search || base.hash) {
      throw new Error("invalid_api_base");
    }
    base.pathname = base.pathname.replace(/\/+$/, "");
    const prefix = base.pathname === "/" ? "" : base.pathname;
    const baseUrl = base.origin + prefix;
    // Known upstream attachment URLs may be mapped through a same-origin proxy.
    const attachmentSource = attachmentBase ? new URL(attachmentBase, globalThis.location?.href) : base;
    const sourcePrefix = attachmentSource.pathname.replace(/\/+$/, "");
    function url(path) {
      if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) throw new Error("invalid_api_path");
      const target = new URL(baseUrl + path);
      if (target.origin !== base.origin || !target.pathname.startsWith(prefix + "/")) throw new Error("invalid_api_path");
      return target.href;
    }
    function authHeaders(extra = {}) {
      const headers = new Headers(extra);
      headers.delete("Authorization");
      const token = getToken();
      if (token) headers.set("Authorization", "Bearer " + token);
      return Object.fromEntries(headers);
    }
    async function request(path, options = {}) {
      // No implicit retries: a failed POST may already have been accepted.
      const response = await fetchImpl(url(path), {
        ...options, headers: authHeaders(options.headers), credentials: base.origin === globalThis.location?.origin ? "same-origin" : "omit", redirect: "error",
      });
      if (response.status === 401) {
        onUnauthorized();
        throw new Error("401");
      }
      return response;
    }
    function openStream() {
      const target = new URL(url("/app/stream"));
      target.searchParams.set("token", getToken() || "");
      return eventSourceFactory(target.href);
    }
    function normalizeAttachment(raw) {
      if (!raw) return "";
      raw = String(raw).trim();
      if (/^(blob:|data:)/i.test(raw)) return raw;
      try {
        const target = new URL(raw, base.origin + "/");
        if (target.origin === attachmentSource.origin && (target.pathname.startsWith(sourcePrefix + "/uploads/") || target.pathname.startsWith("/uploads/"))) {
          const uploadPath = target.pathname.startsWith("/uploads/") ? target.pathname : target.pathname.slice(sourcePrefix.length);
          return url(uploadPath + target.search + target.hash);
        }
        if (/^\/?uploads\//i.test(raw) || (target.origin === base.origin && target.pathname.startsWith("/uploads/"))) {
          return url(target.pathname + target.search + target.hash);
        }
        // Stored legacy attachments retain /relay even with a local backend at /.
        if (target.origin === base.origin && target.pathname.startsWith("/relay/uploads/")) {
          return url(target.pathname.slice(6) + target.search + target.hash);
        }
        return ["http:", "https:"].includes(target.protocol) ? target.href : "";
      } catch (_) { return ""; }
    }
    function attachmentUrl(raw) {
      const normalized = normalizeAttachment(raw);
      if (!normalized || /^(blob:|data:)/i.test(normalized)) return normalized;
      const target = new URL(normalized);
      if (target.origin === base.origin && target.pathname.startsWith(prefix + "/uploads/")) {
        target.searchParams.set("token", getToken() || "");
      }
      return target.href;
    }
    return Object.freeze({baseUrl, url, authHeaders, request, openStream, normalizeAttachment, attachmentUrl});
  }
  return Object.freeze({create});
});
