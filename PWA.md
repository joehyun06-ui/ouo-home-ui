# 归汀 PWA

网页版和已安装的网页应用进入归汀桌面。可以从桌面「设置 → 安装到桌面」查看安装、离线准备与更新。安装图标、manifest ID 和 `/design-preview/` 作用域保持原有身份。

- 初次联网使用后，桌面、聊天、对话列表、收藏和设置的界面可离线启动。已经验证的账户可打开本机记录及草稿。
- 更新完成下载后，由用户选择「保存草稿并更新」。如果草稿保存失败或发送、回复仍进行，当前界面继续保留。
- 旧主页和根目录 `index.html` 转入桌面。已有的对话、收藏、设置深链接保持可用。旧主屏幕的默认对话列表启动链接也进入桌面。
- 归汀桌面的 Worker 只维护其明列的公开界面资源。API、登录信息、私有附件和聊天数据不进入 Cache Storage。路由切换与界面更新不清除账户、本机草稿或外观数据。

## 开发与发布

```sh
npm ci
npx playwright install chromium
npm test
npm run test:browser
npm run test:pwa
```

CI 的 PWA 工作流在 PR 和 main 更新时执行上述检查。Android 工作流只保留 `workflow_dispatch` 手动入口，不再为每次前端修改自动构建 APK。

CI 还固定检出配套后端 `a6b8c5e74d975727c96116f4da1a78cae4be445a`，安装该版本运行依赖后执行真实联调。本地可指定已安装后端依赖的 Python：

```sh
GUITING_BACKEND_ROOT=/absolute/path/to/Tidal_Echo \
TEST_PYTHON=/absolute/path/to/venv/bin/python \
npm run test:integration
```

这项测试运行实际 `scripts/render_start_p3.py`、P3 relay、API loop 和 Codex 0.160.0。浏览器不替换 fetch/EventSource；测试使用临时数据库、空 CODEX_HOME 和本机模型上游，覆盖错误密钥、精确 CORS、配置落盘、API 模型目录、Codex 未登录状态、会话创建、真实 SSE 增量/最终消息和刷新后的历史。它不会开始真实设备码授权或模型推理，也不会启动 Telegram/记忆等生产 Worker。

每次发布桌面静态资源修改都必须更新 `design-preview/sw.js` 的 `CACHE` 版本；修改带版本参数的适配器时也要同步脚本 URL。Worker 安装、等待和激活遵循 [Service Worker 生命周期](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)。`runtime-config.js` 管理后端地址，开发域名 CORS 仍由配套后端配置，详见 `API_CLIENT.md`。

新 Codex 功能先发布配套后端，再发布前端。本次 PR 不包含生产部署或业务数据修改。

发布所需配置已核对：Render 服务 `ouou-home-telegram` 需先合入配套后端 PR #116，再将 Start Command 设置为 `python scripts/render_start_p3.py`，启用 `CODEX_CONTROL_ENABLED=true`、`CODEX_CANARY_ENTRYPOINTS_ENABLED=true`、`CODEX_GENERATION_ENABLED=true`，保留原有 `/var/data` 持久化磁盘及现有渠道/记忆配置。需要开发来源时启用 `RELAY_CORS_DEV_ENABLED=true` 并使用精确来源白名单。确认后端健康和能力接口后，再发布前端 PR #12；真实 Codex 授权由用户在官方设备码页面完成。

## 验证范围

自动浏览器测试使用 Chromium、390px 手机视口和真实 Service Worker，配合隔离的 API/SSE 夹具，覆盖图标尺寸、缓存范围、断网重开、当前会话历史、相册离线页面、超过 500 条的消息补齐、前台恢复事件、保留草稿、用户确认更新以及更新下载失败。

仍需手机实机验收：系统安装界面、iOS 键盘和安全区、系统杀进程后的重开、通知授权及真实推送。模拟可见性事件的测试不等同于 iOS 后台进程测试；隔离夹具也不证明生产 Codex 登录已经启用。
