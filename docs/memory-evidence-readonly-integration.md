# 会话记忆证据只读接入（实验分支）

本模块挂在「会话选项 → 记忆证据」，仅用户主动打开时读取 GET /app/sessions/{api_session}/memory/evidence。

* 实验后端路由已在独立草稿 PR [Tidal_Echo #133](https://github.com/joehyun06-ui/Tidal_Echo/pull/133) 实现，但**没有合并、部署或启用**。当前线上服务仍视为未接入。出现 HTTP 404/501、超时、身份变化或响应契约错误时，UI 必须明确显示未接入/无法验证，不展示任何合成记忆。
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
* 当前是**前端适配器 + 实验后端草稿路由**，还没有生产部署、跨端联调或真实记忆质量验收。实验后端仅列举当前会话有可信来源的 active 记忆，并不按提问语义搜索，也不提供旧版本回溯。后端已在草稿分支绑定 relay 认证与 loop 内部令牌，并限制当前 session 的非敏感 active 记忆及相同 session 的 user/real 来源；仍须独立验收多租户授权与时间版本语义。
* 测试：`node --test design-preview/memory-evidence.test.cjs`。合并前还应执行仓库完整的 `npm test`、`npm run test:browser`、`npm run test:pwa`，以及真实 relay 只读端点联调。
* v48 正式 36/36、108/108 冻结不变。

### 空结果与来源绑定
旧版显式记忆原始消息可能缺少 `meta.api_session`。服务端即使保存了记忆，也必须拒绝展示没有可独立验证会话归属的来源。因此空列表只能说明**当前没有通过来源与会话约束的可展示记录**，不能表示记忆不存在。不得绕过此校验，也不应在 UI 放宽为跨会话读取。
