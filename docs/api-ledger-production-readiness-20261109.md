# API 用量账本生产接入核对（2026-11-09）

## 结论与证据范围

依据主需求表 v36，以及后端生产分支代码快照 `c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4` 的只读审阅。前端基线为 `7bdcc2763899566f7f2ba7b7456a74dfa8e1b050`。

API 真实采集仍需完成部署资料及实际覆盖核对。此次未读取生产环境变量、密钥、聊天正文、真实账本或账户账单；下表的“待核对”不等于已经查明线上缺失。需求表已记录 Codex 被动观测接线，不将旧候选文档中的“整体未部署”当作当前生产状态。没有发送模型请求、启用采集、更改部署或修改另一条 GM 记忆分支。

## 要补齐的资料

| 项目 | 必须明确的内容 | 当前可证明的状态 |
|---|---|---|
| 路由清单 | Web 普通聊天和 Web MCP 的主/备用 endpoint、模型、Chat/Responses 协议；运行时切换后如何更新 | 代码按精确路由匹配，实际生产清单本轮未取得 |
| 服务商口径 | provider_id、usage dialect、配置 revision；服务商实际返回的缓存/推理字段 | 有 RouteProfile/CachePolicy 校验，不能凭“兼容 OpenAI”推定所有字段一致 |
| 费用快照 | 每种模型的币种、价格版本与生效时间、缓存读/写价及适用口径 | 没有价格仍可记录 Token，但费用保持缺口，不能确认预算余额 |
| 鉴权与密钥 | 原服务商凭据继续由现有运行时管理；另有账本前缀 HMAC 与续窗回执 HMAC | 不将 HMAC 当成模型 API key；不在报告或聊天中提供真实密钥 |
| 存储 | 实际持久根目录、独立 ledger/relay/native 路径；可写、容量、备份和恢复 | 字符串预检无法证明实际挂载；不得与来源库或辅助文件碰撞 |
| 接线与权限 | loop 负责权威会话，relay 负责鉴权转发；删除/版本删除、计数与保留策略 | 代码有组合入口；需核对实际部署组合与当前启用模式 |
| 采集范围 | 启用时间、覆盖入口、漏采与未确认请求、配置切换边界 | “全部会话”仅指已保留账本，不能冒称整个账户或启用前历史 |

最先需要的是一份**不含密钥的 API 路由清单**：服务商、主/备用 Base URL、模型名、协议、是否使用 Web MCP。密钥在部署平台自行配置，不粘贴到聊天、JSON 计划或仓库。

## 代码中的配置名称

以 [usage_ledger_entrypoint.py](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/backend/usage_ledger_entrypoint.py) 为准：

| 名称 | 代码约束 |
|---|---|
| GUITING_LEDGER_MODE | disabled/history/capture；未设置时 disabled；不能为加入 API 而覆盖当前 Codex 组合 |
| GUITING_LEDGER_PLAN | 显式 JSON 文件的绝对路径，位于持久根目录下；最多64 KiB，禁止路径别名与重复键 |
| GUITING_LEDGER_ACTIVATION_ID | 合法 UUID；用于启动/暂停覆盖记录的幂等身份 |
| GUITING_LEDGER_CONTINUATION_KEY 或其 _FILE 形式 | 稳定的续窗回执 HMAC；直接值与文件形式不能同时设置 |
| GUITING_LEDGER_FINGERPRINT_KEY 或其 _FILE 形式 | API 前缀指纹 HMAC；独立于服务商鉴权密钥；仅 API 采集组合需要 |

两类 HMAC 的直接值由代码校验为32～512个可打印 ASCII 字符；文件形式另有安全读取校验。本表只列名称和约束，不生成或展示真实值。计划文件本身不接受密钥。

## 可执行的验收顺序

1. 保留当前生产计划及 Codex 组合，生成新的无密钥候选清单。主/备用、Web chat/MCP、模型与协议逐一列出；不直接套用 synthetic.invalid 的演示计划。
2. 在隔离环境运行现有 `python -m backend.usage_ledger_preflight --config <credential-free-plan.json>`。退出码0仅证明声明一致；报告仍应保持 production_verified=false、enables_production=false、billing_complete=null。
3. 在临时库、MockTransport 和固定后端提交上检查：每条实际请求的作用域、原始 usage、归一化缺失值、价格快照、缓存字段、重试/错误/超时、并发及删除后的迟到结果。不发送真实推理请求。
4. 只读核对部署参数、鉴权、路径和持久盘/备份证据，不能用配置里的布尔 true 代替现场证据；不读取或输出凭据内容。
5. 接入 API 时继续保留 Codex 模式和历史分账，不改变冻结 v48/36/36/108/108 门槛。配置切换或进程重启不得自动重发旧请求。
6. 当前仍不发真实模型请求。正式采集的实际返回字段、通知连续性与真实费用覆盖，需要后续真实运行证据；离线通过不能被改写为已取得这些证据。
7. 如需回滚，只停用新注入的 API 采集组合并保留账本与 Codex 现有组合；不删数据、不回算历史价格、不把未知请求写成零或成功。

## 代码与历史说明

- [入口与密钥选取](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/backend/usage_ledger_entrypoint.py)
- [声明预检与合成样例](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/backend/usage_ledger_preflight.py)
- [启动模式与未采集区间](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/backend/usage_ledger_startup.py)
- [启用审阅历史文档](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/docs/usage-ledger-enabling-review.md)
- [组合与回滚边界](https://github.com/joehyun06-ui/Tidal_Echo/blob/c19f5fa0d4ec2ff3a92f503207698ddd892f6ca4/docs/usage-ledger-composition.md)

本次仅文档审阅，未运行测试；不引用先前358/2566项作为本次新增验证，不更改产品界面或声称新增功能上线。
