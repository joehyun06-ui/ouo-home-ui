"use strict";

const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const html = fs.readFileSync(require("path").join(__dirname, "..", "index.html"), "utf8");
function slice(start, end){
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  assert(from >= 0 && to > from, `missing source range: ${start}`);
  return html.slice(from, to);
}

const source = [
  slice("const GENERATION_ACTIVE_STATES", "const deletedKeys"),
  slice("function generationSessionKey", "async function relayFetch"),
  slice("function ensureRealtimeLifecycle", "function openStream"),
  slice("function streamKindFromEvent", "function backfill("),
  slice("function generationAttachmentsAreReusable", "/* ════════════ 附件发送"),
].join("\n");

function createHarness(){
  const testSetTimeout = (fn, ms) => {
    const timer = setTimeout(fn, ms);
    if (ms >= 1000 && timer.unref) timer.unref();
    return timer;
  };
  const context = {
    AbortController,
    DOMException,
    console,
    setTimeout:testSetTimeout,
    clearTimeout,
    setInterval:(fn, ms) => ({ fn, ms }),
    clearInterval:() => {},
    Date,
    Map,
    Set,
    Object,
    Array,
    String,
    Error,
    Event:function Event(){},
  };
  vm.createContext(context);
  vm.runInContext(`
    const LEGACY_SESSION_ID = "__legacy__";
    let activeApiSession = "s1";
    let sessionEpoch = 1;
    let streamFlushTimer = null;
    const streamDeltaBuffers = new Map();
    const STREAM_FLUSH_MS = 1;
    const STREAM_STALE_MS = 40;
    let es = { readyState:1, close(){ this.closed = (this.closed || 0) + 1; } };
    let streamWatchTimer = null, backfillTimer = null, healthTimer = null;
    let openStreamCalls = 0, backfillCalls = 0, healthCalls = 0;
    let connected = true;
    let lastStreamEventAt = Date.now();
    const BACKFILL_MS = 20;
    const USE_MOCK = false;
    const DATA_TOOLS = null;
    const MODEL_PRICING = {};
    let secret = "test-placeholder";
    const messageByKey = new Map();
    let chatMessages = [];
    const seen = new Set();
    const openThinkKeys = new Set();
    const deletedKeys = new Set();
    const freshKeys = new Set();
    let optimisticSeq = 0;
    let cacheWrites = 0;
    let postCalls = 0;
    let lastToast = "";
    let confirmCalls = 0;
    let confirmResult = true;
    const loaded = new Map();
    const pendingOutgoing = [];
    const classSet = new Set();
    const sendBtn = {
      disabled:false, title:"",
      classList:{ toggle(k,v){ v ? classSet.add(k) : classSet.delete(k); }, remove(k){ classSet.delete(k); }, add(k){ classSet.add(k); } },
      setAttribute(k,v){ this[k] = v; }, addEventListener(){}, offsetWidth:1,
    };
    const inputEl = { disabled:false, value:"", style:{}, addEventListener(){}, dispatchEvent(){}, focus(){} };
    const micBtn = { classList:{ add(){}, remove(){} } };
    const window = { VoiceCall:null, confirm(){ confirmCalls++; return confirmResult; } };
    const document = { hidden:false };
    function normalizeSessionId(id){ return id && id !== LEGACY_SESSION_ID ? String(id) : LEGACY_SESSION_ID; }
    function captureSessionContext(id = activeApiSession){ return Object.freeze({ epoch:sessionEpoch, sessionId:normalizeSessionId(id) }); }
    function isSessionContextCurrent(c){ return !!c && c.epoch === sessionEpoch && c.sessionId === normalizeSessionId(activeApiSession); }
    function effectiveApiSession(){ return activeApiSession === LEGACY_SESSION_ID ? "" : activeApiSession; }
    function activeSessionObj(){ return null; }
    function msgKey(id){ return String(id); }
    function setMessage(raw){
      const key = msgKey(raw.id), existing = messageByKey.get(key);
      if (existing) Object.assign(existing, raw, { _key:key });
      else { const m = { ...raw, meta:raw.meta || {}, _key:key }; messageByKey.set(key, m); chatMessages.push(m); }
      return messageByKey.get(key);
    }
    function removeMessage(id){
      const key = msgKey(id), value = messageByKey.get(key);
      if (!value) return null;
      messageByKey.delete(key); chatMessages = chatMessages.filter((m) => m !== value); seen.delete(key); return value;
    }
    function confirmOptimistic(oldId, newId, patch){
      const oldKey = msgKey(oldId), realKey = msgKey(newId), value = messageByKey.get(oldKey);
      if (!value) return null;
      messageByKey.delete(oldKey); seen.delete(oldKey);
      Object.assign(value, patch || {}, { id:newId, _key:realKey, status:"sent" });
      messageByKey.set(realKey, value); seen.add(realKey); return value;
    }
    function sortedMessages(){ return chatMessages.slice(); }
    function loadedHistoryIds(id){ const key=String(id); if(!loaded.has(key))loaded.set(key,new Set()); return loaded.get(key); }
    function deletedMessageKey(message){ return String(message?.id ?? message); }
    function rememberPendingOutgoing(tempKey,text,ts){ pendingOutgoing.push({tempKey,text,ts}); }
    function dropPendingOutgoing(tempKey){ for(let i=pendingOutgoing.length-1;i>=0;i--)if(pendingOutgoing[i].tempKey===tempKey)pendingOutgoing.splice(i,1); }
    function renderStatus(){}
    function invalidateRows(){}
    function nearBottom(){ return true; }
    function scheduleRender(){}
    function scheduleTerminalRender(){}
    function scheduleCacheSave(){ cacheWrites++; }
    function showNewMsgPill(){}
    function showToast(text){ lastToast=String(text); }
    function safeLog(){}
    function playSendSound(){}
    function ensureAudio(){}
    function openStream(){ openStreamCalls++; es={readyState:1,close(){this.closed=(this.closed||0)+1;}}; }
    function backfill(){ backfillCalls++; }
    async function apiHealth(){ healthCalls++; return true; }
    function setConn(){}
    function msgInActiveSession(m){ return !m.meta?.api_session || m.meta.api_session === effectiveApiSession(); }
    function applyContextStatus(){}
    function applyReaction(){}
    function claimPendingOutgoing(){ return false; }
    function scrollToBottom(){}
    var apiSendImpl = async () => ({ id:"user-default", reply:"ok", replyPresent:true, acknowledged:true });
    var postResolve = null;
    async function apiSend(...args){ postCalls++; return apiSendImpl(...args); }
  `, context);
  vm.runInContext(source, context);
  return context;
}

function reset(context, session = "s1"){
  vm.runInContext(`
    generationBySession.forEach((g) => {
      clearGenerationTimer(g,"slowTimer"); clearGenerationTimer(g,"interruptTimer"); clearGenerationTimer(g,"typingTimer");
      clearGenerationTimer(g,"associationTimer"); clearGenerationTimer(g,"releaseTimer"); clearGenerationEarlyEvents(g);
    });
    generationBySession.clear(); streamDeltaBuffers.clear();
    messageByKey.clear(); chatMessages = []; seen.clear(); openThinkKeys.clear(); pendingOutgoing.length = 0; deletedKeys.clear();
    activeApiSession = ${JSON.stringify(session)}; sessionEpoch += 1; cacheWrites = 0; postCalls = 0; lastToast = ""; confirmCalls = 0; confirmResult = true;
    es = { readyState:1, close(){ this.closed = (this.closed || 0) + 1; } }; connected = true;
    streamWatchTimer = null; backfillTimer = null; healthTimer = null; openStreamCalls = 0; backfillCalls = 0; healthCalls = 0;
  `, context);
}

function addUserAndGeneration(context, id = "u-temp"){
  vm.runInContext(`setMessage({id:${JSON.stringify(id)},ts:new Date().toISOString(),from:"human",kind:"user",text:"hello",meta:{api_session:"s1"},status:"sending"})`, context);
  const generation = context.createGenerationContext({ text:"hello", userMessageKey:id });
  context.createAssistantPlaceholder(generation);
  context.clearGenerationTimer(generation, "slowTimer");
  return generation;
}

(async () => {
  const c = createHarness();
  let generation;

  // Strongly identified early delta is buffered, then replayed after POST binds streamId.
  reset(c);
  vm.runInContext('apiSendImpl = () => new Promise((resolve) => { postResolve = resolve; });', c);
  let pendingPost = c.startGenerationAttempt({ text:"early stream" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  generation = c.currentGeneration();
  c.onMessage({ type:"reply_delta", meta:{ streamId:"early-stream", apiSession:"s1" }, text:"early answer" }, generation.sessionContext);
  assert.equal(generation.earlyEvents.length, 1);
  assert.equal(generation.replyBuffer, "");
  vm.runInContext('postResolve({id:"early-user",userMessageId:"early-user",reply:"",replyPresent:false,streamId:"early-stream"})', c);
  await pendingPost;
  c.flushStreamDeltas();
  assert.equal(generation.replyBuffer, "early answer", "matched early delta must replay");
  c.onMessage({ type:"done", streamId:"early-stream", apiSession:"s1" }, generation.sessionContext);
  assert.equal(generation.state, "completed");

  // replyTo can safely correlate an early done frame.
  reset(c);
  vm.runInContext('apiSendImpl = () => new Promise((resolve) => { postResolve = resolve; });', c);
  pendingPost = c.startGenerationAttempt({ text:"early done" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  generation = c.currentGeneration();
  c.onMessage({ type:"done", replyTo:"reply-user", apiSession:"s1", reply:"reply from early done" }, generation.sessionContext);
  assert.equal(generation.earlyEvents.length, 1);
  vm.runInContext('postResolve({id:"reply-user",userMessageId:"reply-user",reply:"",replyPresent:false})', c);
  await pendingPost;
  assert.equal(generation.state, "completed");
  assert.equal(generation.replyBuffer, "reply from early done");

  // api_session alone is never enough; the hard association timeout exits waiting.
  reset(c);
  vm.runInContext('apiSendImpl = () => new Promise((resolve) => { postResolve = resolve; });', c);
  pendingPost = c.startGenerationAttempt({ text:"anonymous event" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  generation = c.currentGeneration();
  c.onMessage({ type:"reply_delta", api_session:"s1", text:"must not attach" }, generation.sessionContext);
  assert.equal(generation.earlyEvents.length, 0);
  vm.runInContext('postResolve({id:"anonymous-user",reply:"",replyPresent:false})', c);
  await pendingPost;
  c.expireGenerationAssociation(generation);
  assert.equal(generation.state, "failed");
  assert.equal(vm.runInContext('chatMessages.find((m)=>m.from==="ai").meta.generationFailure.label', c), "流式协议缺少关联标识，无法安全接收回复");

  // Identity extraction is uniform across top-level/meta and rejects conflicts.
  let identity = c.normalizeStreamEventIdentity({ stream_id:"same", meta:{ streamId:"same" }, data:{ apiSession:"s1" } });
  assert.equal(identity.streamId, "same");
  assert.equal(identity.apiSession, "s1");
  assert.equal(identity.invalid, false);
  identity = c.normalizeStreamEventIdentity({ stream_id:"one", meta:{ streamId:"two" } });
  assert.equal(identity.invalid, true);

  // Full JSON completion suppresses correlated done and anonymous full SSE duplicates.
  reset(c);
  vm.runInContext('apiSendImpl = async () => ({id:"json-user",userMessageId:"json-user",assistantMessageId:"json-ai",streamId:"json-stream",reply:"json answer",replyPresent:true});', c);
  generation = await c.startGenerationAttempt({ text:"json" });
  c.onMessage({ type:"done", stream_id:"json-stream", api_session:"s1" }, generation.sessionContext);
  c.onMessage({ id:"late-anonymous", from:"ai", kind:"reply", text:"duplicate", meta:{api_session:"s1"} }, generation.sessionContext);
  c.setMessage({ id:"json-ai", from:"ai", kind:"reply", text:"json answer", meta:{api_session:"s1"}, status:"sent" });
  assert.equal(vm.runInContext('chatMessages.filter((m)=>m.from==="ai"&&m.kind==="reply").length', c), 1);
  assert.equal(vm.runInContext('chatMessages.find((m)=>m.from==="ai").text', c), "json answer");

  // Delta followed by a matching full SSE reply completes the same bubble.
  reset(c);
  generation = addUserAndGeneration(c);
  c.transitionGeneration(generation, "waiting", { acknowledged:true, postSettled:true, streamId:"full-stream" });
  c.queueStreamDelta({ type:"reply_delta", meta:{streamId:"full-stream",apiSession:"s1"}, text:"partial " }, generation, generation.sessionContext);
  c.flushStreamDeltas();
  c.onMessage({ id:"full-ai", from:"ai", kind:"reply", text:"partial answer", payload:{stream_id:"full-stream",api_session:"s1"} }, generation.sessionContext);
  assert.equal(generation.state, "completed");
  assert.equal(vm.runInContext('chatMessages.filter((m)=>m.from==="ai"&&m.kind==="reply").length', c), 1);
  assert.equal(generation.replyBuffer, "partial answer");

  // done actively flushes the final throttled delta.
  reset(c);
  generation = addUserAndGeneration(c);
  c.transitionGeneration(generation, "waiting", { acknowledged:true, postSettled:true, streamId:"flush-stream" });
  c.queueStreamDelta({ type:"reply_delta", streamId:"flush-stream", apiSession:"s1", text:"last buffered text" }, generation, generation.sessionContext);
  c.onMessage({ type:"done", streamId:"flush-stream", apiSession:"s1" }, generation.sessionContext);
  assert.equal(generation.state, "completed");
  assert.equal(generation.replyBuffer, "last buffered text");

  // Local stop keeps the shared EventSource and restores every lifecycle timer.
  reset(c);
  generation = addUserAndGeneration(c);
  vm.runInContext('streamWatchTimer=null;backfillTimer=null;healthTimer=null;', c);
  const sharedStream = vm.runInContext('es', c);
  assert.equal(c.stopCurrentGeneration(), true);
  assert.equal(vm.runInContext('es', c), sharedStream);
  assert.equal(vm.runInContext('!!streamWatchTimer&&!!backfillTimer&&!!healthTimer', c), true);
  assert.equal(c.stopCurrentGeneration(), false, "double stop remains idempotent");

  // Existing es does not prevent missing timers from being repaired (visibility path).
  reset(c);
  vm.runInContext('streamWatchTimer=null;backfillTimer=null;healthTimer=null;', c);
  c.ensureRealtimeLifecycle(c.captureSessionContext());
  assert.equal(vm.runInContext('openStreamCalls', c), 0);
  assert.equal(vm.runInContext('!!streamWatchTimer&&!!backfillTimer&&!!healthTimer', c), true);

  // Unrelated SSE messages cannot clear an attempt's interrupt timer.
  reset(c);
  generation = addUserAndGeneration(c);
  c.transitionGeneration(generation, "waiting", { acknowledged:true, postSettled:true, streamId:"owned-stream" });
  c.armGenerationInterruptTimer(generation);
  const interruptTimer = generation.interruptTimer;
  c.onMessage({ type:"context_status", api_session:"s1", status:{} }, generation.sessionContext);
  assert.equal(generation.interruptTimer, interruptTimer);

  // Stopping before POST confirmation records delivery uncertainty.
  reset(c);
  generation = addUserAndGeneration(c);
  generation.postCount = 1;
  generation.postSettled = false;
  c.stopCurrentGeneration();
  assert.equal(generation.deliveryUncertain, true);
  assert.equal(vm.runInContext('chatMessages.find((m)=>m.from==="human").meta.deliveryUncertain', c), true);

  // A 2xx protocol failure requires risk confirmation before one explicit retry POST.
  reset(c);
  vm.runInContext('apiSendImpl = async () => { const error=new Error("PROTOCOL_ERROR: invalid JSON"); error.deliveryUncertain=true; throw error; };', c);
  await c.startGenerationAttempt({ text:"protocol retry" });
  const protocolUserKey = vm.runInContext('chatMessages.find((m)=>m.from==="human")._key', c);
  assert.equal(vm.runInContext('chatMessages.find((m)=>m.from==="human").meta.deliveryUncertain', c), true);
  vm.runInContext('apiSendImpl = async () => ({id:"protocol-user-2",reply:"ok",replyPresent:true});', c);
  vm.runInContext('confirmResult=false;', c);
  await c.handleGenerationMessageAction("retry", protocolUserKey);
  assert.equal(vm.runInContext('postCalls', c), 1, "cancelled confirmation must not create an attempt");
  assert.equal(vm.runInContext('chatMessages.find((m)=>m.from==="human").status', c), "failed");
  vm.runInContext('confirmResult=true;', c);
  await c.handleGenerationMessageAction("retry", protocolUserKey);
  assert.equal(vm.runInContext('confirmCalls', c), 2);
  assert.equal(vm.runInContext('postCalls', c), 2, "each attempt performs exactly one POST");

  // Missing generationUserKey target never falls back to an earlier human message.
  reset(c);
  vm.runInContext(`
    setMessage({id:"older-user",ts:new Date().toISOString(),from:"human",kind:"user",text:"wrong",meta:{api_session:"s1"},status:"sent"});
    setMessage({id:"orphan-ai",ts:new Date().toISOString(),from:"ai",kind:"reply",text:"broken",meta:{api_session:"s1",generationUserKey:"missing-user"},status:"interrupted"});
  `, c);
  await c.handleGenerationMessageAction("again", "orphan-ai");
  assert.equal(vm.runInContext('postCalls', c), 0);
  assert.equal(vm.runInContext('lastToast', c), "找不到原始用户消息，无法安全再次请求");

  // Session disposal clears early events, and terminal release drops retained context.
  reset(c);
  generation = addUserAndGeneration(c);
  c.onMessage({ type:"reply_delta", stream_id:"switch-stream", api_session:"s1", text:"queued" }, generation.sessionContext);
  assert.equal(generation.earlyEvents.length, 1);
  c.disposeGenerationForSession("s1");
  assert.equal(generation.earlyEvents.length, 0);
  assert.equal(vm.runInContext('generationBySession.size', c), 0);

  reset(c);
  generation = addUserAndGeneration(c);
  generation.attachments = [{ url:"memory-only" }];
  c.transitionGeneration(generation, "completed");
  assert.equal(vm.runInContext('generationBySession.size', c), 1);
  c.releaseTerminalGeneration(generation);
  assert.equal(vm.runInContext('generationBySession.size', c), 0);
  assert.equal(generation.attachments.length, 0);

  const fresh = createHarness();
  assert.equal(vm.runInContext('generationBySession.size', fresh), 0, "refresh must not restore active generation");

  console.log("chat generation identity, early-event, lifecycle, stop and retry tests: PASS");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
