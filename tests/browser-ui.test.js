"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const QA_LOG = process.env.OUO_QA_LOG || "";
function progress(message){
  console.log(message);
  if (QA_LOG) fs.appendFileSync(QA_LOG, `${message}\n`);
}

const ROOT = path.resolve(__dirname, "..");
const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  process.env["ProgramFiles(x86)"] && path.join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
  process.env.PROGRAMFILES_X86 && path.join(process.env.PROGRAMFILES_X86, "Microsoft", "Edge", "Application", "msedge.exe"),
  process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Microsoft", "Edge", "Application", "msedge.exe"),
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean);
const EDGE = EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!EDGE) throw new Error("未找到 Microsoft Edge；可通过 EDGE_PATH 指定浏览器路径。");

const mime = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json"], [".png", "image/png"],
  [".webp", "image/webp"], [".svg", "image/svg+xml"], [".mp3", "audio/mpeg"],
]);

function freePort(){
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function delay(ms){ return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitFor(fn, label, timeout = 8000){
  const until = Date.now() + timeout;
  let lastError;
  while (Date.now() < until){
    try{
      const value = await fn();
      if (value) return value;
    }catch(error){ lastError = error; }
    await delay(50);
  }
  throw new Error(`${label} 超时${lastError ? `：${lastError.message}` : ""}`);
}

class Cdp {
  constructor(url){
    this.url = url;
    this.id = 0;
    this.pending = new Map();
  }
  async open(){
    this.socket = new WebSocket(this.url);
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result || {});
    });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("CDP WebSocket 连接超时")), 5000);
      this.socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once:true });
      this.socket.addEventListener("error", (event) => { clearTimeout(timeout); reject(event.error || new Error("CDP WebSocket 连接失败")); }, { once:true });
    });
  }
  call(method, params = {}){
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression){
    const result = await this.call("Runtime.evaluate", { expression, awaitPromise:true, returnByValue:true, userGesture:true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "页面脚本执行失败");
    return result.result?.value;
  }
  close(){ this.socket?.close(); }
}

(async () => {
  progress("[browser-ui] starting Edge regression");
  let scenario = "mock";
  const httpPort = await freePort();
  const debugPort = await freePort();
  const artifactDir = fs.mkdtempSync(path.join(os.tmpdir(), "ouo-browser-qa-"));
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "ouo-edge-profile-"));
  const configSource = fs.readFileSync(path.join(ROOT, "config.js"), "utf8");
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, `http://127.0.0.1:${httpPort}`);
    if (url.pathname === "/__scenario"){
      scenario = url.searchParams.get("name") || "mock";
      response.writeHead(204, { "Cache-Control":"no-store" }); response.end(); return;
    }
    if (url.pathname === "/config.js"){
      if (scenario === "bad"){
        response.writeHead(500, { "Content-Type":"text/plain", "Cache-Control":"no-store" }); response.end("configuration unavailable"); return;
      }
      const source = scenario === "mock" ? configSource.replace('"MODE": "real"', '"MODE": "mock"') : configSource;
      response.writeHead(200, { "Content-Type":"text/javascript; charset=utf-8", "Cache-Control":"no-store" }); response.end(source); return;
    }
    let pathname = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.resolve(ROOT, `.${pathname}`);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)){
      response.writeHead(403); response.end(); return;
    }
    fs.readFile(file, (error, data) => {
      if (error){ response.writeHead(404); response.end(); return; }
      response.writeHead(200, { "Content-Type":mime.get(path.extname(file).toLowerCase()) || "application/octet-stream", "Cache-Control":"no-store" });
      response.end(data);
    });
  });
  await new Promise((resolve, reject) => server.listen(httpPort, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  progress(`[browser-ui] HTTP ready on ${httpPort}`);

  const edge = spawn(EDGE, [
    "--headless=new", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
    "--remote-allow-origins=*",
    "--disable-gpu", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
    `http://127.0.0.1:${httpPort}/?qa=initial`,
  ], { stdio:["ignore", "pipe", "pipe"], windowsHide:true });
  progress(`[browser-ui] Edge spawned (${edge.pid || "unknown"}) on ${debugPort}`);
  edge.once("error", (error) => progress(`[browser-ui] Edge process error: ${error.message}`));
  edge.once("exit", (code, signal) => progress(`[browser-ui] Edge exited before cleanup: code=${code} signal=${signal || "none"}`));
  edge.stderr.on("data", (chunk) => {
    const line = String(chunk).trim().split(/\r?\n/).find(Boolean);
    if (line) progress(`[browser-ui] Edge stderr: ${line.replace(/\b(?:https?|wss?):\/\/\S+/gi, "[local-url]").slice(0, 240)}`);
  });
  let cdp;
  try{
    const page = await waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const pages = await response.json();
      return pages.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
    }, "Edge DevTools");
    progress("[browser-ui] DevTools page discovered");
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.open();
    progress("[browser-ui] CDP WebSocket open");
    await Promise.all([
      cdp.call("Page.enable"), cdp.call("Runtime.enable"), cdp.call("Network.enable"), cdp.call("DOM.enable"),
    ]);
    await cdp.call("Network.setBypassServiceWorker", { bypass:true });
    progress("[browser-ui] Edge/CDP ready");

    const setScenario = async (name) => { await fetch(`http://127.0.0.1:${httpPort}/__scenario?name=${encodeURIComponent(name)}`); };
    const navigate = async (name) => {
      await setScenario(name);
      await cdp.call("Page.navigate", { url:`http://127.0.0.1:${httpPort}/?qa=${name}-${Date.now()}` });
      await waitFor(() => cdp.evaluate("document.readyState !== 'loading' && !!document.body"), `${name} 页面加载`, 15000);
    };
    const visible = (selector) => cdp.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});return !!e && !e.hidden && !e.classList.contains('hidden') && getComputedStyle(e).display!=='none'})()`);
    const click = (selector) => cdp.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
    const waitVisible = (selector, label = selector) => waitFor(() => visible(selector), label);

    await navigate("real");
    progress("[browser-ui] real login loaded");
    await waitVisible("#login", "真实模式登录页");
    assert.equal(await cdp.evaluate("document.querySelector('#loginErr').textContent.includes('密钥')"), true, "无密钥提示应明确");

    await navigate("bad");
    progress("[browser-ui] config failure loaded");
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('运行配置加载失败')"), "配置故障页");
    assert.equal(await cdp.evaluate("window.__OUO_CONFIG_BLOCKED__ === true"), true);

    await cdp.evaluate(`(async()=>{
      await new Promise((resolve,reject)=>{const request=indexedDB.deleteDatabase('companion-message-cache');request.onsuccess=resolve;request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('delete blocked'))});
      await new Promise((resolve,reject)=>{const request=indexedDB.open('companion-message-cache',2);request.onupgradeneeded=()=>{const db=request.result;const store=db.createObjectStore('messages_by_session',{keyPath:'cacheKey'});store.createIndex('sessionKey','sessionKey',{unique:false});store.put({cacheKey:'upgrade-session::sentinel',sessionKey:'upgrade-session',id:'sentinel',ts:new Date().toISOString(),from:'human',kind:'user',text:'upgrade sentinel',meta:{api_session:'upgrade-session'}})};request.onsuccess=()=>{request.result.close();resolve()};request.onerror=()=>reject(request.error)});
    })()`);

    await navigate("mock");
    progress("[browser-ui] mock loaded");
    await waitVisible("#app", "Mock 主页面");
    await cdp.evaluate("localStorage.clear(); location.reload()");
    await waitVisible("#app", "清空数据后的 Mock 主页面");

    const unnamedButtons = await cdp.evaluate(`Array.from(document.querySelectorAll('button')).filter(b=>{const s=getComputedStyle(b);if(s.display==='none'||b.closest('.hidden'))return false;return !(b.getAttribute('aria-label')||b.textContent.trim()||b.title)}).length`);
    assert.equal(unnamedButtons, 0, "可见按钮必须有可访问名称");

    await cdp.evaluate("inputEl.value='完整 JSON 测试'; inputEl.dispatchEvent(new Event('input',{bubbles:true}))");
    await click("#sendBtn");
    await delay(250);
    await waitFor(() => cdp.evaluate("document.querySelectorAll('.row.ai .txt').length === 1 && Array.from(document.querySelectorAll('.row.human .txt')).some(e=>e.textContent.includes('完整 JSON 测试'))"), "完整 JSON 回复");
    progress("[browser-ui] JSON reply passed");
    assert.equal(await cdp.evaluate("document.querySelectorAll('.row.ai .bubble').length"), 1);

    await click("#sessionBtn");
    await waitVisible("#sessionPop", "会话弹窗");
    await waitFor(() => cdp.evaluate("document.activeElement?.classList.contains('session-item')"), "会话弹窗焦点进入列表");
    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape" });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
    await waitFor(() => cdp.evaluate("document.querySelector('#sessionPop').hidden"), "Escape 关闭会话弹窗");
    assert.equal(await cdp.evaluate("document.activeElement?.id"), "sessionBtn");

    await cdp.evaluate("window.prompt=()=> '浏览器测试会话'; window.confirm=()=>true");
    await click("#sessionBtn"); await click("#sessionNewBtn");
    await waitFor(() => cdp.evaluate("apiSessions.length >= 2 && apiSessions.some(s=>s.id===activeApiSession && s.title==='新的对话')"), "新建会话");
    await cdp.evaluate("window.prompt=()=> '重命名后的长会话名称用于验证省略显示'; document.querySelector('[data-rename]')?.click()");
    await waitFor(() => cdp.evaluate("apiSessions.some(s=>s.title.includes('重命名后的长会话名称'))"), "改名会话");
    await click("#sessionBtn");
    await cdp.evaluate("document.querySelector('[data-delete]')?.click()");
    await waitFor(() => cdp.evaluate("!apiSessions.some(s=>s.title.includes('重命名后的长会话名称')) && apiSessions.some(s=>s.id===activeApiSession)"), "删除会话并选择有效会话");

    await cdp.evaluate(`
      window.__qaPostCount=0;
      apiSend=()=>{ window.__qaPostCount+=1; return new Promise(resolve=>window.__qaResolveSend=resolve); };
      inputEl.value='流式测试'; inputEl.dispatchEvent(new Event('input',{bubbles:true})); sendBtn.click();
    `);
    await waitFor(() => cdp.evaluate("!!currentGeneration()"), "创建流式 attempt");
    await cdp.evaluate(`(()=>{const g=currentGeneration();window.__qaGeneration=g;window.__qaResolveSend({id:'qa-user-stream',userMessageId:'qa-user-stream',assistantMessageId:'qa-ai-stream',replyPresent:false,streamId:'qa-stream',generationId:'qa-generation',attemptId:g.attemptId});})()`);
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='waiting'"), "流式确认");
    await cdp.evaluate(`(()=>{const g=currentGeneration(),c=g.sessionContext;onMessage({type:'typing',api_session:g.api_session,stream_id:'qa-stream'},c);onMessage({type:'thinking_delta',api_session:g.api_session,stream_id:'qa-stream',text:'独立思考内容'},c);onMessage({type:'reply_delta',api_session:g.api_session,stream_id:'qa-stream',text:'第一段'},c);onMessage({type:'reply_delta',api_session:g.api_session,stream_id:'qa-stream',text:'第二段'},c);})()`);
    await waitFor(() => cdp.evaluate("Array.from(document.querySelectorAll('.row.ai .txt')).some(e=>e.textContent.includes('第一段第二段'))"), "多段 delta 合并");
    assert.equal(await cdp.evaluate("document.querySelector('#status').textContent.includes('正在输入')"), false, "首个 delta 应清除 typing");
    assert.equal(await cdp.evaluate("Array.from(document.querySelectorAll('.row.think')).some(e=>e.textContent.includes('独立思考内容'))"), true, "thinking 应独立显示");
    await cdp.evaluate(`(()=>{const g=currentGeneration();onMessage({type:'done',api_session:g.api_session,stream_id:'qa-stream',message_id:'qa-ai-stream'},g.sessionContext)})()`);
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='completed'"), "流式完成");
    progress("[browser-ui] streaming passed");
    assert.equal(await cdp.evaluate("window.__qaPostCount"), 1, "单个 attempt 只能 POST 一次");
    assert.equal(await cdp.evaluate("Array.from(document.querySelectorAll('.row.ai .txt')).filter(e=>e.textContent.includes('第一段第二段')).length"), 1, "流式回复只能有一个气泡");

    await cdp.evaluate(`apiSend=()=>new Promise(resolve=>window.__qaStopResolve=resolve);inputEl.value='首段前停止';inputEl.dispatchEvent(new Event('input',{bubbles:true}));sendBtn.click()`);
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='sending'"), "停止前 sending");
    assert.equal(await cdp.evaluate("sendBtn.classList.contains('stopping-mode') && sendBtn.getAttribute('aria-label')==='停止生成'"), true);
    await click("#sendBtn");
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='stopped'"), "首段前停止");
    assert.equal(await cdp.evaluate("document.body.textContent.includes('已停止')"), true);

    await cdp.evaluate(`apiSend=async()=>({id:'qa-user-part',userMessageId:'qa-user-part',assistantMessageId:'qa-ai-part',replyPresent:false,streamId:'qa-part',generationId:'qa-part-gen'});inputEl.value='部分停止';inputEl.dispatchEvent(new Event('input',{bubbles:true}));sendBtn.click()`);
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='waiting'"), "部分停止前 waiting");
    await cdp.evaluate(`(()=>{const g=currentGeneration();onMessage({type:'reply_delta',api_session:g.api_session,stream_id:'qa-part',text:'保留下来的半段正文'},g.sessionContext)})()`);
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('保留下来的半段正文')"), "部分正文");
    await click("#sendBtn");
    await waitFor(() => cdp.evaluate("currentGeneration()?.state==='stopped'"), "部分回复停止");
    progress("[browser-ui] stop flows passed");
    assert.equal(await cdp.evaluate("document.body.textContent.includes('此未完成片段仅保留在当前页面')"), true);

    await cdp.evaluate(`window.__qaAgainPosts=0;apiSend=async()=>{window.__qaAgainPosts+=1;return {id:'qa-again-user',userMessageId:'qa-again-user',assistantMessageId:'qa-again-ai',replyPresent:true,reply:'再次请求成功'}}`);
    await cdp.evaluate(`Array.from(document.querySelectorAll('.generation-action')).find(button=>button.textContent==='再次请求回复')?.click()`);
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('再次请求成功')"), "再次请求回复");
    assert.equal(await cdp.evaluate("window.__qaAgainPosts"), 1);
    assert.equal(await cdp.evaluate("chatMessages.filter(m=>m.from==='human'&&m.text==='部分停止').length"), 1, "再次请求不应重复用户气泡");

    await cdp.evaluate(`window.__qaRetryPosts=0;window.__qaConfirmCount=0;window.confirm=()=>{window.__qaConfirmCount+=1;return true};apiSend=async()=>{window.__qaRetryPosts+=1;const error=new Error('NetworkError');error.deliveryUncertain=true;throw error};inputEl.value='失败重试';inputEl.dispatchEvent(new Event('input',{bubbles:true}));sendBtn.click()`);
    await waitFor(() => cdp.evaluate("Array.from(document.querySelectorAll('.generation-action')).some(button=>button.textContent==='重试发送')"), "失败后的重试按钮");
    await cdp.evaluate(`apiSend=async()=>{window.__qaRetryPosts+=1;return {id:'qa-retry-user',userMessageId:'qa-retry-user',assistantMessageId:'qa-retry-ai',replyPresent:true,reply:'手动重试成功'}}`);
    await cdp.evaluate(`(()=>{const button=Array.from(document.querySelectorAll('.generation-action')).find(item=>item.textContent==='重试发送');button?.click();button?.click()})()`);
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('手动重试成功')"), "手动重试成功");
    assert.equal(await cdp.evaluate("window.__qaRetryPosts"), 2, "失败加一次手动重试应总共 POST 两次");
    assert.equal(await cdp.evaluate("window.__qaConfirmCount"), 1, "不确定送达重试只确认一次");
    assert.equal(await cdp.evaluate("chatMessages.filter(m=>m.from==='human'&&m.text==='失败重试').length"), 1, "重试不应重复用户气泡");

    await cdp.evaluate(`stageComposerFiles([new File(['hello'],'qa-note.txt',{type:'text/plain'})])`);
    await waitVisible(".attachment-draft", "附件草稿预览");
    assert.equal(await cdp.evaluate("document.querySelector('.attachment-draft-name').textContent"), "qa-note.txt");
    await click(".attachment-draft-remove");
    assert.equal(await cdp.evaluate("document.querySelector('#attachmentDrafts').hidden"), true, "附件应可移除");
    await cdp.evaluate(`window.__qaAttachmentPosts=0;stageComposerFiles([new File(['attachment body'],'send-note.txt',{type:'text/plain'})]);inputEl.value='附件发送';inputEl.dispatchEvent(new Event('input',{bubbles:true}));apiSend=async(text,attachments)=>{window.__qaAttachmentPosts+=1;window.__qaAttachmentCount=attachments.length;return {id:'qa-attachment-user',userMessageId:'qa-attachment-user',assistantMessageId:'qa-attachment-ai',replyPresent:true,reply:'附件发送成功'}}`);
    await click("#sendBtn");
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('附件发送成功')"), "Mock 附件发送");
    assert.equal(await cdp.evaluate("window.__qaAttachmentPosts"), 1, "附件 attempt 只能 POST 一次");
    assert.equal(await cdp.evaluate("window.__qaAttachmentCount"), 1);

    await cdp.evaluate("inputEl.focus(); inputEl.value='Enter 发送'; inputEl.dispatchEvent(new Event('input',{bubbles:true})); apiSend=async()=>({id:'qa-enter',userMessageId:'qa-enter',assistantMessageId:'qa-enter-ai',replyPresent:true,reply:'Enter 成功'})");
    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
    await waitFor(() => cdp.evaluate("document.body.textContent.includes('Enter 成功')"), "Enter 发送");
    await cdp.evaluate("inputEl.focus(); inputEl.value='第一行'");
    await cdp.call("Input.dispatchKeyEvent", { type:"rawKeyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, modifiers:8 });
    await cdp.call("Input.dispatchKeyEvent", { type:"char", text:"\r", unmodifiedText:"\r", modifiers:8 });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, modifiers:8 });
    assert.equal(await cdp.evaluate("inputEl.value.includes('\\n')"), true, "Shift+Enter 应换行");
    await click("#backBtn");
    await waitFor(() => cdp.evaluate("document.activeElement?.classList.contains('menu-item')"), "主菜单焦点");
    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape" });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
    await waitFor(() => cdp.evaluate("document.querySelector('#menuPanel').classList.contains('hidden') && document.activeElement?.id==='backBtn'"), "主菜单 Escape 与焦点返回");
    await click("#moreBtn");
    await waitFor(() => cdp.evaluate("document.activeElement?.id==='profileClose'"), "个人信息焦点");
    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape" });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
    await waitFor(() => cdp.evaluate("document.querySelector('#profilePanel').classList.contains('hidden') && document.activeElement?.id==='moreBtn'"), "个人信息 Escape 与焦点返回");

    await click("#moreBtn");
    await waitFor(() => cdp.evaluate("document.querySelector('#profilePanel').classList.contains('open')"), "重新打开设置");
    await click("#usageRow");
    await waitFor(() => cdp.evaluate("document.querySelector('#usagePanel').classList.contains('open') && document.querySelectorAll('#usageMetrics .data-metric').length >= 8"), "使用统计面板");
    assert.equal(await cdp.evaluate("document.querySelector('#usageSource').textContent.includes('Token')"), true, "统计来源必须明确");
    assert.equal(await cdp.evaluate(`(()=>{const dbRequest=indexedDB.open('companion-message-cache');return new Promise((resolve,reject)=>{dbRequest.onsuccess=()=>{const db=dbRequest.result;if(!['usage_records','backup_sessions','safety_backups','messages_by_session'].every(name=>db.objectStoreNames.contains(name))){db.close();resolve(false);return}const get=db.transaction('messages_by_session','readonly').objectStore('messages_by_session').get('upgrade-session::sentinel');get.onsuccess=()=>{resolve(db.version===3&&get.result?.text==='upgrade sentinel');db.close()};get.onerror=()=>reject(get.error)};dbRequest.onerror=()=>reject(dbRequest.error)})})()`), true, "IndexedDB v2→v3 升级应新增 stores 并保留旧消息");
    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape" });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
    await waitFor(() => cdp.evaluate("document.querySelector('#usagePanel').classList.contains('hidden') && document.querySelector('#profilePanel').classList.contains('open')"), "统计 Escape 返回设置");

    await click("#backupRow");
    await waitFor(() => cdp.evaluate("document.querySelector('#backupPanel').classList.contains('open') && document.querySelectorAll('#exportSummary div').length===4"), "备份面板摘要");
    assert.equal(await cdp.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth"), true, "备份面板不应横向溢出");
    await cdp.call("Browser.setDownloadBehavior", { behavior:"allow", downloadPath:artifactDir, eventsEnabled:true });
    await cdp.evaluate("localStorage.setItem('companion_secret','browser-test-secret');window.confirm=()=>true");
    await click("#exportBackupBtn");
    const downloadedBackup = await waitFor(() => {
      const names = fs.readdirSync(artifactDir).filter((name) => /^ouo-home-backup-.*\.json$/i.test(name));
      return names.length ? path.join(artifactDir, names.sort().at(-1)) : null;
    }, "真实备份下载", 15000);
    const downloadedText = fs.readFileSync(downloadedBackup, "utf8");
    const downloadedJson = JSON.parse(downloadedText);
    assert.equal(downloadedJson.kind, "ouo-home-backup");
    assert.doesNotMatch(downloadedText, /browser-test-secret|Authorization|Bearer\s|blob:/i, "下载文件不得泄漏敏感内容或临时 URL");
    await cdp.evaluate(`(()=>{const input=document.querySelector('#importBackupInput');const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(downloadedText)}],'roundtrip.json',{type:'application/json'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitFor(() => cdp.evaluate("!document.querySelector('#importActions').classList.contains('hidden') && document.querySelectorAll('#importPreview div').length >= 6"), "真实导入预览", 15000);
    assert.equal(await cdp.evaluate("document.querySelector('#importStatus').textContent.includes('校验完成')"), true);

    const abortRolledBack = await cdp.evaluate(`(async()=>{
      const db=await openMessageDb();
      const key='qa-abort-'+Date.now();
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('usage_records','readwrite');
        tx.onabort=()=>resolve();
        tx.onerror=(event)=>event.preventDefault();
        tx.objectStore('usage_records').put({attemptKey:key,api_session:'qa',attemptId:key,timestamp:new Date().toISOString(),generationStatus:'failed'});
        tx.abort();
      });
      const absent=await new Promise((resolve,reject)=>{
        const request=db.transaction('usage_records','readonly').objectStore('usage_records').get(key);
        request.onsuccess=()=>resolve(request.result===undefined);
        request.onerror=()=>reject(request.error);
      });
      db.close();
      return absent;
    })()`);
    assert.equal(abortRolledBack, true, "IndexedDB transaction abort 应回滚未完成写入");
    progress("[browser-ui] usage, export, import preview and IDB rollback passed");

    await cdp.call("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape" });
    await cdp.call("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
    await waitFor(() => cdp.evaluate("document.querySelector('#backupPanel').classList.contains('hidden')"), "备份 Escape 返回设置");
    await click("#profileClose");
    await waitFor(() => cdp.evaluate("document.querySelector('#profilePanel').classList.contains('hidden')"), "关闭设置");
    progress("[browser-ui] keyboard and attachment passed");

    const layoutText = `超长单词：${"A".repeat(180)}\n> 引用内容\n- 列表一\n- 列表二\n\`\`\`js\nconst value = "一段很长的代码内容";\n\`\`\``;
    await cdp.evaluate(`setMessage({id:'qa-layout',ts:new Date().toISOString(),from:'ai',kind:'reply',text:${JSON.stringify(layoutText)},meta:{api_session:effectiveApiSession()}},{cache:false});scheduleRender({stickToBottom:true})`);
    await cdp.evaluate("inputEl.value='';inputEl.dispatchEvent(new Event('input',{bubbles:true}))");
    await delay(2200);

    const viewports = [[390,844,"phone"],[360,800,"small-phone"],[768,1024,"tablet"],[1440,900,"desktop"]];
    for (const [width,height,name] of viewports){
      await cdp.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor:1, mobile:width < 800 });
      await delay(100);
      const layout = await cdp.evaluate(`(()=>{const c=document.querySelector('.composer').getBoundingClientRect();const last=document.querySelector('.row:last-of-type')?.getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,composerBottom:Math.round(c.bottom),viewport:innerHeight,lastBottom:last?.bottom||0,composerTop:c.top,minTouch:Math.min(...Array.from(document.querySelectorAll('#sendBtn,#clipBtn,.topbtn,.backbtn')).map(e=>Math.min(e.getBoundingClientRect().width,e.getBoundingClientRect().height)))}})()`);
      assert.equal(layout.overflow, false, `${name} 不应横向溢出`);
      assert.ok(layout.composerBottom <= layout.viewport + 1, `${name} 输入区应在视口内`);
      assert.ok(layout.minTouch >= 43, `${name} 主要触控按钮应接近 44px`);
      await click("#moreBtn");
      await waitFor(() => cdp.evaluate("document.querySelector('#profilePanel').classList.contains('open')"), `${name} 设置打开`);
      await click("#usageRow");
      await waitFor(() => cdp.evaluate("document.querySelector('#usagePanel').classList.contains('open')"), `${name} 统计打开`);
      const panelLayout = await cdp.evaluate(`(()=>{const panel=document.querySelector('#usagePanel .data-scroll');return {bodyOverflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,panelOverflow:panel.scrollWidth>panel.clientWidth}})()`);
      assert.equal(panelLayout.bodyOverflow, false, `${name} 统计页不应让页面横向溢出`);
      assert.equal(panelLayout.panelOverflow, false, `${name} 统计内容不应横向溢出`);
      await cdp.evaluate("closeDataPanel(usagePanel)");
      await delay(380);
      await cdp.evaluate("closeProfile(false)");
      await delay(380);
      const shot = await cdp.call("Page.captureScreenshot", { format:"png", captureBeyondViewport:false });
      fs.writeFileSync(path.join(artifactDir, `${name}.png`), Buffer.from(shot.data, "base64"));
    }

    await cdp.call("Emulation.setEmulatedMedia", { features:[{ name:"prefers-reduced-motion", value:"reduce" }] });
    assert.equal(await cdp.evaluate(`(()=>{const bubble=document.querySelector('.bubble');bubble.classList.add('streaming');const value=getComputedStyle(bubble.querySelector('.txt'),'::after').animationName;bubble.classList.remove('streaming');return value})()`), "none");
    const themeColors = await cdp.evaluate(`(()=>{const read=()=>getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();document.documentElement.dataset.theme='light';const light=read();document.documentElement.dataset.theme='harbor';const harbor=read();return {light,harbor}})()`);
    assert.notEqual(themeColors.light, themeColors.harbor, "两个现有主题应保持独立配色");

    await cdp.evaluate("window.confirm=()=>true;applyImport('merge')");
    await delay(900);
    await waitFor(() => cdp.evaluate("document.readyState==='complete' && !!window.OuoDataTools && !document.querySelector('#app').classList.contains('hidden')"), "合并恢复后重新载入", 20000);
    assert.equal(await cdp.evaluate(`(()=>new Promise((resolve,reject)=>{const request=indexedDB.open('companion-message-cache');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;const get=db.transaction('safety_backups','readonly').objectStore('safety_backups').getAll();get.onsuccess=()=>{resolve(get.result.length>=1);db.close()};get.onerror=()=>reject(get.error)}}))()`), true, "导入前必须创建安全备份");

    progress("Edge browser UI regression: PASS");
    progress(`screenshots: ${artifactDir}`);
  } finally {
    cdp?.close();
    edge.kill();
    server.closeAllConnections?.();
    server.close();
    await delay(100);
    if (profileDir.startsWith(os.tmpdir() + path.sep)) fs.rmSync(profileDir, { recursive:true, force:true });
  }
})().catch((error) => {
  if (QA_LOG) fs.appendFileSync(QA_LOG, `${error.stack || error.message || String(error)}\n`);
  console.error(error.stack || error.message || String(error));
  process.exitCode = 1;
});
