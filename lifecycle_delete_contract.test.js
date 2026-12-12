"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");

const lifecycleSource = readFileSync(join(__dirname, "lifecycle-delete.js"), "utf8");
const workerSource = readFileSync(join(__dirname, "android", "web", "sw.js"), "utf8");
const buildSource = readFileSync(join(__dirname, "scripts", "build-web.mjs"), "utf8");
const auditSource = readFileSync(join(__dirname, "scripts", "audit-android-build.mjs"), "utf8");

test("active Codex lifecycle delete is backend-provider authoritative", () => {
  assert.match(lifecycleSource, /const CODEX_PROVIDER = "codex";/);
  assert.match(lifecycleSource, /api\.readProvider\(session\) === CODEX_PROVIDER/);
  assert.match(lifecycleSource, /session\.delete_allowed !== true/);
  assert.match(lifecycleSource, /api\.readProvider\(current\) !== CODEX_PROVIDER/);
  assert.match(lifecycleSource, /current\.delete_allowed !== true/);

  assert.doesNotMatch(lifecycleSource, /session\.pinned[^\n]*(?:codex|api)/i);
  assert.doesNotMatch(lifecycleSource, /current\.pinned[^\n]*(?:codex|api)/i);
  assert.doesNotMatch(lifecycleSource, /session\.title[^\n]*===?[^\n]*(?:codex|api)/i);
});

test("active Codex delete confirms once, retires, rechecks authority, then hard-deletes", () => {
  const confirms = lifecycleSource.match(/window\.confirm\(/g) || [];
  assert.equal(confirms.length, 1, "active lifecycle delete must have exactly one confirmation");

  const preflightRefresh = lifecycleSource.indexOf("await api.refreshDeleteState()");
  const confirmAt = lifecycleSource.indexOf("window.confirm(");
  const retireAt = lifecycleSource.indexOf("/retire`");
  const validateRetireAt = lifecycleSource.indexOf("validateRetire(retirePayload, sid)");
  const postRetireRefresh = lifecycleSource.indexOf(
    "const refreshed = await api.refreshDeleteState()",
    validateRetireAt,
  );
  const providerRecheck = lifecycleSource.indexOf(
    "api.readProvider(current) !== CODEX_PROVIDER",
    postRetireRefresh,
  );
  const deleteAt = lifecycleSource.indexOf(
    "`/app/sessions/${encodeURIComponent(sid)}`",
    postRetireRefresh,
  );
  const finalRefresh = lifecycleSource.indexOf(
    "const finalState = await api.refreshDeleteState()",
    deleteAt,
  );

  for (const [label, value] of Object.entries({
    preflightRefresh,
    confirmAt,
    retireAt,
    validateRetireAt,
    postRetireRefresh,
    providerRecheck,
    deleteAt,
    finalRefresh,
  })) {
    assert.notEqual(value, -1, `${label} must exist`);
  }
  assert.ok(preflightRefresh < confirmAt);
  assert.ok(confirmAt < retireAt);
  assert.ok(retireAt < validateRetireAt);
  assert.ok(validateRetireAt < postRetireRefresh);
  assert.ok(postRetireRefresh < providerRecheck);
  assert.ok(providerRecheck < deleteAt);
  assert.ok(deleteAt < finalRefresh);

  assert.match(lifecycleSource, /retired\?\.provider !== CODEX_PROVIDER/);
  assert.match(lifecycleSource, /retired\?\.status !== "retired"/);
  assert.match(lifecycleSource, /retired\?\.delete_allowed !== true/);
  assert.match(lifecycleSource, /deleted\?\.content_deleted !== true/);
  assert.match(lifecycleSource, /deleted\?\.memory_deleted !== false/);
});

test("already-retired Codex delegates before lifecycle confirmation and never double-prompts after retire", () => {
  const delegateAt = lifecycleSource.indexOf("api.deleteSession(current)");
  const confirmAt = lifecycleSource.indexOf("window.confirm(");
  const retireAt = lifecycleSource.indexOf("/retire`");
  assert.notEqual(delegateAt, -1);
  assert.notEqual(confirmAt, -1);
  assert.notEqual(retireAt, -1);
  assert.ok(delegateAt < confirmAt, "already-deletable Codex may delegate before lifecycle prompt");
  assert.equal(
    lifecycleSource.indexOf("api.deleteSession(current)", retireAt),
    -1,
    "successful retirement must hard-delete directly rather than trigger a second confirmation",
  );
});

test("busy or uncertain retirement fails closed before hard-delete", () => {
  assert.match(lifecycleSource, /web_session_delete_job_active/);
  assert.match(lifecycleSource, /Codex 对话仍有任务在运行，稍后再删除/);
  assert.match(lifecycleSource, /web_session_retire_unavailable/);
  assert.match(lifecycleSource, /Codex 安全退役状态不确定，未继续删除/);
  assert.match(lifecycleSource, /retiredConfirmed/);
  assert.match(lifecycleSource, /Codex 已安全退役，但未继续删除；可稍后重试/);
  assert.match(lifecycleSource, /web_session_retire_forbidden/);
  assert.match(lifecycleSource, /Provider 状态已变化，未删除任何内容/);
});

test("post-DELETE failures distinguish committed from uncertain outcomes without retrying", () => {
  const attemptedAt = lifecycleSource.indexOf("deleteAttempted = true");
  const deleteAt = lifecycleSource.indexOf(
    "`/app/sessions/${encodeURIComponent(sid)}`",
    attemptedAt,
  );
  const validateAt = lifecycleSource.indexOf("validateDelete(deletePayload, sid)", deleteAt);
  const committedAt = lifecycleSource.indexOf("deleteCommitted = true", validateAt);
  const finalRefreshAt = lifecycleSource.indexOf(
    "const finalState = await api.refreshDeleteState()",
    committedAt,
  );
  for (const [label, value] of Object.entries({ attemptedAt, deleteAt, validateAt, committedAt, finalRefreshAt })) {
    assert.notEqual(value, -1, `${label} must exist`);
  }
  assert.ok(attemptedAt < deleteAt);
  assert.ok(deleteAt < validateAt);
  assert.ok(validateAt < committedAt);
  assert.ok(committedAt < finalRefreshAt);

  const catchAt = lifecycleSource.indexOf("} catch (error)", finalRefreshAt);
  const committedBranch = lifecycleSource.indexOf("if (deleteCommitted)", catchAt);
  const attemptedBranch = lifecycleSource.indexOf("else if (deleteAttempted)", committedBranch);
  const retiredBranch = lifecycleSource.indexOf("else if (retiredConfirmed)", attemptedBranch);
  assert.ok(catchAt < committedBranch && committedBranch < attemptedBranch && attemptedBranch < retiredBranch);
  assert.match(lifecycleSource, /Codex 对话已永久删除，但列表状态刷新失败；请刷新页面/);
  assert.match(lifecycleSource, /Codex 已安全退役；删除结果不确定，请刷新确认，未自动重试/);

  const deletes = lifecycleSource.match(/method: "DELETE"/g) || [];
  assert.equal(deletes.length, 1, "lifecycle controller must never retry hard-delete automatically");
});

test("lifecycle delete augments only active Codex rows without duplicating existing trash", () => {
  assert.match(lifecycleSource, /isActiveCodexDeleteCandidate\(session\)/);
  assert.match(lifecycleSource, /row\.querySelector\("\.p3-session-delete"\)/);
  assert.match(lifecycleSource, /p3-codex-lifecycle-delete/);
  assert.match(lifecycleSource, /renderSessionList = function renderLifecycleDeleteControls/);
  assert.match(lifecycleSource, /window\.GuiTingLifecycleDelete = Object\.freeze/);
});

test("runtime injection order is authority, switch, then destructive lifecycle", () => {
  assert.match(workerSource, /const CACHE = "companion-v18-recorded-question-20261212";/);
  assert.match(workerSource, /const LIFECYCLE_DELETE_SCRIPT = "\.\/lifecycle-delete\.js\?v=20260830-p3g-2";/);
  assert.match(buildSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);
  assert.match(auditSource, /lifecycle-delete\.js\?v=20260830-p3g-2/);

  const authority = workerSource.indexOf("const SYNC_SCRIPT");
  const providerSwitch = workerSource.indexOf("const PROVIDER_SWITCH_SCRIPT");
  const lifecycle = workerSource.indexOf("const LIFECYCLE_DELETE_SCRIPT");
  assert.ok(authority < providerSwitch && providerSwitch < lifecycle);

  const buildAuthority = buildSource.indexOf("autonomous-sync.js?v=20261003-pwa-1");
  const buildSwitch = buildSource.indexOf("provider-switch.js?v=20260830-p3f-1");
  const buildLifecycle = buildSource.indexOf("lifecycle-delete.js?v=20260830-p3g-2");
  assert.ok(buildAuthority < buildSwitch && buildSwitch < buildLifecycle);
});

test("lifecycle delete JavaScript parses without executing browser hooks", () => {
  assert.doesNotThrow(() => new Function(lifecycleSource));
});

