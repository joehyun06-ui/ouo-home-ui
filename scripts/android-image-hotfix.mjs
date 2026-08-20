#!/usr/bin/env node

import fs from "node:fs";

const target = process.argv[2];
if (!target) {
  console.error("usage: node scripts/android-image-hotfix.mjs <index.html>");
  process.exit(2);
}

let html = fs.readFileSync(target, "utf8");

function replaceOnce(label, before, after) {
  const first = html.indexOf(before);
  if (first < 0) {
    throw new Error(`${label}: source pattern not found`);
  }
  if (html.indexOf(before, first + before.length) >= 0) {
    throw new Error(`${label}: source pattern is not unique`);
  }
  html = html.slice(0, first) + after + html.slice(first + before.length);
}

replaceOnce(
  "login submit button",
  `<button type="button">回家</button>`,
  `<button type="submit">回家</button>`
);

replaceOnce(
  "login button label restore",
  `    btn.disabled = false; btn.textContent = "连接";\n`,
  `    btn.disabled = false; btn.textContent = "回家";\n`
);

replaceOnce(
  "pairing login",
  `  secret = val;\n  try{\n    // 用 history 验证密钥(401 会抛错)\n    await loadSessions();\n`,
  `  secret = val;\n  try{\n    if (/^\\d{6}$/.test(val)){\n      const pairResponse = await fetch(\`\${APP_API_BASE}/pair\`, {\n        method: "POST",\n        headers: { "Content-Type": "application/json" },\n        body: JSON.stringify({ code: val }),\n      });\n      const pairData = await pairResponse.json().catch(() => ({}));\n      if (!pairResponse.ok || typeof pairData.token !== "string" || !pairData.token){\n        secret = null;\n        $("#loginErr").textContent = "配对码无效或已过期。";\n        return;\n      }\n      secret = pairData.token;\n    }\n    await loadSessions();\n`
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

fs.writeFileSync(target, html, "utf8");
console.log("android_image_hotfix=ok");
