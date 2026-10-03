# 归汀统一 API 客户端

归汀以 PWA 为主。`runtime-config.js` 是 PWA、网页和相册共享的后端地址配置。默认仍为 `https://api.ouoalways.com/relay`。

本地开发只改这一处：

```js
globalThis.GUITING_CONFIG = {apiBase: "http://127.0.0.1:3011"};
```

也可由部署者在加载 `runtime-config.js` 前注入这个对象。配置不从 URL 查询参数或浏览器存储读取，不包含 relay secret、API Key 或 Codex 凭据。HTTP 仅允许回环地址；其他后端使用 HTTPS。本地 relay 没有反代前缀时不要添加 `/relay`。

两个 HTML 页面均先加载配置和 `api-client.js`，再创建自己的客户端。现有 `appFetch` 保留为兼容包装，调用点和 P3 adapter 无需更换契约。

| 用途 | 客户端行为 |
| --- | --- |
| 聊天、历史、session、设置、语音、上传、推送、相册 | `request(path, options)`，动态读取当前 relay token，统一 401 处理 |
| SSE | `openStream()`，按同一 apiBase 构造 `/app/stream?token=...`；保留原 EventSource 事件格式 |
| 附件 | `attachmentUrl()`，兼容 `/uploads`、历史 `/relay/uploads` 及自定义前缀；仅给本后端上传路径加 token |
| 请求取消/二进制 | 保留 AbortSignal、Blob、原 Content-Type，不强制转换 JSON |
| 重试/重定向 | 无隐式重试；401 退出当前登录，其他状态由业务处理；拒绝跟随重定向，避免重复发送和凭据转发 |
| Service Worker | 使用同一配置绕过 API 路径、Authorization 和 token 请求；只缓存明确列出的公开静态资源，不缓存业务请求或 SSE |

开发后端需要 `RELAY_CORS_DEV_ENABLED=true`。默认允许 localhost/127.0.0.1 的 3000、4173、5173、8080 端口。具体预览站点通过后端 `RELAY_DEV_ALLOW_ORIGINS` 显式配置，不能使用 `*.vercel.app`。

P3 `contract_version=1`、provider 不可在既有 session 中隐式覆盖、Codex 文字限制、退役/删除权限继续由后端能力接口决定。CLI 登录使用 `/provider/status`；P3 provider 状态使用 `/app/provider/status`，不要混用。

验证：`npm test`、`npm run test:browser`、`npm run test:pwa`。浏览器测试使用实际页面和隔离夹具，覆盖生产默认地址和不带 `/relay` 的本地地址，不访问真实账号或线上服务。PWA 自动验收使用真实 Service Worker，安装、离线、更新和恢复说明见 `PWA.md`。APK 构建仅保留手动入口。

完整 P3 入口与 CLI 差异见配套后端 `docs/frontend-foundation-p3-codex-0160.md`。后端先部署，Codex 聊天需要 P3 supervisor 和三项启用开关。
