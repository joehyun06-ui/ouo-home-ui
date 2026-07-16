/* 欧欧之家：本地使用统计、灾备校验与安全存储核心。无密钥、无价格默认值。 */
(function bootstrapOuoDataTools(root, factory){
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.OuoDataTools = Object.freeze(api);
})(typeof globalThis !== "undefined" ? globalThis : this, function createOuoDataTools(){
  "use strict";

  const BACKUP_SCHEMA_VERSION = 1;
  const USAGE_SCHEMA_VERSION = 1;
  const DATA_DB_VERSION = 3;
  const USAGE_STORE = "usage_records";
  const SESSION_STORE = "backup_sessions";
  const SAFETY_STORE = "safety_backups";
  const MESSAGE_STORE = "messages_by_session";
  const SECRET_KEY_PATTERN = /(secret|token|password|passwd|api[_-]?key|authorization|credential)/i;
  const PUBLIC_USAGE_FIELD_KEYS = new Set([
    "inputtokens", "outputtokens", "cachedinputtokens", "reasoningtokens", "totaltokens",
    "prompttokens", "completiontokens", "cachereadinputtokens", "outputreasoningtokens",
    "unittokens", "excludedsecrets",
  ]);
  const POLLUTION_KEYS = new Set(["__proto__", "prototype", "constructor"]);
  const USAGE_STATUS = new Set(["completed", "stopped", "failed"]);
  const USAGE_SOURCE = new Set(["backend", "estimated", "unavailable"]);
  const MESSAGE_FROM = new Set(["human", "ai", "system"]);
  const MESSAGE_KIND = new Set(["user", "reply", "thinking", "act", "call", "system"]);
  const MESSAGE_STATUS = new Set(["sent", "completed"]);
  const SETTING_KEYS = new Set([
    "companion_theme", "companion_avatar", "companion_profile_remark", "companion_push",
    "companion_sound", "companion_api_session_pick", "companion_brain",
    "companion_pick_model", "companion_pick_effort", "companion_pick_context",
  ]);
  const LIMITS = Object.freeze({
    fileBytes:25 * 1024 * 1024,
    sessions:5000,
    messages:200000,
    usage:100000,
    string:1024 * 1024,
    title:500,
    model:500,
  });

  function safeLog(level, code, details = {}){
    if (level === "debug") return;
    const clean = {};
    ["name", "status", "count", "store", "operation"].forEach((key) => {
      const value = details && details[key];
      if (typeof value === "string" || typeof value === "number") clean[key] = String(value).slice(0, 120);
    });
    const writer = level === "error" ? console.error : console.warn;
    writer.call(console, `[ouo:${String(code || "event").replace(/[^a-z0-9_-]/gi, "").slice(0, 48)}]`, clean);
  }

  function plainObject(value){
    return !!value && Object.prototype.toString.call(value) === "[object Object]";
  }

  function isSensitiveDataKey(key){
    const normalized = String(key || "").replace(/[_-]/g, "").toLowerCase();
    return SECRET_KEY_PATTERN.test(String(key || "")) && !PUBLIC_USAGE_FIELD_KEYS.has(normalized);
  }

  function finiteToken(value){
    if (value === undefined || value === null || value === "") return null;
    const number = Number(value);
    return Number.isSafeInteger(number) && number >= 0 ? number : null;
  }

  function firstToken(containers, aliases){
    for (const container of containers){
      if (!plainObject(container)) continue;
      for (const alias of aliases){
        const value = finiteToken(container[alias]);
        if (value !== null) return value;
      }
    }
    return null;
  }

  function collectUsageContainers(payload){
    const containers = [];
    const add = (value) => { if (plainObject(value) && !containers.includes(value)) containers.push(value); };
    add(payload?.usage);
    add(payload?.meta?.usage);
    add(payload?.data?.usage);
    add(payload?.data?.meta?.usage);
    add(payload?.payload?.usage);
    add(payload?.payload?.meta?.usage);
    return containers;
  }

  function normalizeUsage(payload){
    const containers = collectUsageContainers(payload);
    if (!containers.length) return null;
    const inputTokens = firstToken(containers, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens"]);
    const outputTokens = firstToken(containers, ["output_tokens", "outputTokens", "completion_tokens", "completionTokens"]);
    const cachedInputTokens = firstToken(containers, ["cached_input_tokens", "cachedInputTokens", "cache_read_input_tokens", "cacheReadInputTokens"]);
    const reasoningTokens = firstToken(containers, ["reasoning_tokens", "reasoningTokens", "output_reasoning_tokens", "outputReasoningTokens"]);
    const explicitTotal = firstToken(containers, ["total_tokens", "totalTokens"]);
    if ([inputTokens, outputTokens, cachedInputTokens, reasoningTokens, explicitTotal].every((value) => value === null)) return null;
    // Cached input and reasoning are commonly subsets of input/output. Do not
    // double-count them when the backend omits an explicit total.
    const derivedTotal = (inputTokens ?? 0) + (outputTokens ?? reasoningTokens ?? 0);
    const totalTokens = explicitTotal ?? derivedTotal;
    const model = containers.map((item) => item.model || item.model_name || item.modelName).find((value) => typeof value === "string" && value.trim())
      || [payload?.model, payload?.model_name, payload?.modelName, payload?.meta?.model].find((value) => typeof value === "string" && value.trim())
      || "";
    return Object.freeze({
      inputTokens, outputTokens, cachedInputTokens, reasoningTokens, totalTokens,
      model:String(model || "").trim().slice(0, LIMITS.model), source:"backend",
    });
  }

  function decimalToNano(value){
    const text = String(value ?? "").trim();
    if (!/^\d+(?:\.\d{1,9})?$/.test(text)) throw new Error("价格必须是最多 9 位小数的非负十进制数");
    const [whole, fraction = ""] = text.split(".");
    return BigInt(whole) * 1000000000n + BigInt((fraction + "000000000").slice(0, 9));
  }

  function nanoToDecimal(value){
    const amount = BigInt(value || 0);
    const whole = amount / 1000000000n;
    const fraction = String(amount % 1000000000n).padStart(9, "0").replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : String(whole);
  }

  function normalizePricing(raw){
    if (raw === undefined || raw === null) return Object.freeze({});
    if (!plainObject(raw)) throw new Error("MODEL_PRICING 必须是对象");
    const result = Object.create(null);
    for (const [model, value] of Object.entries(raw)){
      if (!model.trim() || model.length > LIMITS.model || POLLUTION_KEYS.has(model)) throw new Error("MODEL_PRICING 包含非法模型名称");
      if (!plainObject(value)) throw new Error(`模型 ${model} 的价格配置必须是对象`);
      const allowed = new Set(["currency", "unitTokens", "input", "cachedInput", "output", "reasoning", "cachedInputIncludedInInput", "reasoningIncludedInOutput"]);
      if (Object.keys(value).some((key) => !allowed.has(key))) throw new Error(`模型 ${model} 包含未知价格字段`);
      const unitTokens = Number(value.unitTokens);
      if (!Number.isSafeInteger(unitTokens) || unitTokens <= 0) throw new Error(`模型 ${model} 的 unitTokens 必须是正整数`);
      const currency = String(value.currency || "").trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`模型 ${model} 的 currency 必须是三字母代码`);
      const pricesNano = {};
      ["input", "cachedInput", "output", "reasoning"].forEach((key) => {
        if (value[key] !== undefined) pricesNano[key] = decimalToNano(value[key]).toString();
      });
      ["cachedInputIncludedInInput", "reasoningIncludedInOutput"].forEach((key) => {
        if (value[key] !== undefined && typeof value[key] !== "boolean") throw new Error(`模型 ${model} 的 ${key} 必须是布尔值`);
      });
      if (!Object.keys(pricesNano).length) throw new Error(`模型 ${model} 至少需要一个价格字段`);
      result[model] = Object.freeze({
        currency, unitTokens, pricesNano:Object.freeze(pricesNano),
        cachedInputIncludedInInput:value.cachedInputIncludedInInput,
        reasoningIncludedInOutput:value.reasoningIncludedInOutput,
      });
    }
    return Object.freeze(result);
  }

  function estimateUsageCost(usage, model, pricing){
    if (!usage) return { estimatedCost:null, costNano:null, currency:"", estimationStatus:"unavailable" };
    const entry = pricing?.[model || usage.model];
    if (!entry) return { estimatedCost:null, costNano:null, currency:"", estimationStatus:"pricing_unavailable" };
    const required = [[usage.inputTokens, "input"], [usage.outputTokens, "output"], [usage.cachedInputTokens, "cachedInput"], [usage.reasoningTokens, "reasoning"]];
    if (required.some(([tokens, key]) => Number(tokens || 0) > 0 && entry.pricesNano[key] === undefined)) return { estimatedCost:null, costNano:null, currency:entry.currency, estimationStatus:"pricing_incomplete" };
    if (Number(usage.cachedInputTokens || 0) > 0 && usage.inputTokens !== null && usage.inputTokens !== undefined && typeof entry.cachedInputIncludedInInput !== "boolean") return { estimatedCost:null, costNano:null, currency:entry.currency, estimationStatus:"pricing_ambiguous" };
    if (Number(usage.reasoningTokens || 0) > 0 && usage.outputTokens !== null && usage.outputTokens !== undefined && typeof entry.reasoningIncludedInOutput !== "boolean") return { estimatedCost:null, costNano:null, currency:entry.currency, estimationStatus:"pricing_ambiguous" };
    const billableInput = entry.cachedInputIncludedInInput === true ? Math.max(0, (usage.inputTokens ?? 0) - (usage.cachedInputTokens ?? 0)) : usage.inputTokens;
    const billableOutput = entry.reasoningIncludedInOutput === true ? Math.max(0, (usage.outputTokens ?? 0) - (usage.reasoningTokens ?? 0)) : usage.outputTokens;
    const components = [
      [billableInput, entry.pricesNano.input],
      [usage.cachedInputTokens, entry.pricesNano.cachedInput],
      [billableOutput, entry.pricesNano.output],
      [usage.reasoningTokens, entry.pricesNano.reasoning],
    ];
    let total = 0n;
    for (const [tokens, price] of components){
      if (tokens === null || tokens === undefined || price === undefined) continue;
      const numerator = BigInt(tokens) * BigInt(price);
      total += (numerator + BigInt(Math.floor(entry.unitTokens / 2))) / BigInt(entry.unitTokens);
    }
    return { estimatedCost:nanoToDecimal(total), costNano:total.toString(), currency:entry.currency, estimationStatus:"estimated_from_config" };
  }

  function buildUsageRecord({ generation = {}, status, payload = null, pricing = {} } = {}){
    if (!USAGE_STATUS.has(status)) throw new Error("usage generation status 非法");
    const usage = normalizeUsage(payload) || normalizeUsage(generation.usagePayload);
    const model = String(usage?.model || generation.model || "").slice(0, LIMITS.model);
    const estimate = estimateUsageCost(usage, model, pricing);
    const attemptId = String(generation.serverAttemptId || generation.attemptId || generation.generationId || "").slice(0, 500);
    if (!attemptId) throw new Error("usage 缺少 attempt ID");
    const apiSession = String(generation.api_session || generation.sessionKey || "").slice(0, 500);
    return Object.freeze({
      schemaVersion:USAGE_SCHEMA_VERSION,
      attemptKey:`${apiSession || "__legacy__"}::${attemptId}`,
      api_session:apiSession,
      attemptId,
      requestId:String(generation.serverGenerationId || generation.generationId || attemptId).slice(0, 500),
      timestamp:new Date(generation.createdAt || Date.now()).toISOString(),
      model,
      inputTokens:usage?.inputTokens ?? null,
      outputTokens:usage?.outputTokens ?? null,
      cachedInputTokens:usage?.cachedInputTokens ?? null,
      reasoningTokens:usage?.reasoningTokens ?? null,
      totalTokens:usage?.totalTokens ?? null,
      estimatedCost:estimate.estimatedCost,
      costNano:estimate.costNano,
      currency:estimate.currency,
      estimationStatus:estimate.estimationStatus,
      source:usage ? "backend" : "unavailable",
      generationStatus:status,
      retryKind:generation.source === "retry" ? "retry" : (generation.source === "again" ? "again" : "none"),
      deliveryUncertain:!!generation.deliveryUncertain,
      userMessageId:generation.userMessageId == null ? "" : String(generation.userMessageId).slice(0, 500),
      assistantMessageId:generation.assistantMessageId == null ? "" : String(generation.assistantMessageId).slice(0, 500),
    });
  }

  function aggregateUsage(records, { sessionId = null, since = 0 } = {}){
    const result = { requests:0, inputTokens:0, outputTokens:0, cachedInputTokens:0, reasoningTokens:0, totalTokens:0, completed:0, stopped:0, failed:0, retries:0, estimated:0, unavailable:0, currencies:{} };
    for (const record of records || []){
      if (sessionId !== null && String(record.api_session || "") !== String(sessionId || "")) continue;
      if (since && new Date(record.timestamp).getTime() < since) continue;
      result.requests += 1;
      ["inputTokens", "outputTokens", "cachedInputTokens", "reasoningTokens", "totalTokens"].forEach((key) => { result[key] += finiteToken(record[key]) ?? 0; });
      if (USAGE_STATUS.has(record.generationStatus)) result[record.generationStatus] += 1;
      if (record.retryKind === "retry" || record.retryKind === "again") result.retries += 1;
      if (record.source === "estimated") result.estimated += 1;
      if (record.source === "unavailable") result.unavailable += 1;
      if (record.costNano !== null && record.costNano !== undefined && /^[0-9]+$/.test(String(record.costNano)) && /^[A-Z]{3}$/.test(record.currency || "")){
        result.currencies[record.currency] = (BigInt(result.currencies[record.currency] || "0") + BigInt(record.costNano)).toString();
      }
    }
    result.costs = Object.entries(result.currencies).map(([currency, nano]) => ({ currency, amount:nanoToDecimal(nano), costNano:nano }));
    delete result.currencies;
    return result;
  }

  function assertNoPollution(value, path = "backup"){
    if (!value || typeof value !== "object") return;
    for (const key of Object.keys(value)){
      if (POLLUTION_KEYS.has(key)) throw new Error(`${path} 包含禁止字段`);
      assertNoPollution(value[key], `${path}.${key}`);
    }
  }

  function stripSensitive(value, report, path = "backup"){
    if (Array.isArray(value)) return value.map((item, index) => stripSensitive(item, report, `${path}[${index}]`));
    if (!plainObject(value)) return value;
    const output = Object.create(null);
    for (const [key, child] of Object.entries(value)){
      if (isSensitiveDataKey(key)) { report.sensitiveFieldsIgnored += 1; continue; }
      output[key] = stripSensitive(child, report, `${path}.${key}`);
    }
    return output;
  }

  function safeUrl(value, { allowedOrigins = [], allowImageData = false } = {}){
    const text = String(value || "").trim();
    if (!text || text.length > 4096) return "";
    if (/^blob:/i.test(text) || /^javascript:/i.test(text) || /^data:text\/html/i.test(text)) return "";
    if (allowImageData && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(text)) return text;
    if (/^\/(?!\/)/.test(text) && !text.split(/[?#]/, 1)[0].split("/").includes("..")){
      const local = new URL(text, "https://ouo.invalid");
      if (Array.from(local.searchParams.keys()).some((key) => SECRET_KEY_PATTERN.test(key))) return "";
      return text;
    }
    try{
      const url = new URL(text);
      if (url.protocol !== "https:") return "";
      const origins = new Set((allowedOrigins || []).map(String));
      return origins.has(url.origin) ? url.href : "";
    }catch(_){ return ""; }
  }

  function sanitizeMeta(value, report, options, depth = 0){
    if (depth > 12) { report.invalid += 1; return null; }
    if (value === null || typeof value === "boolean" || typeof value === "number") return value;
    if (typeof value === "string"){
      if (value.length > LIMITS.string) { report.invalid += 1; return null; }
      if (/^blob:/i.test(value) || /^javascript:/i.test(value) || /^data:text\/html/i.test(value) || /^Bearer\s/i.test(value)) { report.invalid += 1; return null; }
      return value.slice(0, LIMITS.string);
    }
    if (Array.isArray(value)) return value.slice(0, 1000).map((item) => sanitizeMeta(item, report, options, depth + 1)).filter((item) => item !== undefined);
    if (!plainObject(value)) return null;
    const result = Object.create(null);
    for (const [key, child] of Object.entries(value)){
      if (isSensitiveDataKey(key)) { report.sensitiveFieldsIgnored += 1; continue; }
      if (["generationTemporary", "streaming", "typing", "controller", "eventSource", "replyBuffer", "thinkingBuffer"].includes(key)) { report.skipped += 1; continue; }
      if (/(?:url|href|src)$/i.test(key)){
        const cleaned = safeUrl(child, options);
        if (cleaned) result[key] = cleaned; else report.invalid += 1;
        continue;
      }
      result[key] = sanitizeMeta(child, report, options, depth + 1);
    }
    if (Array.isArray(result.attachments)) result.attachments = result.attachments.filter((item) => plainObject(item) && typeof item.url === "string" && item.url);
    return result;
  }

  function sanitizeSession(value, report){
    if (!plainObject(value)) { report.invalid += 1; return null; }
    if (String(value.id ?? "").length > 500 || String(value.title || "").length > LIMITS.title) { report.invalid += 1; return null; }
    const id = String(value.id ?? "").trim().slice(0, 500);
    if (!id) { report.invalid += 1; return null; }
    return { id, title:String(value.title || "恢复的对话").slice(0, LIMITS.title), since_id:finiteToken(value.since_id) ?? 0, local_only:!!value.local_only };
  }

  function sanitizeMessage(value, report, options = {}){
    if (!plainObject(value)) { report.invalid += 1; return null; }
    if (String(value.id ?? "").length > 500 || String(value.sessionKey || value.meta?.api_session || "").length > 500 || String(value.text || "").length > LIMITS.string) { report.invalid += 1; return null; }
    const id = String(value.id ?? "").trim().slice(0, 500);
    const sessionKey = String(value.sessionKey || value.meta?.api_session || "__legacy__").slice(0, 500) || "__legacy__";
    const from = String(value.from || "");
    const kind = String(value.kind || "");
    const status = String(value.status || "sent");
    if (!id || !MESSAGE_FROM.has(from) || !MESSAGE_KIND.has(kind) || !MESSAGE_STATUS.has(status)) { report.invalid += 1; return null; }
    if (String(id).startsWith("pending-") || value.meta?.generationTemporary || ["sending", "waiting", "streaming", "stopped", "interrupted", "failed", "generation-failed"].includes(status)) { report.skipped += 1; return null; }
    const timestamp = new Date(value.ts || 0);
    if (!Number.isFinite(timestamp.getTime())) { report.invalid += 1; return null; }
    const meta = sanitizeMeta(value.meta || {}, report, options);
    return { cacheKey:`${sessionKey}::${id}`, sessionKey, id, ts:timestamp.toISOString(), from, kind, text:String(value.text || "").slice(0, LIMITS.string), meta, status:"sent" };
  }

  function sanitizeUsageRecord(value, report){
    if (!plainObject(value)) { report.invalid += 1; return null; }
    if ([value.attemptId, value.api_session, value.requestId, value.userMessageId, value.assistantMessageId].some((item) => String(item || "").length > 500) || String(value.model || "").length > LIMITS.model) { report.invalid += 1; return null; }
    const attemptId = String(value.attemptId || "").slice(0, 500);
    const apiSession = String(value.api_session || "").slice(0, 500);
    if (!attemptId || !USAGE_STATUS.has(value.generationStatus)) { report.invalid += 1; return null; }
    const parsedTimestamp = new Date(value.timestamp || 0);
    if (!Number.isFinite(parsedTimestamp.getTime())) { report.invalid += 1; return null; }
    const record = {
      schemaVersion:USAGE_SCHEMA_VERSION, attemptKey:`${apiSession || "__legacy__"}::${attemptId}`, api_session:apiSession, attemptId,
      requestId:String(value.requestId || attemptId).slice(0, 500), timestamp:parsedTimestamp.toISOString(), model:String(value.model || "").slice(0, LIMITS.model),
      inputTokens:finiteToken(value.inputTokens), outputTokens:finiteToken(value.outputTokens), cachedInputTokens:finiteToken(value.cachedInputTokens), reasoningTokens:finiteToken(value.reasoningTokens), totalTokens:finiteToken(value.totalTokens),
      estimatedCost:null, costNano:null, currency:"", estimationStatus:"unavailable", source:USAGE_SOURCE.has(value.source) ? value.source : "unavailable",
      generationStatus:value.generationStatus, retryKind:["retry", "again"].includes(value.retryKind) ? value.retryKind : "none", deliveryUncertain:!!value.deliveryUncertain,
      userMessageId:String(value.userMessageId || "").slice(0, 500), assistantMessageId:String(value.assistantMessageId || "").slice(0, 500),
    };
    if (value.costNano !== null && /^[0-9]+$/.test(String(value.costNano)) && /^[A-Z]{3}$/.test(String(value.currency || ""))){
      record.costNano = String(value.costNano); record.estimatedCost = nanoToDecimal(record.costNano); record.currency = String(value.currency); record.estimationStatus = "estimated_from_config";
    }
    return record;
  }

  function sanitizeSettings(value, report){
    const output = {};
    if (!plainObject(value)) return output;
    for (const [key, setting] of Object.entries(value)){
      if (SECRET_KEY_PATTERN.test(key)) { report.sensitiveFieldsIgnored += 1; continue; }
      if (!SETTING_KEYS.has(key)) { report.skipped += 1; continue; }
      if (String(setting ?? "").length > LIMITS.string) { report.invalid += 1; continue; }
      const text = String(setting ?? "").slice(0, LIMITS.string);
      if (key === "companion_avatar"){
        const avatar = safeUrl(text, { allowImageData:true });
        if (avatar) output[key] = avatar; else report.invalid += 1;
      }else output[key] = text;
    }
    return output;
  }

  function stableStringify(value){
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
    if (plainObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  }

  async function sha256(value){
    if (!globalThis.crypto?.subtle) return "unavailable";
    const bytes = new TextEncoder().encode(stableStringify(value));
    const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function sanitizeBatch(items, sanitizer, report, onProgress, phase){
    const output = [];
    const list = Array.isArray(items) ? items : [];
    for (let index = 0; index < list.length; index += 1){
      const clean = sanitizer(list[index], report);
      if (clean) output.push(clean);
      if (index && index % 500 === 0){
        if (typeof onProgress === "function") onProgress({ phase, completed:index, total:list.length });
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    if (typeof onProgress === "function") onProgress({ phase, completed:list.length, total:list.length });
    return output;
  }

  async function buildBackup({ sessions = [], messages = [], settings = {}, deleted = [], usage = [], appName = "欧欧之家", compatibility = "web-v1", allowedOrigins = [], onProgress = null } = {}){
    const report = { invalid:0, skipped:0, sensitiveFieldsIgnored:0 };
    const cleanSessions = await sanitizeBatch(sessions, sanitizeSession, report, onProgress, "sessions");
    const cleanMessages = await sanitizeBatch(messages, (item, currentReport) => sanitizeMessage(item, currentReport, { allowedOrigins }), report, onProgress, "messages");
    const cleanUsage = await sanitizeBatch(usage, sanitizeUsageRecord, report, onProgress, "usage");
    const cleanSettings = sanitizeSettings(settings, report);
    const cleanDeleted = Array.from(new Set((deleted || []).map(String).filter((item) => item.length <= 1000))).slice(0, LIMITS.messages);
    const data = { sessions:cleanSessions, messages:cleanMessages, settings:cleanSettings, deleted:cleanDeleted, usage:cleanUsage };
    const checksums = {};
    for (const [key, section] of Object.entries(data)){
      if (typeof onProgress === "function") onProgress({ phase:`checksum:${key}`, completed:0, total:1 });
      checksums[key] = await sha256(section);
      if (checksums[key] === "unavailable") throw new Error("当前浏览器不支持安全备份校验摘要");
    }
    return {
      schemaVersion:BACKUP_SCHEMA_VERSION, kind:"ouo-home-backup", exportedAt:new Date().toISOString(),
      app:{ name:String(appName || "欧欧之家").slice(0, 200), compatibility:String(compatibility || "web-v1").slice(0, 200) },
      summary:{ sessions:cleanSessions.length, messages:cleanMessages.length, settings:Object.keys(cleanSettings).length, usage:cleanUsage.length, deleted:cleanDeleted.length, checksums, excludedSecrets:true, skipped:report.skipped, invalid:report.invalid },
      data,
    };
  }

  function safeJsonParse(text){
    if (typeof text !== "string") throw new Error("备份文件必须是文本 JSON");
    if (new TextEncoder().encode(text).byteLength > LIMITS.fileBytes) throw new Error("备份文件超过 25MB 上限");
    try{ return JSON.parse(text); }
    catch(_){ throw new Error("备份文件不是有效 JSON"); }
  }

  async function validateBackup(raw, { allowedOrigins = [] } = {}){
    assertNoPollution(raw);
    const report = { invalid:0, skipped:0, sensitiveFieldsIgnored:0 };
    const clean = stripSensitive(raw, report);
    if (!plainObject(clean) || clean.kind !== "ouo-home-backup") throw new Error("不是欧欧之家备份文件");
    if (clean.schemaVersion !== BACKUP_SCHEMA_VERSION) throw new Error("不支持的备份 schemaVersion");
    if (!plainObject(clean.data)) throw new Error("备份缺少 data 区块");
    ["sessions", "messages", "usage", "deleted"].forEach((key) => { if (!Array.isArray(clean.data[key])) throw new Error(`备份 ${key} 类型错误`); });
    if (clean.data.sessions.length > LIMITS.sessions || clean.data.messages.length > LIMITS.messages || clean.data.usage.length > LIMITS.usage) throw new Error("备份记录数量超过安全上限");
    const sessions = clean.data.sessions.map((item) => sanitizeSession(item, report)).filter(Boolean);
    const messages = clean.data.messages.map((item) => sanitizeMessage(item, report, { allowedOrigins })).filter(Boolean);
    const usage = clean.data.usage.map((item) => sanitizeUsageRecord(item, report)).filter(Boolean);
    const settings = sanitizeSettings(clean.data.settings || {}, report);
    const deleted = Array.from(new Set(clean.data.deleted.map(String).filter((item) => item.length <= 1000))).slice(0, LIMITS.messages);
    const backup = { schemaVersion:BACKUP_SCHEMA_VERSION, kind:"ouo-home-backup", exportedAt:String(clean.exportedAt || ""), app:plainObject(clean.app) ? clean.app : {}, summary:plainObject(clean.summary) ? clean.summary : {}, data:{ sessions, messages, settings, deleted, usage } };
    const expected = clean.summary?.checksums;
    if (!plainObject(expected)) throw new Error("备份缺少区块校验摘要");
    for (const [key, section] of Object.entries(backup.data)){
      if (!/^[a-f0-9]{64}$/i.test(String(expected[key] || ""))) throw new Error(`备份 ${key} 缺少有效校验摘要`);
      const actual = await sha256(section);
      if (actual !== expected[key]) throw new Error(`备份 ${key} 校验摘要不匹配`);
    }
    const summaryCounts = { sessions:sessions.length, messages:messages.length, settings:Object.keys(settings).length, usage:usage.length, deleted:deleted.length };
    for (const [key, count] of Object.entries(summaryCounts)) if (Number(clean.summary?.[key]) !== count) throw new Error(`备份 ${key} 数量摘要不匹配`);
    return { backup, report };
  }

  function previewImport(backup, { sessions = [], messages = [], usage = [] } = {}){
    const localSessions = new Set(sessions.map((item) => String(item.id)));
    const localMessages = new Map(messages.map((item) => [String(item.cacheKey || `${item.sessionKey}::${item.id}`), item]));
    const localUsage = new Set(usage.map((item) => String(item.attemptKey)));
    let added = 0, conflicts = 0, skipped = 0;
    for (const item of backup.data.sessions) localSessions.has(String(item.id)) ? conflicts++ : added++;
    for (const item of backup.data.messages){
      const local = localMessages.get(item.cacheKey);
      if (!local) added++;
      else if (new Date(local.ts).getTime() >= new Date(item.ts).getTime()) skipped++;
      else conflicts++;
    }
    for (const item of backup.data.usage) localUsage.has(item.attemptKey) ? skipped++ : added++;
    return { added, conflicts, skipped, invalid:Number(backup.summary?.invalid || 0), sessions:backup.data.sessions.length, messages:backup.data.messages.length, usage:backup.data.usage.length };
  }

  function upgradeDatabase(db, transaction){
    if (!db.objectStoreNames.contains(USAGE_STORE)){
      const usage = db.createObjectStore(USAGE_STORE, { keyPath:"attemptKey" });
      usage.createIndex("api_session", "api_session", { unique:false });
      usage.createIndex("timestamp", "timestamp", { unique:false });
    }
    if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE, { keyPath:"id" });
    if (!db.objectStoreNames.contains(SAFETY_STORE)) db.createObjectStore(SAFETY_STORE, { keyPath:"id" });
    const usage = transaction && db.objectStoreNames.contains(USAGE_STORE) ? transaction.objectStore(USAGE_STORE) : null;
    if (usage && !usage.indexNames.contains("api_session")) usage.createIndex("api_session", "api_session", { unique:false });
    if (usage && !usage.indexNames.contains("timestamp")) usage.createIndex("timestamp", "timestamp", { unique:false });
  }

  function requestPromise(request){
    return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error("IndexedDB request failed")); });
  }

  function transactionPromise(transaction){
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction aborted"));
      transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
    });
  }

  async function putUsageRecord(db, record){
    try{
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(USAGE_STORE, "readwrite");
        const store = tx.objectStore(USAGE_STORE);
        let existing = null;
        const getRequest = store.get(record.attemptKey);
        getRequest.onsuccess = () => {
          existing = getRequest.result || null;
          const selected = mergeUsageRecord(existing, record);
          if (selected !== existing) store.put(selected);
        };
        getRequest.onerror = () => reject(getRequest.error || new Error("IndexedDB usage read failed"));
        tx.oncomplete = () => resolve({ ok:true, duplicate:!!existing });
        tx.onabort = () => reject(tx.error || new Error("IndexedDB usage transaction aborted"));
        tx.onerror = () => reject(tx.error || new Error("IndexedDB usage transaction failed"));
      });
    }catch(error){
      if (error?.name === "QuotaExceededError") return { ok:false, quota:true };
      safeLog("warn", "usage_store_failed", { name:error?.name || "Error", store:USAGE_STORE });
      return { ok:false, quota:false };
    }
  }

  function mergeUsageRecord(existing, incoming){
    if (!existing) return incoming;
    if (existing.attemptKey !== incoming.attemptKey) throw new Error("attemptKey 不匹配");
    if (existing.source === "backend" || incoming.source !== "backend") return existing;
    return incoming;
  }

  async function safeStorageOperation(operation){
    try{ return { ok:true, value:await operation() }; }
    catch(error){
      if (error?.name === "QuotaExceededError") return { ok:false, quota:true };
      return { ok:false, quota:false, name:error?.name || "Error" };
    }
  }

  async function getAllFromStore(db, storeName){
    if (!db.objectStoreNames.contains(storeName)) return [];
    const tx = db.transaction(storeName, "readonly");
    const values = await requestPromise(tx.objectStore(storeName).getAll());
    await transactionPromise(tx);
    return values || [];
  }

  async function clearUsageRecords(db){
    const tx = db.transaction(USAGE_STORE, "readwrite");
    tx.objectStore(USAGE_STORE).clear();
    await transactionPromise(tx);
  }

  async function saveSafetyBackup(db, backup){
    const tx = db.transaction(SAFETY_STORE, "readwrite");
    const store = tx.objectStore(SAFETY_STORE);
    store.put({ id:`safety-${Date.now()}`, createdAt:new Date().toISOString(), backup });
    let retained = 0;
    store.openCursor(null, "prev").onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      retained += 1;
      if (retained > 3) cursor.delete();
      cursor.continue();
    };
    await transactionPromise(tx);
  }

  async function applyBackupToDb(db, backup, mode = "merge"){
    if (mode !== "merge" && mode !== "replace") throw new Error("恢复模式非法");
    const storeNames = [MESSAGE_STORE, USAGE_STORE, SESSION_STORE];
    const existingMessages = mode === "merge" ? await getAllFromStore(db, MESSAGE_STORE) : [];
    const existingUsage = mode === "merge" ? await getAllFromStore(db, USAGE_STORE) : [];
    const existingSessions = mode === "merge" ? await getAllFromStore(db, SESSION_STORE) : [];
    const messageMap = new Map(existingMessages.map((item) => [item.cacheKey, item]));
    const usageKeys = new Set(existingUsage.map((item) => item.attemptKey));
    const sessionKeys = new Set(existingSessions.map((item) => String(item.id)));
    const tx = db.transaction(storeNames, "readwrite");
    const messageStore = tx.objectStore(MESSAGE_STORE);
    const usageStore = tx.objectStore(USAGE_STORE);
    const sessionStore = tx.objectStore(SESSION_STORE);
    if (mode === "replace"){ messageStore.clear(); usageStore.clear(); sessionStore.clear(); }
    backup.data.sessions.forEach((item) => { if (mode === "replace" || !sessionKeys.has(String(item.id))) sessionStore.put({ ...item, local_only:true }); });
    backup.data.messages.forEach((item) => {
      const local = messageMap.get(item.cacheKey);
      if (mode === "replace" || !local || new Date(item.ts).getTime() > new Date(local.ts).getTime()){
        const { status:_runtimeStatus, ...persisted } = item;
        messageStore.put(persisted);
      }
    });
    backup.data.usage.forEach((item) => { if (mode === "replace" || !usageKeys.has(item.attemptKey)) usageStore.put(item); });
    await transactionPromise(tx);
    return { ok:true };
  }

  function storageEstimate(){
    if (!globalThis.navigator?.storage?.estimate) return Promise.resolve(null);
    return globalThis.navigator.storage.estimate().then((value) => ({ usage:Number(value.usage || 0), quota:Number(value.quota || 0) })).catch(() => null);
  }

  return {
    BACKUP_SCHEMA_VERSION, USAGE_SCHEMA_VERSION, DATA_DB_VERSION, USAGE_STORE, SESSION_STORE, SAFETY_STORE, MESSAGE_STORE, LIMITS, SETTING_KEYS,
    safeLog, normalizeUsage, normalizePricing, estimateUsageCost, buildUsageRecord, aggregateUsage,
    safeUrl, safeJsonParse, buildBackup, validateBackup, previewImport,
    upgradeDatabase, putUsageRecord, mergeUsageRecord, safeStorageOperation, getAllFromStore, clearUsageRecords, saveSafetyBackup, applyBackupToDb, storageEstimate,
    decimalToNano, nanoToDecimal, sanitizeMessage, sha256,
  };
});
