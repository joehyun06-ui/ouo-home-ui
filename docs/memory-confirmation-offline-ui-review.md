# 归汀 · 会话选项中的记忆确认 UI（本机离线评审）

状态：**单独草稿分支，默认隐藏，纯前端演练，无法写入记忆**。本分支基于前端只读证据 PR #32 的固定提交。

## 本地审阅方式

只有在本机开发 origin（`localhost`、`127.0.0.1` 或 IPv6 loopback）明确使用 `?memory_confirm_review=1` 时，已经登录的有效会话才能从「会话选项 → 记忆确认预览（离线）」看到入口。

默认访问、外网域名、未登录或无效会话都不显示。该查询参数只控制**无网络副作用的评审弹窗**，绝不代表允许写入、申请权限或启用后端环境变量。

弹窗流程：编辑 1–1000 字规范化文字 → 预览 → 勾选明确的“只是演练”提示 → 输入“确认演练” → 完成纯界面验证（**不保存**）。中途关闭、返回编辑、会话变化或超过 120 秒，原预览不再获准完成。

JS 代码中无 `fetch`、XMLHttpRequest、API 客户端、`localStorage`、`sessionStorage`、IndexedDB、clipboard 或真实记忆票据生成；在取消、完成与关闭弹窗时清空输入。文字始终经 `textContent` 而非 `innerHTML` 展示。

## 与后端的关系

- PR #133：只读会话证据。
- PR #134：默认关闭的服务端新记忆事务及来源绑定。
- PR #135：默认关闭的两层身份预检，`would_write=false`。
- PR #136：内部、进程内的一次性确认票据，不包含真实用户认证或确认 HTTP 路由。

**本界面尚未对接 #136**；这里的“确认演练”并非真实用户授权、不对应后端票据、也不写入消息/记忆。不得把演练按钮文案修改为实际保存，除非独立实现并审核安全的认证、服务端目标会话重验、CSRF/重放防护、用户确认和故障回滚。

## CI 验收

- Node：`node --test design-preview/memory-confirm-review.test.cjs`
- Chromium：`node --test design-preview/memory-confirm-review.browser.test.cjs`
- 已加入原前端 npm 全量测试与 Windows 浏览器专项工作流。
- Browser test 使用隔离的本机 HTML 夹具，阻止外部请求，验证没有 POST 和存储、副本清除、会话失效、拒绝外网 flag、XSS 字面渲染。

保留冻结 v48 的 36/36、108/108 和已完成的真实付费 API 一次性测试记录。不会访问用户的 Windows 数据目录或真实记忆。未合并、未部署、未更改生产服务器。
