/* Public runtime configuration. Never put secrets in this file. */
(function bootstrapRuntimeConfig(){
  "use strict";

  const RAW_CONFIG = Object.freeze({
    "APP_NAME": "欧欧之家",
    "AI_NAME": "欧欧",
    "HUMAN_NAME": "童童",
    "SINCE": "2026/01/01",
    "MODE": "real",
    "API_BASE": "/relay",
    "CHAT_ENDPOINT": "/chat",
    "ALLOWED_API_ORIGINS": []
  });

  const ALLOWED_KEYS = new Set([
    "APP_NAME", "AI_NAME", "HUMAN_NAME", "SINCE", "MODE", "API_BASE",
    "CHAT_ENDPOINT", "ALLOWED_API_ORIGINS",
  ]);
  const SECRET_KEY_PATTERN = /(secret|token|password|passwd|api[_-]?key|authorization|credential)/i;

  function cleanOrigin(value){
    const url = new URL(String(value));
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      throw new Error("ALLOWED_API_ORIGINS 只能包含纯 origin");
    }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname))) {
      throw new Error("跨源 API 地址必须使用 HTTPS");
    }
    return url.origin;
  }

  function validateApiBase(value, allowedOrigins){
    if (typeof value !== "string" || !value.trim()) throw new Error("API_BASE 不能为空");
    const base = value.trim().replace(/\/$/, "");
    if (/^\/(?!\/)/.test(base)) {
      if (base.includes("?") || base.includes("#") || base.split("/").includes("..")) {
        throw new Error("API_BASE 必须是安全的同源相对路径");
      }
      return base || "/";
    }
    const url = new URL(base);
    if (url.username || url.password || url.search || url.hash) throw new Error("API_BASE 不得包含凭据、查询参数或片段");
    if (!allowedOrigins.includes(url.origin)) throw new Error("API_BASE 的跨源 origin 未被明确允许");
    return url.href.replace(/\/$/, "");
  }

  function validateConfig(raw){
    try{
      if (!raw || Object.prototype.toString.call(raw) !== "[object Object]") throw new Error("配置对象不存在");
      const keys = Object.keys(raw);
      const forbidden = keys.find((key) => SECRET_KEY_PATTERN.test(key) || !ALLOWED_KEYS.has(key));
      if (forbidden) throw new Error("配置包含禁止或未知字段：" + forbidden);
      ["APP_NAME", "AI_NAME"].forEach((key) => {
        if (typeof raw[key] !== "string" || !raw[key].trim()) throw new Error(key + " 必须是非空字符串");
      });
      if (raw.MODE !== "mock" && raw.MODE !== "real") throw new Error("MODE 仅允许 mock 或 real");
      if (raw.CHAT_ENDPOINT !== "/chat" && raw.CHAT_ENDPOINT !== "/app/send") {
        throw new Error("CHAT_ENDPOINT 仅允许 /chat 或 /app/send");
      }
      const allowedOrigins = Array.isArray(raw.ALLOWED_API_ORIGINS)
        ? Array.from(new Set(raw.ALLOWED_API_ORIGINS.map(cleanOrigin)))
        : [];
      if (raw.ALLOWED_API_ORIGINS !== undefined && !Array.isArray(raw.ALLOWED_API_ORIGINS)) {
        throw new Error("ALLOWED_API_ORIGINS 必须是数组");
      }
      let apiBase;
      if (raw.MODE === "real") apiBase = validateApiBase(raw.API_BASE, allowedOrigins);
      else {
        if (typeof raw.API_BASE !== "string" || !raw.API_BASE.trim()) throw new Error("API_BASE 必须是非空字符串");
        apiBase = raw.API_BASE.trim();
      }
      return {
        ok:true,
        config:Object.freeze({
          ...raw,
          APP_NAME:raw.APP_NAME.trim(),
          AI_NAME:raw.AI_NAME.trim(),
          API_BASE:apiBase,
          ALLOWED_API_ORIGINS:Object.freeze(allowedOrigins),
        }),
      };
    }catch(error){
      return { ok:false, error:"运行配置加载失败：" + (error && error.message ? error.message : "配置非法") };
    }
  }

  function joinApiUrl(base, path){
    const root = String(base || "").replace(/\/+$/, "");
    const tail = "/" + String(path || "").replace(/^\/+/, "");
    if (!root) throw new Error("运行配置未就绪");
    return root + tail;
  }

  window.OUO_RUNTIME = Object.freeze({ validateConfig, joinApiUrl });
  window.TIDAL_ECHO_CONFIG = RAW_CONFIG;
})();
