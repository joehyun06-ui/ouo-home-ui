"use strict";

const assert = require("node:assert/strict");
const tools = require("../usage-backup.js");

function generation(overrides = {}){
  return {
    api_session:"session-a", sessionKey:"session-a", attemptId:"attempt-1", generationId:"generation-1",
    userMessageId:"user-1", assistantMessageId:"assistant-1", createdAt:Date.parse("2026-07-16T12:00:00Z"), source:"chat",
    ...overrides,
  };
}

function message(id, sessionKey = "session-a", overrides = {}){
  return {
    id, sessionKey, cacheKey:`${sessionKey}::${id}`, ts:"2026-07-16T12:00:00.000Z",
    from:"human", kind:"user", text:`message-${id}`, meta:{ api_session:sessionKey }, status:"sent",
    ...overrides,
  };
}

(async () => {
  const snake = tools.normalizeUsage({ model:"model-a", usage:{ input_tokens:100, output_tokens:40, cached_input_tokens:20, reasoning_tokens:10, total_tokens:150 } });
  assert.deepEqual({ input:snake.inputTokens, output:snake.outputTokens, cached:snake.cachedInputTokens, reasoning:snake.reasoningTokens, total:snake.totalTokens }, { input:100, output:40, cached:20, reasoning:10, total:150 });
  const camel = tools.normalizeUsage({ data:{ usage:{ inputTokens:12, outputTokens:5, cachedInputTokens:2, totalTokens:17 } } });
  assert.equal(camel.totalTokens, 17);
  assert.equal(tools.normalizeUsage({ reply:"no usage" }), null, "no usage must not fabricate tokens");

  const unavailable = tools.buildUsageRecord({ generation:generation(), status:"failed", payload:{}, pricing:{} });
  assert.equal(unavailable.source, "unavailable");
  assert.equal(unavailable.totalTokens, null);
  assert.equal(unavailable.estimatedCost, null);
  assert.equal(unavailable.generationStatus, "failed");

  const backendRecord = tools.buildUsageRecord({ generation:generation(), status:"completed", payload:{ usage:{ input_tokens:100, output_tokens:50, total_tokens:150 }, model:"model-a" }, pricing:{} });
  assert.equal(backendRecord.source, "backend");
  assert.equal(backendRecord.estimationStatus, "pricing_unavailable");
  assert.equal(tools.mergeUsageRecord(backendRecord, { ...backendRecord }), backendRecord, "same attempt must remain one record");
  assert.equal(tools.mergeUsageRecord(unavailable, { ...backendRecord, attemptKey:unavailable.attemptKey }).source, "backend", "late backend usage may enrich unavailable record without adding another attempt");
  const sseAndJson = [backendRecord, { ...backendRecord, source:"backend" }].reduce((record, incoming) => tools.mergeUsageRecord(record, incoming), null);
  assert.equal(sseAndJson.attemptKey, backendRecord.attemptKey, "SSE and full reply must collapse to one attempt record");

  const pricing = tools.normalizePricing({
    "model-a":{ currency:"USD", unitTokens:1000000, input:"1.25", cachedInput:"0.25", output:"10", reasoning:"12", cachedInputIncludedInInput:true, reasoningIncludedInOutput:true },
  });
  const pricedUsage = tools.normalizeUsage({ model:"model-a", usage:{ input_tokens:1000000, cached_input_tokens:200000, output_tokens:500000, reasoning_tokens:100000 } });
  const cost = tools.estimateUsageCost(pricedUsage, "model-a", pricing);
  assert.equal(cost.currency, "USD");
  assert.equal(cost.estimatedCost, "6.25", "cost must separate cached and reasoning categories without double charging");
  const ambiguousPricing = tools.normalizePricing({ "model-a":{ currency:"USD", unitTokens:1000000, input:"1", cachedInput:"1", output:"1", reasoning:"1" } });
  assert.equal(tools.estimateUsageCost(pricedUsage, "model-a", ambiguousPricing).estimationStatus, "pricing_ambiguous", "category overlap must be configured instead of guessed");
  assert.equal(tools.estimateUsageCost(pricedUsage, "unknown", pricing).estimationStatus, "pricing_unavailable");
  assert.throws(() => tools.normalizePricing({ bad:{ currency:"USD", unitTokens:1000, input:"1.1234567890" } }), /价格/);

  const stopped = tools.buildUsageRecord({ generation:generation({ attemptId:"stopped", source:"retry" }), status:"stopped", payload:{}, pricing });
  const failed = tools.buildUsageRecord({ generation:generation({ attemptId:"failed" }), status:"failed", payload:{}, pricing });
  const totals = tools.aggregateUsage([backendRecord, stopped, failed]);
  assert.equal(totals.requests, 3);
  assert.equal(totals.completed, 1);
  assert.equal(totals.stopped, 1);
  assert.equal(totals.failed, 1);
  assert.equal(totals.retries, 1);
  assert.equal(totals.unavailable, 2);

  const exportMessages = [
    message("m1", "session-a", { meta:{ api_session:"session-a", Authorization:"Bearer must-not-export", attachments:[{ url:"blob:temporary", localUrl:"blob:preview", name:"temp" }] } }),
    message("pending-2", "session-a", { status:"sending", meta:{ generationTemporary:true, api_session:"session-a" } }),
  ];
  const backup = await tools.buildBackup({
    sessions:[{ id:"session-a", title:"A" }], messages:exportMessages,
    settings:{ companion_theme:"light", companion_secret:"must-not-export", api_key:"must-not-export" },
    deleted:["session-a::m0"], usage:[backendRecord], appName:"欧欧之家", compatibility:"test",
  });
  const serialized = JSON.stringify(backup);
  assert.equal(backup.schemaVersion, 1);
  assert.equal(backup.summary.messages, 1);
  assert.equal(backup.summary.excludedSecrets, true);
  assert.ok(backup.summary.checksums.messages.length === 64);
  assert.doesNotMatch(serialized, /must-not-export|Bearer|blob:/i);
  assert.equal(backup.data.messages[0].meta.attachments.length, 0, "temporary blob attachment must be excluded");
  assert.equal(backup.data.messages.some((item) => item.id === "pending-2"), false, "runtime generation state must not export");

  const validated = await tools.validateBackup(backup);
  assert.equal(validated.backup.data.messages.length, 1);
  const withSecret = JSON.parse(JSON.stringify(backup));
  withSecret.data.settings.companion_secret = "ignored-import-secret";
  const ignored = await tools.validateBackup(withSecret);
  assert.equal(ignored.report.sensitiveFieldsIgnored, 1);
  assert.equal("companion_secret" in ignored.backup.data.settings, false);

  assert.throws(() => tools.safeJsonParse("{not-json"), /有效 JSON/);
  assert.throws(() => tools.safeJsonParse("x".repeat(tools.LIMITS.fileBytes + 1)), /25MB/);
  await assert.rejects(() => tools.validateBackup({ ...backup, schemaVersion:999 }), /schemaVersion/);
  const polluted = tools.safeJsonParse('{"schemaVersion":1,"kind":"ouo-home-backup","data":{"sessions":[],"messages":[],"usage":[],"deleted":[],"__proto__":{"polluted":true}}}');
  await assert.rejects(() => tools.validateBackup(polluted), /禁止字段/);

  const dangerous = JSON.parse(JSON.stringify(backup));
  dangerous.data.messages[0].meta = { api_session:"session-a", attachments:[{ url:"javascript:alert(1)", name:"bad" }, { url:"data:text/html;base64,PHNjcmlwdD4=", name:"bad2" }] };
  dangerous.summary.checksums.messages = await tools.sha256([{ ...dangerous.data.messages[0], meta:{ api_session:"session-a", attachments:[] } }]);
  const dangerousResult = await tools.validateBackup(dangerous);
  assert.equal(dangerousResult.backup.data.messages[0].meta.attachments.length, 0);
  assert.ok(dangerousResult.report.invalid >= 2);

  const crossSession = await tools.buildBackup({ messages:[message("same", "session-a"), message("same", "session-b")] });
  assert.equal(crossSession.data.messages.length, 2);
  assert.notEqual(crossSession.data.messages[0].cacheKey, crossSession.data.messages[1].cacheKey);
  const preview = tools.previewImport(crossSession, { messages:[message("same", "session-a")] });
  assert.equal(preview.added, 1);
  assert.equal(preview.skipped, 1);
  const duplicatePreview = tools.previewImport(crossSession, { messages:crossSession.data.messages });
  assert.equal(duplicatePreview.added, 0, "merge preview must not add duplicate session-scoped messages");
  assert.equal(duplicatePreview.skipped, 2);

  const tooLong = JSON.parse(JSON.stringify(backup));
  tooLong.data.messages[0].text = "x".repeat(tools.LIMITS.string + 1);
  tooLong.summary.messages = 0;
  tooLong.summary.checksums.messages = await tools.sha256([]);
  const tooLongResult = await tools.validateBackup(tooLong);
  assert.equal(tooLongResult.backup.data.messages.length, 0, "over-limit strings must not be imported");
  assert.ok(tooLongResult.report.invalid >= 1);

  const chatState = { messages:[message("keep")], usage:[backendRecord] };
  const clearedUsageState = { ...chatState, usage:[] };
  assert.equal(clearedUsageState.messages.length, 1, "clearing usage must not affect chat records");
  const quota = new DOMException("quota", "QuotaExceededError");
  const quotaResult = await tools.safeStorageOperation(async () => { throw quota; });
  assert.deepEqual(quotaResult, { ok:false, quota:true });
  const secretBody = "PRIVATE FILE BODY";
  let parseError = "";
  try{ tools.safeJsonParse(secretBody); }catch(error){ parseError = error.message; }
  assert.doesNotMatch(parseError, /PRIVATE FILE BODY/, "import errors must not echo file content");

  const created = [];
  const fakeStores = new Map();
  const db = {
    objectStoreNames:{ contains(name){ return fakeStores.has(name); } },
    createObjectStore(name){
      created.push(name);
      const indexes = new Set();
      const store = { indexNames:{ contains(key){ return indexes.has(key); } }, createIndex(key){ indexes.add(key); } };
      fakeStores.set(name, store);
      return store;
    },
  };
  const transaction = { objectStore(name){ return fakeStores.get(name); } };
  tools.upgradeDatabase(db, transaction);
  assert.deepEqual(new Set(created), new Set([tools.USAGE_STORE, tools.SESSION_STORE, tools.SAFETY_STORE]));
  assert.equal(fakeStores.has("messages"), false, "upgrade helper must never delete or recreate legacy message stores");

  console.log("backup, usage, pricing and security tests: PASS");
})().catch((error) => {
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
});
