# 归汀设置与消息操作（2026-10-04）

保持当前奶油韩式外观，参考官方与开源项目的交互组织，不移植整个 UI 框架。

| 参考 | 本轮采用的思路 | 适用边界 |
| --- | --- | --- |
| [ChatKit theme](https://developers.openai.com/api/docs/guides/chatkit-themes) | 字体、圆角、主题和输入区可配置 | 是 ChatKit 的配置，不是完整 ChatGPT 前端源码 |
| [Apps SDK UI](https://developers.openai.com/plugins/concepts/ui-guidelines) | 可访问组件、清楚的状态与操作反馈 | 主要用于 ChatGPT 内嵌应用；保留现有独立 PWA |
| [Codex MCP](https://developers.openai.com/codex/mcp) | STDIO / Streamable HTTP、环境变量引用、超时、工具允许/禁用列表 | 本机草稿可导出 config.toml；尚未配置服务端认证、连接或执行 |
| [Operit AI](https://github.com/AAswordman/Operit) / [Operit 2](https://github.com/AAswordman/Operit2) | 插件清单、工具状态、独立记忆入口 | Android 版与 Operit 2 分开；Operit 2 的 Web Access 连接运行中的 CoreNode，各平台能力仍需核对 |
| [Kelivo](https://github.com/Chevey339/kelivo) | Provider/账号、MCP、记忆与会话工具分开管理；消息版本与分支 | Flutter 客户端，参考设置组织；没有复制项目源码 |

## 行为

- 会话标题在列表的更多选项和聊天页更多选项中重命名。`PATCH /app/sessions/:id` 仅写 title。API/Codex 均使用已有后端标题权限，旧主线不可改名。
- 消息下显示复制、编辑（用户消息）或重新生成（回复）、分支、分享。重新生成点击后直接生成新回答；编辑先确认原文修改。两者都留在同一个会话列表项下，以左右箭头和 `1 / 2` 切换，旧版本及后续聊天完整保留。只有「创建分支」另开会话，复制到选择点，不自动调用模型。无公网分享链接：先预览单条纯文本，再手动复制、下载或系统分享。
- API 与 Codex 同会话版本需要配套后端 PR #118，根据 `message_versions` capability 启用；单独分支继续使用 PR #117 的 `message_fork`。能力未就绪时点击会先重新查询，避免后台升级后旧页面仍被缓存状态拦住。Codex 使用原生 `thread/fork` 和轮次映射，保留模型与推理级别。选中用户消息创建 Codex 分支时保留此前已完成对话，将问题放入新会话草稿，确认弹窗会提前说明。
- 版本关系和选中版本保存在后端，草稿按各自版本保存。刷新后恢复所选版本；切换版本本身不调用模型，继续发送只携带该版本的上下文。删除会话确认后清理全部内部版本，独立分支与已保存的记忆不受影响。新版本创建或发送结果不确定时不自动重试，仍可返回旧回答。
- 用量直接读 `meta.api.usage` / `meta.usage`，支持 Chat Completions、Responses、Codex 命名。输入包含上下文，缓存和推理是子项，不再加进总数。用户消息计入整轮回复，不拆出无法获得的单句计费量；缺失、示例和独立分支历史副本各有标签。同一会话的历史前缀保留 `meta.version_usage` 的原有用量显示，不产生新计费记录。Token 不等于金额。
- 「我的」中展示官方额度比例、按时长辨别周窗口、重置时间、累计 Token、单日最高、连续使用天数。可见时每 30 秒查询，前台恢复和手动刷新立即查询，完成回复触发刷新；后台停止，18 秒超时，失败保留上次值及时间。不是服务器推送，也不保证官方用量统计无延迟。
- MCP 可添加、编辑、删除、启停意向、刷新本机草稿和导出 Codex TOML；高级字段严格校验。不保存明文认证字段，不运行 STDIO，不向填写的任意地址转发归汀密钥。SSE 草稿不能冒充 Codex 官方 TOML 导出。
- 记忆库连接可保存名称、地址、协议、空间、服务端密钥变量名和启用意向；删除只移除本机配置。未来在独立适配器中核对记忆 API，再做连接验证与召回。此轮没有变更现有记忆服务。

配套后端说明：[web-message-versions-and-usage.md](https://github.com/joehyun06-ui/Tidal_Echo/blob/feat/in-conversation-versions-20261004/docs/web-message-versions-and-usage.md)。MCP/记忆草稿在当前浏览器保存，清除网站数据会清除；账号额度只在内存，不写浏览器长期存储。
