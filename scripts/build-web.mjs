import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const output = join(root, "dist");

const requiredRuntimeFiles = [
  "index.html",
  "album.html",
  "autonomous-sync.js",
  "sw.js",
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

const nativeSyncTag = '<script src="./autonomous-sync.js?v=20260830-p3d-1"></script>';
if (!androidIndexHtml.includes(nativeSyncTag)) {
  if (!/<\/body>/i.test(androidIndexHtml)) {
    throw new Error("Cannot inject autonomous-sync.js: index.html has no closing body tag");
  }
  androidIndexHtml = androidIndexHtml.replace(/<\/body>/i, `${nativeSyncTag}\n</body>`);
}

await writeFile(indexPath, androidIndexHtml, "utf8");

console.log(`Android web assets generated: ${output}`);
