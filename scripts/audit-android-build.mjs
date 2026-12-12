import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

const root = process.cwd();
const dist = join(root, "dist");
const native = join(root, "android", "app", "src", "main", "assets", "public");
const auditNative = process.argv.includes("--native");
const providerAdapterTag = '<script src="./autonomous-sync.js?v=20261003-pwa-1"></script>';
const providerSwitchTag = '<script src="./provider-switch.js?v=20260830-p3f-1"></script>';
const lifecycleDeleteTag = '<script src="./lifecycle-delete.js?v=20260830-p3g-2"></script>';

const rootPackage = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
assert.equal(
  Object.hasOwn(rootPackage.scripts || {}, "build"),
  false,
  "root package.json must not define a generic build script",
);

const requiredRuntimeFiles = [
  "index.html",
  "runtime-config.js",
  "api-client.js",
  "voice-question.js",
  "album.html",
  "autonomous-sync.js",
  "provider-switch.js",
  "lifecycle-delete.js",
  "provider-settings.js",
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

async function assertFile(path, label) {
  const info = await stat(path);
  assert.ok(info.isFile(), `${label} must be a file`);
}

function auditCanonicalIndex(indexSource, label) {
  assert.ok(indexSource.includes('<script src="./provider-settings.js?v=20261003-1"></script>'), `${label} must load provider settings`);
  assert.ok(indexSource.includes('<script src="./runtime-config.js"></script>'), `${label} must load deployment configuration`);
  assert.ok(indexSource.includes('<script src="./api-client.js"></script>'), `${label} must load the shared API client`);
  assert.match(indexSource, /apiBase:GUITING_CONFIG.apiBase/, `${label} must use the configured relay`);
  assert.match(
    indexSource,
    /appFetch\("\/app\/send"/,
    `${label} must send ordinary chat through /app/send`,
  );
  assert.doesNotMatch(indexSource, /APP_API_BASE/, `${label} must not contain APP_API_BASE`);
  assert.doesNotMatch(
    indexSource,
    /["'`]\/chat(?:[/?"'`]|$)/,
    `${label} must not contain the legacy ordinary-chat route`,
  );
  assert.doesNotMatch(
    indexSource,
    /["'`]\/(?:history|sessions)(?:[/?"'`]|$)/,
    `${label} must not contain legacy root history/session routes`,
  );
  assert.doesNotMatch(indexSource, /\/memories(?:[/?"'`]|$)/, `${label} must not restore Memory routes`);
  assert.doesNotMatch(indexSource, /x-memory-admin-token/i, `${label} must not restore Memory authority`);
  assert.match(
    indexSource,
    /!window\.Capacitor\?\.isNativePlatform\?\.\(\) && "serviceWorker" in navigator/,
    `${label} must retain the native service-worker guard`,
  );
  assert.ok(
    indexSource.includes(providerAdapterTag),
    `${label} must load the current autonomous/P3 provider adapter directly for native execution`,
  );
  assert.ok(
    indexSource.includes(providerSwitchTag),
    `${label} must load the current provider quick switch directly for native execution`,
  );
  assert.ok(
    indexSource.includes(lifecycleDeleteTag),
    `${label} must load the current lifecycle delete controller directly for native execution`,
  );
  assert.ok(
    indexSource.indexOf(providerAdapterTag) < indexSource.indexOf(providerSwitchTag),
    `${label} must load provider authority before the quick switch UI`,
  );
  assert.ok(
    indexSource.indexOf(providerSwitchTag) < indexSource.indexOf(lifecycleDeleteTag),
    `${label} must load provider/session controls before destructive lifecycle UI`,
  );
}

for (const file of requiredRuntimeFiles) {
  const sourcePath = ["index.html", "sw.js"].includes(file)
    ? join(root, "android", "web", file)
    : join(root, file);
  const distPath = join(dist, file);
  await assertFile(sourcePath, `source ${file}`);
  await assertFile(distPath, `dist/${file}`);
  if (file !== "index.html") {
    const [sourceBytes, distBytes] = await Promise.all([readFile(sourcePath), readFile(distPath)]);
    assert.ok(sourceBytes.equals(distBytes), `dist/${file} must match the current canonical source asset`);
  }
}

auditCanonicalIndex(await readFile(join(dist, "index.html"), "utf8"), "dist/index.html");

const capacitor = JSON.parse(await readFile(join(root, "capacitor.config.json"), "utf8"));
assert.equal(capacitor.appId, "com.ouoalways.home");
assert.equal(capacitor.appName, "归汀");
assert.equal(capacitor.webDir, "dist");
assert.equal(capacitor.server?.hostname, "ouoalways.com");
assert.equal(capacitor.server?.androidScheme, "https");
assert.equal(Object.hasOwn(capacitor.server || {}, "url"), false, "remote server.url must remain unset");

const gradle = await readFile(join(root, "android", "app", "build.gradle"), "utf8");
assert.match(gradle, /applicationId "com\.ouoalways\.home"/);

const strings = await readFile(
  join(root, "android", "app", "src", "main", "res", "values", "strings.xml"),
  "utf8",
);
assert.match(strings, /<string name="app_name">归汀<\/string>/);
assert.match(strings, /<string name="title_activity_main">归汀<\/string>/);

const manifest = await readFile(
  join(root, "android", "app", "src", "main", "AndroidManifest.xml"),
  "utf8",
);
assert.match(manifest, /android:label="@string\/app_name"/);
assert.match(manifest, /android:label="@string\/title_activity_main"/);

if (auditNative) {
  for (const file of requiredRuntimeFiles) {
    const distPath = join(dist, file);
    const nativePath = join(native, file);
    await assertFile(nativePath, `Android packaged asset ${file}`);
    const [distBytes, nativeBytes] = await Promise.all([readFile(distPath), readFile(nativePath)]);
    assert.ok(distBytes.equals(nativeBytes), `Android packaged ${file} must match dist/${file}`);
  }
  auditCanonicalIndex(await readFile(join(native, "index.html"), "utf8"), "Android packaged index.html");

  const packagedCapacitor = JSON.parse(
    await readFile(join(root, "android", "app", "src", "main", "assets", "capacitor.config.json"), "utf8"),
  );
  assert.equal(packagedCapacitor.appId, "com.ouoalways.home");
  assert.equal(packagedCapacitor.appName, "归汀");
  assert.equal(packagedCapacitor.webDir, "dist");
  assert.equal(
    Object.hasOwn(packagedCapacitor.server || {}, "url"),
    false,
    "packaged remote server.url must remain unset",
  );
}

console.log(
  `Android build audit passed: https://api.ouoalways.com/relay/app/send (${auditNative ? "dist + native" : "dist"})`,
);
