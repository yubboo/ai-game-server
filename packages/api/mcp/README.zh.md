# @ai-game-server/api-mcp

AI Game Server 原生 Model Context Protocol（MCP）服务插件（挂载于 `ctx.mcp`），内置代码层 `L0 / L1 / L2` 权限硬拦截、Zod 入参契约校验、变更前自动快照与省 Token 脱敏诊断工具。

## 传输模式

- **stdio 模式**：通过 `pnpm ags mcp` 启动，直接对接本地 Codex、Claude Code、Cursor、Antigravity 与 DSH（大肥鱼）。
- **Streamable HTTP 模式**：挂载于 `@ai-game-server/host-web-server` 的 `/mcp` 端点（支持 Bearer Token 鉴权）。
