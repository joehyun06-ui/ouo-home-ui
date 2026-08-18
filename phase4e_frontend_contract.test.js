"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const indexSource = readFileSync(join(__dirname, "index.html"), "utf8");
const workerSource = readFileSync(join(__dirname, "sw.js"), "utf8");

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
    /const API_BASE = "https:\/\/api\.ouoalways\.com\/relay";/
  );
  assert.match(indexSource, /const USE_MOCK = false;/);
  assert.match(indexSource, /appFetch\("\/app\/send"/);
  assert.match(indexSource, /appFetch\(`\/app\/history\?/);
  assert.match(indexSource, /EventSource\(`\$\{API_BASE\}\/app\/stream\?token=/);
  assert.match(indexSource, /appFetch\("\/app\/sessions"/);
  assert.match(indexSource, /fetch\(`\$\{API_BASE\}\/healthz`/);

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
  const harness = new Function(`
    const API_BASE = "https://api.ouoalways.com/relay";
    const secret = "relay secret&value";
    ${normalizeSource}
    ${attUrlSource}
    return { normalizeAttachmentUrl, attUrl };
  `)();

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

test("service worker cache is bumped and API traffic bypasses interception", () => {
  assert.match(workerSource, /const CACHE = "companion-v5-canonical-relay-20260818";/);
  assert.doesNotMatch(workerSource, /companion-v4-autonomous-sync/);
  const bypass = workerSource.indexOf('url.origin === "https://api.ouoalways.com"');
  const interception = workerSource.indexOf("e.respondWith");
  assert.notEqual(bypass, -1);
  assert.ok(bypass < interception, "API bypass must run before service-worker interception");
});
