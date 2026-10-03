# 归汀 PWA

PWA 是后续的主要交付形式。直接发布仓库根目录的网页和静态资源，使用 HTTPS；安装入口、API/Codex 登录、模型切换和聊天均在同一网页中完成。无需使用 Android 的 `dist` 目录或 APK。

## 安装与使用

- 手机浏览器打开正式站点，选择「添加到主屏幕」或「安装应用」。名称为「归汀」，使用现有 192/512 图标和 standalone 显示模式；原有 start_url 和 scope 保持不变。
- 首次联网打开后，聊天页、相册页、脚本、壁纸和图标可离线加载。已缓存的当前会话消息仍可阅读。离线时不能登录、生成回复、同步设置或获取未缓存的相册内容；本次没有加入离线发送队列。
- 回到前台或恢复联网会补取消息、重连 SSE。补取从已显示的最新消息 ID 开始分页，覆盖后端每页 500 条的限制。继续使用现有 HTTP/SSE 协议。
- 新版资源全部下载成功后显示更新提示；点击「更新并重新打开」才刷新当前页面。输入框仍有内容、消息正在发送或回复进行中时会提示先完成聊天。选择「稍后」可继续使用当前页面，全部窗口关闭后浏览器也可以正常完成更新。
- 一个静态文件下载失败会阻止新版 Worker 接管，旧版离线缓存继续可用。只清理本应用的 `companion-v*` 缓存，保留同源其他应用的缓存。

浏览器可能挂起后台页面；消息补齐不依赖后台 SSE 永久在线。沿用现有 Web Push。iOS/iPadOS 的推送需要受支持系统、添加到主屏幕，以及用户点击后授权，详见 [WebKit 说明](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。当前没有自动请求通知权限。

## 开发与发布

```sh
npm ci
npx playwright install chromium
npm test
npm run test:browser
npm run test:pwa
```

CI 的 PWA 工作流在 PR 和 main 更新时执行上述检查。Android 工作流只保留 `workflow_dispatch` 手动入口，不再为每次前端修改自动构建 APK。

CI 还固定检出配套后端 `34c2710c176b7ef52647fe00c0b6c4a1d80f834a`，安装该版本运行依赖后执行真实联调。本地可指定已安装后端依赖的 Python：

```sh
GUITING_BACKEND_ROOT=/absolute/path/to/Tidal_Echo \
TEST_PYTHON=/absolute/path/to/venv/bin/python \
npm run test:integration
```

这项测试运行实际 `scripts/render_start_p3.py`、P3 relay、API loop 和 Codex 0.160.0。浏览器不替换 fetch/EventSource；测试使用临时数据库、空 CODEX_HOME 和本机模型上游，覆盖错误密钥、精确 CORS、配置落盘、API 模型目录、Codex 未登录状态、会话创建、真实 SSE 增量/最终消息和刷新后的历史。它不会开始真实设备码授权或模型推理，也不会启动 Telegram/记忆等生产 Worker。

每次发布静态资源修改都必须更新 `sw.js` 的 `CACHE` 版本；修改带版本参数的适配器时也要同步脚本 URL。Worker 安装、等待和激活遵循 [Service Worker 生命周期](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers)。`runtime-config.js` 管理后端地址，开发域名 CORS 仍由配套后端配置，详见 `API_CLIENT.md`。

新 Codex 功能先发布配套后端，再发布前端。本次 PR 不包含生产部署或业务数据修改。

发布所需配置已核对：Render 服务 `ouou-home-telegram` 需先合入配套后端 PR #116，再将 Start Command 设置为 `python scripts/render_start_p3.py`，启用 `CODEX_CONTROL_ENABLED=true`、`CODEX_CANARY_ENTRYPOINTS_ENABLED=true`、`CODEX_GENERATION_ENABLED=true`，保留原有 `/var/data` 持久化磁盘及现有渠道/记忆配置。需要开发来源时启用 `RELAY_CORS_DEV_ENABLED=true` 并使用精确来源白名单。确认后端健康和能力接口后，再发布前端 PR #12；真实 Codex 授权由用户在官方设备码页面完成。

## 验证范围

自动浏览器测试使用 Chromium、390px 手机视口和真实 Service Worker，配合隔离的 API/SSE 夹具，覆盖图标尺寸、缓存范围、断网重开、当前会话历史、相册离线页面、超过 500 条的消息补齐、前台恢复事件、保留草稿、用户确认更新以及更新下载失败。

仍需手机实机验收：系统安装界面、iOS 键盘和安全区、系统杀进程后的重开、通知授权及真实推送。模拟可见性事件的测试不等同于 iOS 后台进程测试；隔离夹具也不证明生产 Codex 登录已经启用。
