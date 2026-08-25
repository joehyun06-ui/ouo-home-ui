#!/usr/bin/env node

import fs from "node:fs";

const target = process.argv[2];
if (!target) {
  console.error("usage: node scripts/enable-autonomous-sync.mjs <index.html>");
  process.exit(2);
}

let html = fs.readFileSync(target, "utf8");
if (!html.includes("autonomous-sync.js")) {
  const tag = '<script src="./autonomous-sync.js?v=20260825-1"></script>';
  const marker = "</body>";
  const index = html.toLowerCase().lastIndexOf(marker);
  if (index < 0) {
    throw new Error("autonomous sync: </body> not found");
  }
  html = html.slice(0, index) + tag + "\n" + html.slice(index);
  fs.writeFileSync(target, html, "utf8");
}

console.log("android_autonomous_sync=ok");
