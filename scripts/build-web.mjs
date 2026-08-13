import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const output = join(root, "dist");

const webFiles = [
  "index.html",
  "album.html",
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
  "send.mp3"
];

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(join(root, "index.html")))) {
  throw new Error("没有找到 index.html；请从 ouo-home-ui 仓库根目录运行 npm run build。");
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

for (const file of webFiles) {
  const source = join(root, file);
  if (await exists(source)) {
    await cp(source, join(output, file));
  }
}

// Capacitor injects its native bridge before the page scripts run. A Service
// Worker can serve a cached page before that injection and leave plugins such
// as camera or microphone unavailable, so keep it for the website only.
const indexPath = join(output, "index.html");
const indexHtml = await readFile(indexPath, "utf8");
const serviceWorkerGuard = /if\s*\(\s*["']serviceWorker["']\s+in\s+navigator\s*\)\s*\{/g;
const androidIndexHtml = indexHtml.replace(
  serviceWorkerGuard,
  'if (!window.Capacitor?.isNativePlatform?.() && "serviceWorker" in navigator){'
);

await writeFile(indexPath, androidIndexHtml, "utf8");

console.log(`Android Web 资源已生成：${output}`);
