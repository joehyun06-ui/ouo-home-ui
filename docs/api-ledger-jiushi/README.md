# 九时 API 用量采集候选

用户确认的原始配置：Base URL https://api.jiushi.xin/v1；Chat Completions；模型名 `[Pro按量]gpt-5.6-sol`。模型名不删前缀、不去方括号；两个相同地址只登记一次，不据此假定备用线路。

- api-fragment.json 是 API 配置片段，**不是可部署的完整计划**。不含密钥、生产路径或启动模式。
- endpoint 用 Base URL；后端实际发送函数追加 /chat/completions，避免重复追加路径。
- provider_id=jiushi-api 是候选内部标识，不宣称对应某个已核对的生产账户。
- protocol=chat 只证明已确认请求协议。服务商实际 usage 字段尚未核验，dialect 暂为 unknown，不用模型名猜测归一化口径。下一步用去敏 usage 样例或正式文档核对后再选择实际 dialect。
- price=null，缓存 provider_default：不推断代理站价格、币种、折扣或缓存能力，不添加 OpenAI 专属缓存请求参数。
- 先只声明 web_chat。Web MCP、备用线路和运行时路由变更未确认；未确认不等于没有使用。
- fingerprint_key_configured=false、dynamic_routes_reviewed=false 表示本次没有这些证据，不代表已读取线上配置并确认缺失。

## 已执行的离线核对

基于后端固定提交 c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4 的实际 RouteProfile、CachePolicy、review_plan；未改它们的实现。以 /offline-only 下的示意路径、全 false 的部署钩子和 codex=null 包装片段，仅运行声明预检。codex=null 仅用于这份隔离核对，**不得覆盖现有生产 Codex 配置**。没有创建数据库或启动运行时；socket.socket 与 sqlite3.connect 被替换为抛错函数，验证过程中未触发二者。

结果：1 条路由精确匹配，模型完整字符串保留；1 条 unknown dialect、1 条未定价配置。configuration_consistent=false，production_verified=false，enables_production=false，billing_complete=null，均符合资料尚不完整的真实状态。preflight-report.json 保存本次结果，verification_scope 是本次核对附注，其他字段来自 review_plan。路径检查只核对示意字符串，不证明实际持久盘可用。

## 下一步

### 后续证据与可重复验收

- `account-verification-20261110.json` 补记此前登录界面已核对的账户/目标令牌 default×1 和模型展示价格；旧快照的未核验标记保留当时状态。缓存创建展示 ¥1.5630、倍率推导 ¥1.5625 分别保留，不猜实际扣费精度。此记录不是新的账户访问。
- `synthetic-usage-fixture.json` **不是服务商响应**，只把已有控制台计数映射成假设的 OpenAI 字段；其中明确写入零仅供反事实测试，不能变成真实观测。
- 运行 `python scripts/verify-jiushi-ledger.py --backend-root /path/to/Tidal_Echo`，对五份固定后端模块核验 blob 后执行 14 项保护检查，不联网、不打开数据库、不发送模型请求。执行边界及结果见 `offline-replay-20261111.md`、`offline-replay-report.json`；同一命令已接入独立离线 CI。

### 尚待取得

核对去敏的 usage 字段/服务商文档、实际主备用/Web MCP 路由和价格币种；随后在当前生产组合上增量补齐凭据与持久化证据。无需在聊天里提供密钥；没有价格时 Token 采集可以独立推进，但不能宣称费用/预算完整。完整接线条件继续见 ../api-ledger-production-readiness-20261109.md（从本目录回到 docs 后阅读对应文件）。

本批不启用 API 采集，不调用真实模型，不部署，不更改现有 Codex 或 GM 工作；v48/36/36/108/108 保持。
