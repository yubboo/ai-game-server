# Changelog

本文件记录 AI Game Server 的版本发布历史（遵循百进位版本递增规则：`0.0.1` → … → `0.0.100` → `0.1.0`）。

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
