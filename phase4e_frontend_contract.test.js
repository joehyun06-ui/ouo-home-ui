"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const indexSource = readFileSync(join(__dirname, "android", "web", "index.html"), "utf8");
const workerSource = readFileSync(join(__dirname, "android", "web", "sw.js"), "utf8");
const adapterSource = readFileSync(join(__dirname, "autonomous-sync.js"), "utf8");
const buildSource = readFileSync(join(__dirname, "scripts", "build-web.mjs"), "utf8");
const auditSource = readFileSync(join(__dirname, "scripts", "audit-android-build.mjs"), "utf8");

function extractFunction(name) {
  const functionStart = indexSource.indexOf(`function ${name}`);
  assert.notEqual(functionStart, -1, `${name} must exist`);
  const start = indexSource.slice(functionStart - 6, functionStart) === "async "
    ? functionStart - 6
    : functionStart;
  const paramsStart = indexSource.indexOf("(", functionStart);
  let parenDepth = 0;
  let paramsEnd = -1;
  for (let i = paramsStart; i < indexSource.length; i += 1) {
    if (indexSource[i] === "(") parenDepth += 1;
    if (indexSource[i] === ")") parenDepth -= 1;
    if (parenDepth === 0) {
      paramsEnd = i;
      break;
    }
  }
  assert.notEqual(paramsEnd, -1, `${name} parameters must close`);
  const bodyStart = indexSource.indexOf("{", paramsEnd);
  let braceDepth = 0;
  for (let i = bodyStart; i < indexSource.length; i += 1) {
    if (indexSource[i] === "{") braceDepth += 1;
    if (indexSource[i] === "}") braceDepth -= 1;
    if (braceDepth === 0) return indexSource.slice(start, i + 1);
  }
  assert.fail(`${name} body must close`);
}

test("canonical transport source has no legacy writer or web Memory authority", () => {
  assert.match(
    indexSource,
    /apiBase:GUITING_CONFIG.apiBase/
  );
  assert.match(indexSource, /const USE_MOCK = false;/);
  assert.match(indexSource, /appFetch\("\/app\/send"/);
  assert.match(indexSource, /appFetch\(`\/app\/history\?/);
  assert.match(indexSource, /relayApi.openStream\(\)/);
  assert.match(indexSource, /appFetch\("\/app\/sessions"/);
  assert.match(indexSource, /appFetch\(`\/healthz`/);

  assert.doesNotMatch(indexSource, /APP_API_BASE/);
  assert.doesNotMatch(indexSource, /["'`]\/chat(?:[/?"'`]|$)/);
  assert.doesNotMatch(indexSource, /["'`]\/(?:history|sessions)(?:[/?"'`]|$)/);
  assert.doesNotMatch(indexSource, /\/memories(?:[/?"'`]|$)/);
  assert.doesNotMatch(indexSource, /x-memory-admin-token/);
  assert.doesNotMatch(indexSource, /userMessageId|assistantMessageId|loadedHistoryMessageIds/);
  assert.doesNotMatch(indexSource, /data-delete|deleteSession/);
});

test("apiSend writes only the canonical request contract", async () => {
  const apiSendSource = extractFunction("apiSend");
  const harness = new Function(`
    const USE_MOCK = false;
    const Mock = { send() { throw new Error("mock path used"); } };
    let captured;
    function effectiveApiSession() { return "api-session-1"; }
    async function appFetch(path, options) {
      captured = { path, options };
      return { ok: true, json: async () => ({ id: 73 }) };
    }
    ${apiSendSource}
    return { apiSend, captured: () => captured };
  `)();

  const attachment = { url: "/uploads/photo.jpg", kind: "image" };
  const result = await harness.apiSend("hello", [attachment]);
  const captured = harness.captured();

  assert.deepEqual(result, { id: 73 });
  assert.equal(captured.path, "/app/send");
  assert.equal(captured.options.method, "POST");
  assert.deepEqual(JSON.parse(captured.options.body), {
    text: "hello",
    api_session: "api-session-1",
    attachments: [attachment],
  });
});

test("apiHistory preserves canonical message objects and session paging query", async () => {
  const apiHistorySource = extractFunction("apiHistory");
  const canonical = {
    id: 81,
    ts: "2026-08-18T12:00:00+00:00",
    from: "human",
    kind: "user",
    text: "canonical",
    meta: { api_session: "api-session-1" },
  };
  const harness = new Function("canonical", `
    const USE_MOCK = false;
    const Mock = { history() { throw new Error("mock path used"); } };
    let requestedPath = "";
    let merged;
    function ensureServerHistoryCache() {}
    function effectiveApiSession() { return "api-session-1"; }
    function mergeServerHistoryCache(messages) { merged = messages; }
    async function appFetch(path) {
      requestedPath = path;
      return { ok: true, json: async () => ({ messages: [canonical] }) };
    }
    ${apiHistorySource}
    return { apiHistory, requestedPath: () => requestedPath, merged: () => merged };
  `)(canonical);

  const messages = await harness.apiHistory({ since: 7, limit: 25 });
  const query = new URL(harness.requestedPath(), "https://relay.test");

  assert.strictEqual(messages[0], canonical);
  assert.strictEqual(harness.merged()[0], canonical);
  assert.equal(query.pathname, "/app/history");
  assert.equal(query.searchParams.get("since"), "7");
  assert.equal(query.searchParams.get("limit"), "25");
  assert.equal(query.searchParams.get("session_id"), "api-session-1");
});

test("attachment authentication is canonical, fragment-safe, and origin-bound", () => {
  const normalizeSource = extractFunction("normalizeAttachmentUrl");
  const attUrlSource = extractFunction("attUrl");
  const harness = new Function("GuiTingApi", `
    const API_BASE = "https://api.ouoalways.com/relay";
    const secret = "relay secret&value";
    const relayApi = GuiTingApi.create({apiBase:API_BASE,getToken:()=>secret});
    ${normalizeSource}
    ${attUrlSource}
    return { normalizeAttachmentUrl, attUrl };
  `)(require("./api-client.js"));

  assert.equal(
    harness.normalizeAttachmentUrl("/uploads/photo.jpg"),
    "https://api.ouoalways.com/relay/uploads/photo.jpg"
  );

  const canonical = new URL(harness.attUrl("/uploads/photo.jpg?download=1#preview"));
  assert.equal(canonical.origin, "https://api.ouoalways.com");
  assert.equal(canonical.pathname, "/relay/uploads/photo.jpg");
  assert.equal(canonical.searchParams.get("download"), "1");
  assert.equal(canonical.searchParams.get("token"), "relay secret&value");
  assert.equal(canonical.hash, "#preview");

  const replaced = new URL(harness.attUrl("/relay/uploads/photo.jpg?token=old"));
  assert.deepEqual(replaced.searchParams.getAll("token"), ["relay secret&value"]);

  const external = harness.attUrl("https://cdn.example/photo.jpg?download=1#preview");
  assert.equal(external, "https://cdn.example/photo.jpg?download=1#preview");
  assert.equal(external.includes("relay%20secret"), false);
});

test("P3 adapter treats backend provider as authority and creates explicitly", () => {
  assert.match(adapterSource, /const API_PROVIDER = "api";/);
  assert.match(adapterSource, /const CODEX_PROVIDER = "codex";/);
  assert.match(adapterSource, /if \(!hasOwn\(session, "provider"\)\) return API_PROVIDER;/);
  assert.match(adapterSource, /VALID_PROVIDERS\.has\(session\.provider\) \? session\.provider : "invalid"/);
  assert.match(adapterSource, /body: JSON\.stringify\(\{[\s\S]*?activate: true,[\s\S]*?provider,[\s\S]*?\}\)/);
  assert.match(adapterSource, /session_provider_mismatch/);
  assert.match(adapterSource, /window\.GuiTingSessionProvider = Object\.freeze/);

  assert.doesNotMatch(adapterSource, /session\.title[^\n]*(?:codex|api)/i);
  assert.doesNotMatch(adapterSource, /session\.pinned[^\n]*(?:codex|api)/i);
});

test("P3 Codex creation is advertised only by authenticated backend capabilities", () => {
  assert.match(adapterSource, /appFetch\("\/app\/provider\/capabilities"\)/);
  assert.match(adapterSource, /payload\?\.contract_version !== 1/);
  assert.match(adapterSource, /webSessions\.default_provider !== API_PROVIDER/);
  assert.match(adapterSource, /webSessions\.provider_immutable !== true/);
  assert.match(adapterSource, /providers\.api\.create !== true/);
  assert.match(adapterSource, /typeof providers\.codex\.create !== "boolean"/);
  assert.match(adapterSource, /providers\.codex\.text_only !== true/);
  assert.match(adapterSource, /codex: \{ create: false, text_only: true \}/);
  assert.match(adapterSource, /resetProviderCapabilities\(\)/);
  assert.match(adapterSource, /codexCreateButton\.hidden = unavailable/);
  assert.match(adapterSource, /await refreshProviderCapabilities\(\)/);
  assert.match(adapterSource, /if \(!providerCanCreate\(provider\)\)/);
  assert.match(adapterSource, /apiCreateButton\.textContent = "\+ API"/);
  assert.match(adapterSource, /codexCreateButton\.textContent = "\+ Codex"/);
  assert.match(adapterSource, /stopImmediatePropagation\(\)/);
});

test("P3 hard-delete UI is server-authoritative across API, legacy, and retired Codex", () => {
  assert.match(adapterSource, /let legacyAvailable = true/);
  assert.match(adapterSource, /let legacyDeleteAllowed = false/);
  assert.match(adapterSource, /target\.delete_allowed === true/);
  assert.match(adapterSource, /legacyAvailable && legacyDeleteAllowed/);
  assert.match(adapterSource, /method: "DELETE"/);
  assert.match(adapterSource, /deleted\?\.content_deleted !== true/);
  assert.match(adapterSource, /deleted\?\.memory_deleted !== false/);
  assert.match(adapterSource, /已形成的 Memory 不会自动删除。此操作不可恢复。/);
  assert.match(adapterSource, /web_session_delete_requires_retirement/);
  assert.match(adapterSource, /web_session_delete_job_active/);
  assert.match(adapterSource, /聊天记录已删除，但有附件文件清理失败/);
  assert.match(adapterSource, /已永久删除聊天记录/);
  assert.match(adapterSource, /legacyRow\.remove\(\)/);
  assert.match(adapterSource, /deleteSession: deleteConversation/);

  const installStart = adapterSource.indexOf("function installDeleteControl");
  const allowGuard = adapterSource.indexOf("!targetDeleteAllowed(target)", installStart);
  const buttonCreate = adapterSource.indexOf('document.createElement("button")', installStart);
  assert.notEqual(installStart, -1);
  assert.notEqual(allowGuard, -1);
  assert.notEqual(buttonCreate, -1);
  assert.ok(allowGuard < buttonCreate, "backend delete_allowed must gate delete UI creation");
});

test("P3 Codex Web sessions are text-only before upload and at send boundary", () => {
  assert.match(adapterSource, /const originalApiSend = apiSend/);
  assert.match(adapterSource, /provider === CODEX_PROVIDER \? "codex_text_only"/);
  assert.match(adapterSource, /const originalSendOneFile = sendOneFile/);
  assert.match(adapterSource, /Codex 窗口当前仅支持文本/);

  const fileWrapper = adapterSource.indexOf("sendOneFile = async function providerAwareSendOneFile");
  const originalFileCall = adapterSource.indexOf("return originalSendOneFile(file)", fileWrapper);
  const codexGuard = adapterSource.indexOf("if (provider === CODEX_PROVIDER)", fileWrapper);
  assert.notEqual(fileWrapper, -1);
  assert.notEqual(codexGuard, -1);
  assert.ok(codexGuard < originalFileCall, "Codex attachment guard must run before original upload path");
});

test("provider adapter JavaScript parses without executing browser hooks", () => {
  assert.doesNotThrow(() => new Function(adapterSource));
});

test("service worker and Android build inject P3 runtimes in authority-first lifecycle order", () => {
  assert.match(workerSource, /const CACHE = "companion-v18-recorded-question-20261212";/);
  assert.match(workerSource, /const SYNC_SCRIPT = "\.\/autonomous-sync\.js\?v=20261003-pwa-1";/);
  assert.match(workerSource, /const PROVIDER_SWITCH_SCRIPT = "\.\/provider-switch\.js\?v=20260830-p3f-1";/);
  assert.match(workerSource, /const LIFECYCLE_DELETE_SCRIPT = "\.\/lifecycle-delete\.js\?v=20260830-p3g-2";/);
  assert.match(buildSource, /autonomous-sync\.js\?v=20261003-pwa-1/);
  assert.match(buildSource, /provider-switch\.js\?v=20260830-p3f-1/);
  assert.match(buildSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);
  assert.match(auditSource, /autonomous-sync\.js\?v=20261003-pwa-1/);
  assert.match(auditSource, /provider-switch\.js\?v=20260830-p3f-1/);
  assert.match(auditSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);
  assert.doesNotMatch(workerSource, /companion-v11-p3-lifecycle-delete-20260830/);

  const authorityDecl = workerSource.indexOf("const SYNC_SCRIPT");
  const switchDecl = workerSource.indexOf("const PROVIDER_SWITCH_SCRIPT");
  const lifecycleDecl = workerSource.indexOf("const LIFECYCLE_DELETE_SCRIPT");
  assert.notEqual(authorityDecl, -1);
  assert.notEqual(switchDecl, -1);
  assert.notEqual(lifecycleDecl, -1);
  assert.ok(authorityDecl < switchDecl, "provider authority must be declared before switch UI");
  assert.ok(switchDecl < lifecycleDecl, "switch UI must be declared before destructive lifecycle UI");

  const bypass = workerSource.indexOf('url.origin === API_URL.origin');
  const interception = workerSource.indexOf("e.respondWith");
  assert.notEqual(bypass, -1);
  assert.ok(bypass < interception, "API bypass must run before service-worker interception");
});

