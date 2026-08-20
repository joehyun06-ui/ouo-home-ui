#!/usr/bin/env node

import fs from "node:fs";

const target = process.argv[2];
if (!target) {
  console.error("usage: node scripts/android-formalize.mjs <index.html>");
  process.exit(2);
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
  "install pairing placeholder",
  `const APP_API_BASE = "https://api.ouoalways.com";\n`,
  `const APP_API_BASE = "https://api.ouoalways.com";\nconst INSTALL_PAIR_CODE = "__INSTALL_PAIR_CODE__";\n`
);

replaceOnce(
  "hide legacy login",
  `</style>`,
  `#login{display:none!important}\n</style>`
);

replaceOnce(
  "login handling",
  `function handle401(){\n  secret = null;\n  localStorage.removeItem(LS_KEY);\n  if (es){ try{ es.close(); }catch(e){} es = null; }\n  if (healthTimer){ clearInterval(healthTimer); healthTimer = null; }\n  showLogin("密钥不对,请重新输入。");\n}\n\nfunction showLogin(msg){\n  appEl.classList.add("hidden");\n  loginEl.classList.remove("hidden");\n  $("#loginErr").textContent = msg || "";\n  $("#secretInput").value = "";\n  setTimeout(() => $("#secretInput").focus(), 80);\n}\n`,
  `function handle401(){\n  secret = null;\n  localStorage.removeItem(LS_KEY);\n  if (es){ try{ es.close(); }catch(e){} es = null; }\n  if (healthTimer){ clearInterval(healthTimer); healthTimer = null; }\n  loginEl.classList.add("hidden");\n  appEl.classList.remove("hidden");\n  setConn("offline");\n  showToast("设备授权已失效，请安装最新版归汀");\n}\n\nfunction showLogin(msg){\n  loginEl.classList.add("hidden");\n  appEl.classList.remove("hidden");\n  if (msg) showToast(msg);\n}\n\nasync function ensureDevicePairing(){\n  if (secret) return true;\n  try{\n    const pairResponse = await fetch(\`\${APP_API_BASE}/pair\`, {\n      method: "POST",\n      headers: { "Content-Type": "application/json" },\n      body: JSON.stringify({ code: INSTALL_PAIR_CODE }),\n    });\n    const pairData = await pairResponse.json().catch(() => ({}));\n    if (!pairResponse.ok || typeof pairData.token !== "string" || !pairData.token){\n      return false;\n    }\n    secret = pairData.token;\n    localStorage.setItem(LS_KEY, secret);\n    return true;\n  }catch(_){\n    return false;\n  }\n}\n`
);

replaceOnce(
  "disable manual login form",
  `$("#loginForm").addEventListener("submit", async (e) => {\n  e.preventDefault();\n  const val = $("#secretInput").value.trim();\n  if (!val) return;\n  const btn = e.target.querySelector("button");\n  btn.disabled = true; btn.textContent = "连接中…";\n  secret = val;\n  try{\n    if (/^\\d{6}$/.test(val)){\n      const pairResponse = await fetch(\`\${APP_API_BASE}/pair\`, {\n        method: "POST",\n        headers: { "Content-Type": "application/json" },\n        body: JSON.stringify({ code: val }),\n      });\n      const pairData = await pairResponse.json().catch(() => ({}));\n      if (!pairResponse.ok || typeof pairData.token !== "string" || !pairData.token){\n        secret = null;\n        $("#loginErr").textContent = "配对码无效或已过期。";\n        return;\n      }\n      secret = pairData.token;\n    }\n    await loadSessions();\n    loadBrain();\n    const msgs = await apiLatestHistory();\n    localStorage.setItem(LS_KEY, secret);\n    startChat(msgs);\n  }catch(err){\n    secret = null;\n    if (String(err.message) !== "401") $("#loginErr").textContent = "连不上,稍后再试。";\n  }finally{\n    btn.disabled = false; btn.textContent = "回家";\n  }\n});\n`,
  `$("#loginForm").addEventListener("submit", (e) => { e.preventDefault(); });\n`
);

replaceOnce(
  "automatic startup pairing",
  `async function init(){\n  if (!secret){ showLogin(); return; }\n  await loadSessions();\n  loadBrain();\n  let showedCache = false;\n  const cached = await readCachedMessages();\n  if (cached.length){\n    startChat(sessionFiltered(cached), { connect:false, fromCache:true });\n    showedCache = true;\n  }\n  try{\n    const msgs = await apiLatestHistory();\n    if (showedCache){\n      hasMoreOlder = true;\n      mergeHistoryMessages(msgs, { stickToBottom:true });\n      startRealtime();\n    }else{\n      startChat(msgs);\n    }\n  }catch(err){\n    if (String(err.message) !== "401" && !showedCache) showLogin("连不上,请确认密钥。");\n    else if (showedCache) startRealtime();\n  }\n}\n`,
  `async function init(){\n  loginEl.classList.add("hidden");\n  const paired = await ensureDevicePairing();\n  if (!paired){\n    appEl.classList.remove("hidden");\n    setConn("offline");\n    showToast("首次连接失败，请检查网络后重开归汀");\n    return;\n  }\n  try{\n    await loadSessions();\n    loadBrain();\n  }catch(err){\n    if (String(err.message) !== "401") showToast("连接暂时不可用");\n    return;\n  }\n  let showedCache = false;\n  const cached = await readCachedMessages();\n  if (cached.length){\n    startChat(sessionFiltered(cached), { connect:false, fromCache:true });\n    showedCache = true;\n  }\n  try{\n    const msgs = await apiLatestHistory();\n    if (showedCache){\n      hasMoreOlder = true;\n      mergeHistoryMessages(msgs, { stickToBottom:true });\n      startRealtime();\n    }else{\n      startChat(msgs);\n    }\n  }catch(err){\n    if (String(err.message) !== "401" && !showedCache){\n      appEl.classList.remove("hidden");\n      setConn("offline");\n      showToast("连接暂时不可用");\n    } else if (showedCache) startRealtime();\n  }\n}\n`
);

fs.writeFileSync(target, html, "utf8");
console.log("android_formalize=ok");
