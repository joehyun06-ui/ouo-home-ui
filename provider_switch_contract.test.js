"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const switchSource = readFileSync(join(__dirname, "provider-switch.js"), "utf8");
const workerSource = readFileSync(join(__dirname, "android", "web", "sw.js"), "utf8");
const buildSource = readFileSync(join(__dirname, "scripts", "build-web.mjs"), "utf8");
const auditSource = readFileSync(join(__dirname, "scripts", "audit-android-build.mjs"), "utf8");
const packageSource = JSON.parse(readFileSync(join(__dirname, "package.json"), "utf8"));

test("provider switch preserves immutable session authority", () => {
  assert.match(switchSource, /window\.GuiTingSessionProvider/);
  assert.match(switchSource, /api\.readProvider\(session\) !== provider/);
  assert.match(switchSource, /provider === CODEX_PROVIDER && session\.delete_allowed === true/);
  assert.match(switchSource, /await activateSession\(candidate\.id\)/);
  assert.match(switchSource, /await refreshed\.createSession\(provider\)/);
  assert.match(switchSource, /currentProvider\(\) !== provider/);
  assert.doesNotMatch(switchSource, /method:\s*["']PATCH["']/);
  assert.doesNotMatch(switchSource, /body:\s*JSON\.stringify\([^)]*provider/);
});

test("Codex switch is capability-gated but remains visible", () => {
  assert.match(switchSource, /!refreshed\.canCreate\(CODEX_PROVIDER\)/);
  assert.match(switchSource, /showToast\("Codex 尚未启用"\)/);
  assert.match(switchSource, /buttonStyle\([\s\S]*codexButton/);
  assert.match(switchSource, /Codex 尚未启用/);
  assert.doesNotMatch(switchSource, /codexButton\.hidden\s*=/);
});

test("quick switch is rendered as an API Codex segmented control", () => {
  assert.match(switchSource, /document\.querySelector\("\.session-pop"\)/);
  assert.match(switchSource, /querySelector\("\.session-head"\)/);
  assert.match(switchSource, /control\.id = "p3ProviderQuickSwitch"/);
  assert.match(switchSource, /makeButton\(API_PROVIDER, "API"\)/);
  assert.match(switchSource, /makeButton\(CODEX_PROVIDER, "Codex"\)/);
  assert.match(switchSource, /aria-pressed/);
  assert.match(switchSource, /head\.insertAdjacentElement\("afterend", control\)/);
});

test("provider quick switch JavaScript parses", () => {
  assert.doesNotThrow(() => new Function(switchSource));
});

test("packaged worker and native build order provider switch between authority and lifecycle delete", () => {
  assert.match(workerSource, /companion-v18-recorded-question-20261212/);
  assert.match(workerSource, /const SYNC_SCRIPT = "\.\/autonomous-sync\.js\?v=20261003-pwa-1"/);
  assert.match(workerSource, /const PROVIDER_SWITCH_SCRIPT = "\.\/provider-switch\.js\?v=20260830-p3f-1"/);
  assert.match(workerSource, /const LIFECYCLE_DELETE_SCRIPT = "\.\/lifecycle-delete\.js\?v=20260830-p3g-2"/);
  assert.match(workerSource, /tags\.push\(`<script src="\$\{SYNC_SCRIPT\}"><\/script>`\)/);
  assert.match(workerSource, /tags\.push\(`<script src="\$\{PROVIDER_SWITCH_SCRIPT\}"><\/script>`\)/);
  assert.match(workerSource, /tags\.push\(`<script src="\$\{LIFECYCLE_DELETE_SCRIPT\}"><\/script>`\)/);
  assert.match(buildSource, /autonomous-sync\.js\?v=20261003-pwa-1/);
  assert.match(buildSource, /provider-switch\.js\?v=20260830-p3f-1/);
  assert.match(buildSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);
  assert.match(auditSource, /provider-switch\.js\?v=20260830-p3f-1/);
  assert.match(auditSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);
  assert.match(packageSource.scripts.test, /provider_switch_contract\.test\.js/);
  assert.match(packageSource.scripts.test, /lifecycle_delete_contract\.test\.js/);

  const authorityDecl = workerSource.indexOf("const SYNC_SCRIPT");
  const switchDecl = workerSource.indexOf("const PROVIDER_SWITCH_SCRIPT");
  const lifecycleDecl = workerSource.indexOf("const LIFECYCLE_DELETE_SCRIPT");
  assert.ok(authorityDecl < switchDecl, "provider authority must load before quick switch");
  assert.ok(switchDecl < lifecycleDecl, "quick switch must load before destructive lifecycle UI");
});

