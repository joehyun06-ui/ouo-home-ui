/* Deployment-owned configuration. Override before loading this file, or edit
   this one value for a separate development/staging build. Never put keys here. */
globalThis.GUITING_CONFIG = Object.freeze({
  apiBase: "https://api.ouoalways.com/relay",
  ...(globalThis.GUITING_CONFIG || {}),
});
