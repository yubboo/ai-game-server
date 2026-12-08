---
name: game-server-ops
description: Manage and troubleshoot Minecraft and Steam game servers through the AI Game Server MCP interface with safe snapshot-and-rollback workflows.
---

# Game Server Ops Skill

本 Skill 供任意支持 MCP 的 AI Agent（Codex、DSH / 大肥鱼、Antigravity、Claude Code、Cursor 等）使用，用于安全地操作与维护 AI Game Server 托管的游戏服务端。

## 接入方式

- **本地 stdio 模式（推荐）**：启动命令 `pnpm ags mcp`（可选 `--data-root <path>`）。
- **Streamable HTTP 模式**：先运行 `pnpm ags web`，再连接 `http://127.0.0.1:24444/mcp`（若配置 `AGS_MCP_TOKEN` 或公网监听，须携带 `Authorization: Bearer <token>`）。

## 安全铁律

1. **只读优先（L0）**：排查任何问题前，先调用 L0 只读工具（`list_instances`、`get_instance_status`、`get_log_summary`、`analyze_crash`、`get_instance_logs`、`check_java_environment`），严禁盲目重启或修改配置。
2. **变更必快照（L1）**：修改配置请统一使用 `update_config`（自动触发变更前快照并登记 Watchdog 护栏）；若重启失败触发熔断或回滚，可结合 `list_snapshots` 与 `rollback_snapshot` 快速恢复，并在确认修复后调用 `reset_watchdog_circuit`。
3. **禁止越权（L2）**：`delete_instance` 等 L2 高危操作在代码层默认硬拦截，严禁尝试绕过权限直接删除宿主机文件或世界存档，必须交由用户在 Web 面板人工确认。
4. **控制上下文体积**：优先使用 `get_log_summary` 与 `analyze_crash`；确需读原始日志时使用 `get_instance_logs`（默认 100 行，硬上限 500 行，自动脱敏凭据与外网 IP）。

## 标准故障排查 SOP（Minecraft 示例）

1. 调用 `get_instance_status` 确认实例运行态、端口健康与 Watchdog 状态。
2. 调用 `analyze_crash` 或 `get_log_summary` 获取 0-Token 结构化报错摘要（自动识别 OOM、端口占用、Java 版本冲突、EULA 未同意、插件/Mod 冲突、配置损坏）。
3. 给出明确的根因判断与修复方案；若涉及配置变更，使用 `update_config` 自动保留回滚点。
4. 执行 `restart_instance` 或 `start_instance` 后复查 `get_instance_status` 并向用户汇报结果。
