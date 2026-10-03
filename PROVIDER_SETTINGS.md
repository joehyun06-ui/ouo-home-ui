# 连接与模型

个人信息页提供两个面板：

- **API**：保存 OpenAI 兼容 API 地址、Key、模型。已有密钥留空保留，更换地址必须重新输入密钥。模型可手填，也可从保存的 API 配置获取列表；此配置影响所有 API 会话。
- **Codex CLI**：官方设备码登录、取消、退出、状态刷新；从 CLI 获取模型及对应推理强度。点击「使用 Codex」激活或创建对应会话，应用模型从下一条消息生效并保留历史。生成中暂不可切换。

继续使用现有 `appFetch`、relay Bearer 登录、不可变的会话 provider 和 HTTP/SSE 聊天协议。API Key 与 Codex 凭据不保存在 localStorage。旧的本机模型/effort 占位按钮已移除。

PWA 直接依次加载 provider authority、quick switch、lifecycle、provider settings；Service Worker 为聊天页保留补注入和新版缓存。API、Codex 登录和模型切换共用这一份面板。

## 后端发布前置

配套后端：`joehyun06-ui/Tidal_Echo`，说明在 `docs/provider-settings.md`。

先发布后端接口，再发布前端。Codex 登录需要 `CODEX_CONTROL_ENABLED=true`；Codex 聊天/模型切换需要 Render 使用 `python scripts/render_start_p3.py`，并开启 `CODEX_CONTROL_ENABLED`、`CODEX_CANARY_ENTRYPOINTS_ENABLED`、`CODEX_GENERATION_ENABLED`。仅前端上线不会启用服务器的 Codex 能力，面板会显示未启用。

## 验证命令

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
npm run test:pwa
```

如已有 Chromium，可设置 `TEST_CHROME=/absolute/path/to/chrome`。浏览器测试使用实际 `index.html` 和三个既有适配器，API/SSE 全部在页面测试环境中拦截，覆盖密钥留空、更换地址、设备授权状态/取消/退出、模型切换、忙碌拒绝、能力关闭与手机宽度。

手动预览：`node scripts/provider-settings-preview.cjs`，访问 `http://127.0.0.1:4173`；加 `/?pwa=1` 可同时体验真实 Service Worker。此预览只使用明确的假数据，不会连接线上账号。不要将该测试服务器用作正式站点。
