# 归汀 · 记忆证据 Windows 本机离线验收记录

状态：**本机合成数据验收通过，非线上验收**。

## 已验证提交与环境

- 前端源码固定提交：`f8ab8df8aca1268059436cb9e4fad38be92618ce`
- 后端源码固定提交：`2036cb7f931582be604af01513d0ad4856b71ce9`
- 用户自己电脑：Windows PowerShell、Git 2.55.0、Node.js 24.18.0、Python 3.12.10。
- 验收执行期间不需要 OpenAI Key；使用合成记忆，脚本未触发一次性真实 API `--run`。

## 用户本机确认结果

用户在聊天中提供的 PowerShell 截图显示：

- `[PASS] Frontend memory evidence parser`，13/13 通过；
- `[PASS] Chromium browser / logged-in synthetic session`，4/4 通过；
- `[PASS] Cross-repository generated payload contract`，1/1 通过；
- 最后一行 `GUITTING_MEMORY_EVIDENCE_WINDOWS_LOCAL_OFFLINE_PASS`。

此前同一脚本还核验前后端 Git SHA，并运行 SQLite 只读来源过滤、HTTP 入口、ASGI 配对和本机 TCP 链路。该凭据来自用户上传的终端截图，**不是签名或加密的外部审计证明**。

GitHub Windows 端此前对应成功记录：
- [前端 Windows CI](https://github.com/joehyun06-ui/ouo-home-ui/actions/runs/40169454679)
- [后端 Windows CI](https://github.com/joehyun06-ui/Tidal_Echo/actions/runs/40169450467)

## 验收范围与版本边界

通过的只是此前固定提交上的合成数据链路。自该版本之后，后端还在草稿分支独立开发**只读、只返回聚合数量的会话来源覆盖率诊断**；**它不包含在本次用户已通过的本地版本中，也没有在用户的真实 SQLite 上运行。**

当前前端只会展示能证明当前会话真实来源的有效非敏感记忆；缺失 `meta.api_session` 的旧 canonical 来源仍会被过滤。绝不能以自动回填、模糊匹配或关闭隔离条件的方式伪造来源。

尚未完成：预览部署的真实身份授权/服务运行验收、真实记忆可见性、跨版本历史回溯、冲突推理、语义检索集成。

两个 PR 仍为 Draft，未合并、未部署。正式 v48 36/36 与 108/108 验收基线保持冻结。
