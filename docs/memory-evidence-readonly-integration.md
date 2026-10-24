# 会话记忆证据只读接入（实验分支）

本模块挂在「会话选项 → 记忆证据」，仅用户主动打开时读取 GET /app/sessions/{api_session}/memory/evidence。

* 当前后端尚未实现此路由。出现 HTTP 404/501、超时、身份变化或响应契约错误时，UI 必须明确显示未接入/无法验证，不展示任何合成记忆。
* 后端响应的预期示例：
```json
{
  "schema":"guitting-memory-retrieval-ui-v1",
  "mode":"server_readonly",
  "ready_for_live_frontend":true,
  "api_session":"SESSION_ID",
  "views":[
    {"case":"weekly_demo","retrieval_status":"found","answer":"Friday at 16:30","as_of":"2026-10-24","source_ids":["source-123"]}
  ]
}
```
* 支持的状态：found、conflict_abstain、not_found、ambiguous_or_unsupported_question。冲突或未知时 UI 强制拒答，不使用未验证答案字段。
* 只通过现有 relay.request 请求，不直连 OpenAI；不在前端持久化记忆或密钥；不会自动重试；文本只用 textContent 渲染。
* 当前只是**前端适配器 + 只读占位契约**，还没有后端生产接口、端到端认证、实际 Token/费用或 Windows 浏览器测试。后端应绑定认证主体与 session、校验来源存在性和时间版本，禁止跨会话读取。
* 测试：`node --test design-preview/memory-evidence.test.cjs`。合并前还应执行仓库完整的 `npm test`、`npm run test:browser`、`npm run test:pwa`，以及真实 relay 只读端点联调。
* v48 正式 36/36、108/108 冻结不变。
