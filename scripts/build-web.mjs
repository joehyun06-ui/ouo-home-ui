import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const packagedShell = join(root, "android", "web");
const output = join(root, "dist");

// Audited against the packaged Android HTML, manifest, service worker, and
// autonomous/provider/lifecycle adapter injection. Keep this list explicit so a
// missing runtime asset fails the Android build instead of producing a partial APK.
const requiredRuntimeFiles = [
  "runtime-config.js",
  "api-client.js",
  "voice-question.js",
  "album.html",
  "autonomous-sync.js",
  "provider-switch.js",
  "lifecycle-delete.js",
  "provider-settings.js",
  "manifest.webmanifest",
  "favicon.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "avatar-sea.png",
  "avatar-sea.png.png",
  "al-board.png",
  "chat-harbor.webp",
  "chat-light.webp",
  "menu-harbor.webp",
  "menu-light.webp",
  "send.mp3",
];

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

for (const file of requiredRuntimeFiles) {
  if (!(await exists(join(root, file)))) {
    throw new Error(`Missing required Android runtime asset: ${file}`);
  }
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of requiredRuntimeFiles) {
  await cp(join(root, file), join(output, file));
}

// Retain the packaged Android shell and its local data contract.
for (const file of ["index.html", "sw.js"]) {
  await cp(join(packagedShell, file), join(output, file));
}

// Capacitor injects its native bridge before page scripts run. A service
// worker can serve a cached page before that injection and leave plugins such
// as camera or microphone unavailable, so retain the website worker only for
// non-native execution.
const indexPath = join(output, "index.html");
const indexHtml = await readFile(indexPath, "utf8");
const serviceWorkerGuard = /if\s*\(\s*["']serviceWorker["']\s+in\s+navigator\s*\)\s*\{/g;
const guardMatches = indexHtml.match(serviceWorkerGuard) || [];
if (guardMatches.length !== 1) {
  throw new Error(`Expected one service-worker registration guard, found ${guardMatches.length}`);
}

let androidIndexHtml = indexHtml.replace(
  serviceWorkerGuard,
  'if (!window.Capacitor?.isNativePlatform?.() && "serviceWorker" in navigator){',
);

// The website worker injects these scripts into navigations. Native execution
// deliberately skips that worker, so load the exact same adapters directly after
// the canonical page has declared its hooks. Order is authority-first: provider
// state, quick switch, then the destructive lifecycle controller.
const nativeTags = [
  '<script src="./autonomous-sync.js?v=20261003-pwa-1"></script>',
  '<script src="./provider-switch.js?v=20260830-p3f-1"></script>',
  '<script src="./lifecycle-delete.js?v=20260830-p3g-2"></script>',
  '<script src="./provider-settings.js?v=20261003-1"></script>',
];
for (const tag of nativeTags) {
  if (androidIndexHtml.includes(tag)) continue;
  if (!/<\/body>/i.test(androidIndexHtml)) {
    throw new Error("Cannot inject P3 runtime adapters: index.html has no closing body tag");
  }
  androidIndexHtml = androidIndexHtml.replace(/<\/body>/i, `${tag}\n</body>`);
}

await writeFile(indexPath, androidIndexHtml, "utf8");

console.log(`Android web assets generated: ${output}`);
