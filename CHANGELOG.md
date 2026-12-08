# Changelog

本文件记录 AI Game Server 的版本发布历史（遵循百进位版本递增规则：`0.0.1` → … → `0.0.100` → `0.1.0`）。

## [0.0.6] - 2026-12-08

### Added
- **api/ai-assistant（`@ai-game-server/api-ai-assistant`）**：落地内置 OpenAI 兼容 AI 运维助手 Cordis 插件（`ctx.aiAssistant`），支持 DeepSeek / OpenAI / 阿里云百炼 / 硅基流动 / 本地 Ollama / 自定义端点、本地 `data/ai-config.json` 脱敏持久化、连通性测试与多轮 Function Calling（全部工具调用复用 `ctx.mcp.callTool` 的 L0/L1/L2 护栏）。
- **host/web-server**：新增 `/api/ai/config`（GET/PUT）、`/api/ai/test`（POST）、`/api/ai/chat`（POST）接口，并在 `/api/health` 中透出 `aiAssistantReady`。
- **apps/web**：
  - 在「设置中心（`SettingsDialog`）」新增独立的 **AI 模型配置** 标签页（`AiModelSettingsSection`），专职管理厂商预设、Base URL、Model、脱敏 API Key 与最大工具步数；
  - 新增纯净对话式 **AI 运维助手** 主视图（`AiAssistantPanel`），采用底部一体式悬浮输入框，左下角模型胶囊直达设置中心，完整展示 AI 触发的 L0/L1/L2 工具调用轨迹。

### Fixed
- 修复 `SecondarySidebar` 默认最小宽度导致的窄侧栏右边缘裁切问题（`min-width: 0`）。

## [0.0.5] - 2026-12-08

### Added
- **ops/snapshot（`@ai-game-server/ops-snapshot`）**：落地变更前配置快照创建、历史列表与沙箱安全回滚 Cordis 服务（`ctx.snapshot`）。
- **ops/log-analyzer（`@ai-game-server/ops-log-analyzer`）**：落地 ANSI 清洗、密钥/外网 IP/路径脱敏、重复错误聚合、异常堆栈提取与 0-Token 确定性崩溃诊断服务（`ctx.logAnalyzer`）。
- **ops/watchdog（`@ai-game-server/ops-watchdog`）**：落地 0-Token 滑动窗口崩溃计数、指数退避重启、连续崩溃熔断与变更启动失败自动回滚服务（`ctx.watchdog`）。
- **api/mcp（`@ai-game-server/api-mcp`）**：基于官方 `@modelcontextprotocol/sdk` 落地原生 MCP Server（`ctx.mcp`），支持 `L0 / L1 / L2` 权限硬拦截、Zod 入参校验、18 个标准运维工具、审计日志、本地 `stdio`（`pnpm ags mcp`）与 `Streamable HTTP`（`/mcp` + Bearer Token）。
- **host/web-server**：新增 `/api/java*`、`/api/instances/:id/snapshots*`、`/api/watchdog`、`/api/instances/:id/watchdog*`、`/api/instances/:id/logs/summary`、`/api/instances/:id/crash-analysis`、`/api/mcp/tools`、`/api/mcp/audit` 与 `/mcp` 端点。

### Changed
- **bundle/local-web** 与 **probe:boot**：完整装配全部 8 项核心/运维/游戏/MCP 服务（`sandbox`、`controlStore`、`javaManager`、`snapshot`、`logAnalyzer`、`watchdog`、`minecraft`、`mcp`）。
- **docs/skills/game-server-ops/SKILL.md**：补齐 `pnpm ags mcp` 与 `/mcp` 接入说明及 L0/L1/L2 工具 SOP。
- **apps/web**：同步优化工作台面板样式与布局细节。

### Fixed
- 升级 `zod` 至 `^3.25.76`，修复 `zod@3.25.0` 上游缺失编译产物导致的类型解析失败问题。

## [0.0.1] - [0.0.4]

- 完成 Cordis 4.1 多包骨架、`core/sandbox`、`core/control-store`、`runtime/java-manager`、`game/minecraft`、`host/web-server` 与本地 Web 控制面板初版搭建。
