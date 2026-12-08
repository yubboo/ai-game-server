# @ai-game-server/api-mcp

Native Model Context Protocol (MCP) server plugin (`ctx.mcp`) for AI Game Server with hard-enforced `L0 / L1 / L2` risk guardrails, Zod input validation, automatic pre-change snapshots, and token-safe sanitized log/crash tools.

## Transports

- **stdio**: `pnpm ags mcp` (for local Codex, Claude Code, Cursor, Antigravity, and DSH integration).
- **Streamable HTTP**: `/mcp` mounted in `@ai-game-server/host-web-server` (Bearer Token protected when configured or exposed beyond loopback).
