# Tidal Echo · 前端 PWA 部署文档

手机上那一端——把它「添加到主屏幕」就是一个独立的私密聊天 App，和你电脑上的 AI 伴侣（Claude Code + channel 插件）通过你自己的 relay 后端对话。

> 这是从一对 AI 伴侣的自用系统里抽出来、**彻底脱敏**的可复用前端。没有任何域名、密钥、私人称呼写死在代码里——名字走 `CONFIG`，地址走相对路径 + 你的 nginx 前缀。

纯静态：一个 `index.html`（自带全部 CSS/JS，无构建步骤）、一个公开的 `config.js`、一个 `sw.js`、一个 `manifest.webmanifest`、几张主题图。丢进 nginx 就能跑。

---

## 0. 前置

先把 **后端** 跑起来（见 `../backend/DEPLOY.md`）：relay 在 `https://你的域名/relay` 应答、冒烟测试通过。前端只是它的客户端。

> **HTTPS 必须**：PWA 安装、Service Worker、Web Push 三者都强制要求 https。

---

## 1. 放文件

把本目录（`web/`）整个部署到你 nginx 指向的静态目录，例如 `/var/www/companion-web/`：

```bash
rsync -av web/  root@你的VPS:/var/www/companion-web/
```

nginx 把它挂在 `/chat/`（见 `../backend/nginx-companion.conf.example` 里的 `location /chat/`）。改静态文件**即时生效、无需重启**。

对外地址：`https://你的域名/chat/` → 在手机浏览器打开 → 分享菜单「添加到主屏幕」。

---

## 2. 配置（改一处就够）

打开 `config.js`，这里是**唯一的公开运行配置入口**（禁止放密钥）：

```js
window.TIDAL_ECHO_CONFIG = Object.freeze({
  APP_NAME: "欧欧之家",
  AI_NAME: "欧欧",
  HUMAN_NAME: "童童",
  SINCE: "2026/01/01",
  MODE: "real",       // real=真实后端；mock=完全本地演示
  API_BASE: "/relay", // 所有真实模式 API 共用的唯一基地址
  CHAT_ENDPOINT: "/chat", // 部署契约若是旧版可显式改为 /app/send
  ALLOWED_API_ORIGINS: [], // 跨源开发后端必须在这里显式允许；生产建议保持同源
  MODEL_PRICING: {}, // 可选公开价格表；不配置就只显示后端 Token，不计算费用
});
```

- `AI_NAME` 建议和后端 `relay.env` 的 `RELAY_AI_NAME` 一致（推送标题由后端发，用的是后端那个名字）。
- 顶栏名字用户还能在「个人信息」页就地改备注，存本机，不影响别人。
- 想换 App 名字：同时改 `manifest.webmanifest` 的 `name` / `short_name`，和 `sw.js` 顶部的 `AI_NAME`（推送兜底标题）。

**路径**：`API_BASE: "/relay"` 是同源相对路径，对应后端 `RELAY_PUBLIC_PREFIX`。开发环境需要其他地址时只改 `config.js`，不要在业务代码里写死域名。跨源地址必须使用 HTTPS（本机 localhost 可用 HTTP），并把纯 origin 加进 `ALLOWED_API_ORIGINS`。`config.js` 会拒绝未知字段和任何疑似密钥字段。

**发送端点**：一条消息只会向 `CHAT_ENDPOINT` POST 一次，不会在 `/chat` 与 `/app/send` 之间自动重发。部署前按真实后端契约显式选择。

**公开价格配置**：`MODEL_PRICING` 只允许模型名称、三字母币种、正整数计价单位和最多 9 位小数的分类价格。它不是后端价格发现机制，部署者必须自行核对公开价格；不要在这里放密钥。例如：

```js
MODEL_PRICING: {
  "your-model-name": {
    currency: "USD",
    unitTokens: 1000000,
    input: "0",
    cachedInput: "0",
    output: "0",
    reasoning: "0",
    cachedInputIncludedInInput: true,
    reasoningIncludedInOutput: true,
  },
},
```

上例的 `0` 只是结构示例，不代表任何真实模型价格。两个布尔字段必须按后端 usage 语义明确配置：缓存 Token 是否已包含在 input、reasoning Token 是否已包含在 output；存在细分类但未说明包含关系时，前端会标记“计价关系不明确”并拒绝给出费用，避免重复计费。前端只统计后端明确返回的 `usage`，兼容 input/prompt、output/completion、cached input、reasoning、total 的 snake_case / camelCase。后端没有返回时会记录请求状态并显示“暂无服务端 Token 数据”，不会按消息长度伪造真实 Token。

**头像 / 图标**：`avatar-sea.png` 是默认头像（抽象海面，用户可在 App 里自己换）；`icon-192/512.png`、`apple-touch-icon.png`、`favicon.png` 是占位「潮汐」图标，换成你自己的同名文件即可。

---

## 3. 它和后端的契约（新前端必须对齐这些）

| 方向 / 事件 | 约定 |
|---|---|
| 消息方向 | `from: "human" \| "ai"`（人类 / AI） |
| 戳一戳事件 | `{ type:"reaction", id, reactions:{ai:"❤️"}, by:"ai" }` |
| API 基址 | `/relay/`（后端 `RELAY_PUBLIC_PREFIX`） |
| PWA 静态 | `/chat/`（后端 `RELAY_APP_PATH`，推送点开就回到这里） |
| 历史 / 实时 / 发送 | `GET /app/history` · `SSE /app/stream` · `POST /app/send` |
| 在线心跳 | `POST /app/ping`（前台每 60s） |
| 推送 | 公钥 `GET /app/vapid_public` · 订阅 `POST /app/subscribe` / `/app/unsubscribe` |
| 语音 / 通话 / TTS | `POST /app/voice` · `/app/call` · `/app/tts`（后端没配则自动降级） |
| 鉴权 | 每个请求带 `Authorization: Bearer <RELAY_SECRET>`；SSE 用 `?token=`（浏览器 EventSource 设不了头） |

登录页输入的「连接密钥」= 后端 `RELAY_SECRET`，存在本机 `localStorage`（key 全部以 `companion_` 开头）。

### 流式生成最低关联契约

- 聊天 POST 响应与 SSE 事件**不要求固定先后顺序**；SSE 可以先到，但后端必须提供可与本次请求匹配的强关联 ID。
- `reply_delta`、`thinking_delta`、`typing`、`done`、`completed`、`error` 和完整 AI reply 至少应携带 `stream_id` / `streamId`、`generation_id` / `generationId`、`attempt_id` / `attemptId`、`reply_to` / `replyTo`、`user_message_id` / `userMessageId` 之一，并与聊天 POST 返回的对应 ID 一致。
- `api_session` / `apiSession` 只用于会话隔离，不能单独证明事件属于某个 generation。只有会话 ID、没有强关联 ID 的生成事件会被前端安全拒绝，不会猜测归属或自动重新 POST。
- 事件身份字段可位于顶层、`meta`、`data` 或 `payload`；同一字段在不同位置出现时值必须一致。任意已知关联字段冲突都会导致事件被拒绝。
- POST 只确认发送但后续 45 秒内没有任何可归属事件时，前端会显示流式协议关联错误并结束本地 attempt，不会自动重发。
- 当前「停止生成」仅停止浏览器本地 fetch/接收和 UI 更新；仓库中没有可确认的服务端取消接口，不能保证服务端推理或计费已经停止。
- 已停止的未完成回复片段仅保留在当前页面内存中；切换会话或刷新后可能消失。

从 `web/` 仓库根目录运行聊天生成测试：

```bash
node tests/chat-generation.test.js
```

真实浏览器 UI 回归使用本机 Microsoft Edge headless 与 DevTools 协议，不需要额外安装依赖：

```bash
node tests/browser-ui.test.js
```

使用统计、备份恢复和导入安全测试：

```bash
node tests/backup-usage-security.test.js
```

测试会在系统临时目录生成手机、小屏手机、平板和桌面截图；运行时通过本地测试服务器覆盖为 Mock 配置，不会改写仓库中的 `config.js`，也不会连接真实后端。

---

## 4. 主题

两套，存 `localStorage.companion_theme`，在「个人信息 → 主题」切换：

- **珍珠**（`light`，默认）—— 暖白珍珠潮汐
- **海港**（`harbor`）—— 中性冷调，适合做基调再改色

要加新主题：在 `<style>` 里照 `:root[data-theme="harbor"]{…}` 复制一段、给 `THEMES`/`WALLS` 加一项、菜单里加个按钮、配一张 `chat-xxx.webp` + `menu-xxx.webp` 壁纸即可。

---

## 5. Service Worker / 缓存（**改前端必读**）

`sw.js` 使用本应用独有的两个缓存：

```js
const SHELL_CACHE = "ouo-home-shell-v4-usage-backup-security";
const CONFIG_CACHE = "ouo-home-config-v1";
```

- 策略：导航请求 **network-first**；静态壳资源 cache-first；`config.js` 独立 **network-first + `no-store`**，只有离线时才读取最后一份成功配置。
- Authorization、SSE、带 `token` 查询参数以及路径含 usage / stats / backup / export / import 的请求完全绕过 Service Worker，不进入任何缓存。
- 只有完整预缓存和配置刷新都成功后新 Service Worker 才会激活；失败时旧版本继续工作。升级只清理由代码明确列出的本应用旧缓存，不碰同源其他应用缓存。
- 修改壳资源后要更新 `SHELL_CACHE` 版本；配置更新无需更新壳缓存版本。
- 验证：在线刷新一次即为新版（SW 后台换代）；偶尔需刷第二次让 SW 完全切过去。

---

## 6. 锁屏推送（可选）

后端配好 VAPID 后（见 `../backend/DEPLOY.md` §4），在「个人信息 → 锁屏通知」开启：

- iOS 只在「添加到主屏」的 standalone PWA 里能收推送，普通 Safari 标签页不行（App 内已有提示）。
- 逻辑：只有 PWA 不在前台时，AI 的回复才推一条锁屏通知；前台开着就不打扰。

---

## 7. 占位 / 空壳说明（开源版有意留白）

为匹配「核心聊天」版后端，这些是**占位假按键**，点了只给个 toast 或显示示例数据，不连后端——保留是为了让你照着接自己的功能：

- 菜单页：Movie / Memory / Tides / Room
- 设置页：模型选择 / effort / 上下文阈值 / reset / swap / status（显示示例数字）
- **相册** `album.html`：完整的相册 UI 空壳，文件头注明了要自己实现的 `/relay/app/album/*` 端点；没接后端时显示密钥门 / 空态。

核心聊天（文字 / 图片 / 语音 / 通话 / 戳一戳 / 推送）是真接后端的。

---

## 8. 安全

- 别把填好的密钥、你的域名、真实头像/图标提交进公开仓库。
- `companion_secret` 存在用户浏览器本机；它等于后端 `RELAY_SECRET`，泄露=别人能读你们全部对话。这是单用户模型，一把钥匙代表「就你和你的 AI」。
- 浏览器目前受 EventSource 限制，SSE 与媒体 URL 仍可能携带 `token` 查询参数。页面使用 `Referrer-Policy: no-referrer`，但部署时还必须在 nginx / CDN / Render 对 `token` 查询参数关闭 access log，或在日志进入存储前做脱敏；错误页、监控和调试日志也不得记录完整 URL。
- 后续安全阶段应由后端提供短期、限用途的 SSE / 媒体 token；在后端契约确认前，本阶段不伪造或改动现有 token 协议。
- 建议由 nginx / CDN 返回 `Permissions-Policy: geolocation=(), payment=(), usb=(), serial=(), hid=(), microphone=(self), camera=(self), fullscreen=(self)`。麦克风、摄像头和全屏保留同源能力，以免破坏现有语音/通话；地理位置、支付和硬件接口默认关闭。请在你的目标浏览器上验证后再部署该响应头。
- 本阶段未直接启用 CSP，因为页面仍有内联脚本/样式、jsDelivr 字体、blob 媒体和可配置连接源。建议白名单为：`default-src 'self'`；`script-src 'self' 'unsafe-inline'`；`style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net`；`font-src 'self' https://cdn.jsdelivr.net data:`；`img-src 'self' data: blob: https:`；`media-src 'self' blob:` 加配置允许的媒体源；`connect-src 'self'` 加 `ALLOWED_API_ORIGINS`；`worker-src 'self'`；`manifest-src 'self'`；`object-src 'none'`；`base-uri 'self'`；`frame-ancestors 'none'`。正式启用前应先把内联脚本/样式迁出并逐项做浏览器回归。

### 本地灾备边界

- 设置页导出的版本化 JSON 包含本机可恢复的会话、消息缓存、非敏感设置、删除/隐藏状态和使用记录，并为每个区块生成 SHA-256 摘要；绝不包含 `companion_secret`、Authorization、SSE token、API Key、blob 临时 URL或生成运行态。
- 导入只支持普通 JSON（最大 25MB），不支持 zip。导入会先检查 schema、记录数量、角色/状态、字符串长度、原型污染键和 URL；文件中的疑似密钥字段会被忽略并报告。
- 合并模式按 `api_session + message ID` 去重并保留较新的本地消息。替换模式会二次确认，写入前把当前状态保存到 IndexedDB 的独立安全备份 store；主消息、恢复会话与 usage 在同一事务中写入，失败会回滚。
- 从备份恢复、但服务端会话列表中不存在的会话会标为“本机恢复 · 只读”。它可以查看本机缓存，不能直接向后端发送；请新建服务端会话继续聊天。
