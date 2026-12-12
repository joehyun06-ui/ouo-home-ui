/* Deployment-owned configuration. Override before loading this file, or edit
   this one value for a separate development/staging build. Never put keys here. */
globalThis.GUITING_CONFIG = Object.freeze({
  apiBase: "https://api.ouoalways.com/relay",
  // Branch previews use an authenticated, no-cache external rewrite. Custom
  // domains and local development continue to use the direct backend origin.
  previewApiBase: globalThis.location?.hostname.endsWith(".vercel.app") ? "/design-preview/relay" : "",
  ...(globalThis.GUITING_CONFIG || {}),
});
