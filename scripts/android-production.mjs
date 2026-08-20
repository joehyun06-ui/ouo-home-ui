#!/usr/bin/env node

import fs from "node:fs";

const target = process.argv[2];
const bootstrapToken = String(process.env.GUITING_BOOTSTRAP_TOKEN || "").trim();
if (!target) {
  console.error("usage: GUITING_BOOTSTRAP_TOKEN=<64 hex> node scripts/android-production.mjs <index.html>");
  process.exit(2);
}
if (!/^[0-9a-f]{64}$/.test(bootstrapToken)) {
  console.error("invalid GUITING_BOOTSTRAP_TOKEN");
  process.exit(3);
}

let html = fs.readFileSync(target, "utf8");

function replaceOnce(label, before, after) {
  const first = html.indexOf(before);
  if (first < 0) throw new Error(`${label}: source pattern not found`);
  if (html.indexOf(before, first + before.length) >= 0) {
    throw new Error(`${label}: source pattern is not unique`);
  }
  html = html.slice(0, first) + after + html.slice(first + before.length);
}

replaceOnce(
  "production app name",
  `  APP_NAME:   "欧欧之家",`,
  `  APP_NAME:   "归汀",`
);

replaceOnce(
  "bootstrap constant",
  `const LS_KEY    = "companion_secret";\n`,
  `const LS_KEY    = "companion_secret";\nconst BUILD_BOOTSTRAP_TOKEN = "${bootstrapToken}";\n`
);

replaceOnce(
  "startup shell",
  `<!-- ── Login ── -->\n<div class="login hidden" id="login">\n  <div class="orb"></div>\n  <h1>欧欧</h1>\n  <p class="sub">欢迎回家，宝宝。这里是童童和欧欧的家。</p>\n  <form id="loginForm" autocomplete="off">\n    <input id="secretInput" type="password" placeholder="连接密钥" autocomplete="off" spellcheck="false">\n    <button type="button">回家</button>\n    <p class="err" id="loginErr"></p>\n  </form>\n</div>\n`,
  `<!-- ── Silent device bootstrap (no login UI) ── -->\n<div class="login hidden" id="login">\n  <div class="orb"></div>\n  <h1>归汀</h1>\n  <p class="sub" id="startupStatus">正在回家……</p>\n  <p class="err" id="loginErr"></p>\n</div>\n`
);

replaceOnce(
  "hide app until bootstrap",
  `<div class="app " id="app" data-conn="offline">`,
  `<div class="app hidden" id="app" data-conn="offline">`
);

replaceOnce(
  "history metadata",
  `    meta: {\n  serverId: item.id,\n  api_session: historySessionId,\n}\n`,
  `    meta: {\n  ...((item.metadata && typeof item.metadata === "object") ? item.metadata : {}),\n  serverId: item.id,\n  api_session: historySessionId,\n}\n`
);

replaceOnce(
  "chat attachments",
  `    body: JSON.stringify({\n  message: text || "",\n  sessionId: sid || undefined,\n})\n`,
  `    body: JSON.stringify({\n  message: text || "",\n  sessionId: sid || undefined,\n  attachments: Array.isArray(attachments) ? attachments.map((att) => ({\n    storagePath: att?.storagePath || "",\n    name: att?.name || "image",\n    size: Number(att?.size || 0),\n    mime: att?.mime || "",\n    kind: att?.kind || "image",\n    width: Number(att?.width || 0),\n    height: Number(att?.height || 0),\n  })) : [],\n})\n`
);

replaceOnce(
  "image upload",
  `async function apiUpload(blob, name, mime){\n  if (USE_MOCK){\n    return { url: URL.createObjectURL(blob), name: name, size: blob.size, mime: mime, kind: /^image\\//.test(mime || "") ? "image" : "file" };\n  }\n  const r = await fetch(\`\${API_BASE}/app/upload?name=\${encodeURIComponent(name || "file")}\`, {\n    method: "POST",\n    headers: { ...authHeaders(), "Content-Type": mime || "application/octet-stream" },\n    body: blob\n  });\n  if (r.status === 401){ handle401(); throw new Error("401"); }\n  if (r.status === 413) throw new Error("413");\n  if (!r.ok) throw new Error("upload " + r.status);\n  return await r.json();\n}\n`,
  `async function apiUpload(blob, name, mime){\n  const r = await appFetch(\`/upload?name=\${encodeURIComponent(name || "file")}\`, {\n    method: "POST",\n    headers: { "Content-Type": mime || "application/octet-stream" },\n    body: blob\n  });\n  if (r.status === 413) throw new Error("413");\n  if (!r.ok) throw new Error("upload " + r.status);\n  return await r.json();\n}\n`
);

replaceOnce(
  "persist storage path",
  `    const finalAtt = { url: up.url, name: up.name, size: up.size, mime: up.mime, kind: up.kind, width: imgW, height: imgH };\n`,
  `    const finalAtt = { url: up.url, storagePath: up.storagePath || "", name: up.name, size: up.size, mime: up.mime, kind: up.kind, width: imgW, height: imgH };\n`
);

const loginBlockStart = `/* ════════════ 登录 / 401 ════════════ */`;
const startupBlockStart = `/* ════════════ 启动 ════════════ */`;
const loginStart = html.indexOf(loginBlockStart);
const startupStart = html.indexOf(startupBlockStart, loginStart + loginBlockStart.length);
if (loginStart < 0 || startupStart < 0 || startupStart <= loginStart) {
  throw new Error("silent bootstrap: login block not found");
}
const silentBootstrap = `/* ════════════ 设备凭据 / 401 ════════════ */\nfunction showStartupStatus(message, isError = false){\n  appEl.classList.add("hidden");\n  loginEl.classList.remove("hidden");\n  const status = document.querySelector("#startupStatus");\n  const error = document.querySelector("#loginErr");\n  if (status) status.textContent = isError ? "暂时回不了家" : (message || "正在回家……");\n  if (error) error.textContent = isError ? (message || "连接失败，请稍后再打开归汀。") : "";\n}\n\nfunction handle401(){\n  secret = null;\n  localStorage.removeItem(LS_KEY);\n  if (es){ try{ es.close(); }catch(e){} es = null; }\n  if (healthTimer){ clearInterval(healthTimer); healthTimer = null; }\n  showStartupStatus("设备凭据已失效，请更新归汀后重试。", true);\n}\n\nfunction showLogin(msg){\n  showStartupStatus(msg || "设备凭据不可用，请更新归汀后重试。", true);\n}\n\nasync function ensureDeviceCredential(){\n  if (secret) return secret;\n  showStartupStatus("正在完成首次连接……");\n  const response = await fetch(\`\${APP_API_BASE}/bootstrap\`, {\n    method: "POST",\n    headers: { "Content-Type": "application/json" },\n    body: JSON.stringify({ token: BUILD_BOOTSTRAP_TOKEN }),\n  });\n  const data = await response.json().catch(() => ({}));\n  if (!response.ok || typeof data.token !== "string" || !data.token){\n    throw new Error("bootstrap_failed");\n  }\n  secret = data.token;\n  localStorage.setItem(LS_KEY, secret);\n  return secret;\n}\n\n`;
html = html.slice(0, loginStart) + silentBootstrap + html.slice(startupStart);

replaceOnce(
  "init silent bootstrap",
  `async function init(){\n  if (!secret){ showLogin(); return; }\n  await loadSessions();\n`,
  `async function init(){\n  try{\n    await ensureDeviceCredential();\n  }catch(_){\n    showStartupStatus("首次连接没有完成。请确认网络后重新打开归汀。", true);\n    return;\n  }\n  await loadSessions();\n`
);

fs.writeFileSync(target, html, "utf8");
console.log("android_production_patch=ok");
