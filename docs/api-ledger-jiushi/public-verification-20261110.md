# 九时公开元数据核对（2026-11-10）

本次通过不带鉴权的 GET 读取服务商公开 /api/pricing 与 /api/status；未访问账户或请求日志，未向 /v1/chat/completions 发送请求。public-metadata-20261110.json 保存精确模型匹配后的选定公开字段和获取时间，不包含其他模型列表或用户数据。

## 精确匹配

服务商确实列出了完整名称 `[Pro按量]gpt-5.6-sol`，supported_endpoint_types 包含 openai。这补充证明了服务端声明的接口类别与用户提供的 Chat 配置相符；不代表已验证实际推理可用、账户权限或 usage 返回字段。不能换用不带前缀的同名模型价格。

| 原始公开字段 | 本次值 | 解释边界 |
|---|---:|---|
| quota_type | 0 | New API 的按量计费类别声明 |
| model_ratio | 0.625 | 输入基础倍率，不是人民币每 Token 单价 |
| completion_ratio | 6 | 输出相对输入的倍率，不是输出总费用 |
| cache_ratio | 0.1 | 缓存读取计费倍率，不是10%命中率 |
| create_cache_ratio | 1.25 | 缓存写入计费倍率，不证明接口一定返回写入量 |
| model_price | 0 | 不能解释成免费；本模型使用按量倍率字段 |
| enable_groups | default/svip/vip | 公开允许组，不证明当前账户所在组 |

公开状态另声明 quota_per_unit=500000、quota_display_type=CNY、price=1；匿名价格响应只提供 default 分组倍率1。未取得当前账户/令牌分组、专属折扣、模型映射、价格生效版本或实际扣费账单。**不将这些显示配置直接组合成用户账户可结算单价**。

## 为什么候选配置仍保持保守

服务商 status.docs_link 指向 https://docs.newapi.pro。其[倍率说明](https://docs.newapi.pro/zh/docs/guide/console/settings/rate-settings)说明模型与分组倍率参与计费；[日志说明](https://docs.newapi.pro/zh/docs/guide/feature-guide/user/log)说明能看到的字段取决于实际保存记录。因此框架文档只能辅助解释元数据，不能替代九时此模型的真实 usage 或当前账户账单。

api-fragment.json 继续保留 dialect=unknown、price=null、cache=provider_default：
- 尚未取得完整模型的真实 usage 样例，不推定 prompt_tokens_details/cached_tokens、reasoning_tokens 或 cache write 的实际返回口径。
- 发布缓存价格元数据不等于真实命中，更不证明请求支持额外缓存参数；不修改请求体。
- 价格缺口不妨碍以后记录原始 Token；剩余预算和缓存节省金额仍不能确认为完整。
- 当前完整预检仍是不允许启用的未完成候选；没有改变生产、Codex、GM 分支或冻结门槛。

## 可继续核对的证据

优先使用已有正常请求的去敏 usage 对象，以及该请求的模型映射、分组与计费明细。不要额外发送新模型请求来凑样例，不提供 key、请求正文或个人身份信息。可从服务商使用日志中查看已有记录（实际菜单及字段是否开放取决于该站部署）；取得文档或样例后再决定归一化 dialect 与价格快照。
