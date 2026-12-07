---
name: game-server-ops
description: Manage and troubleshoot Minecraft and Steam game servers through the AI Game Server MCP interface with safe snapshot-and-rollback workflows.
---

# Game Server Ops Skill

本 Skill 供任意支持 MCP 的 AI Agent（Codex、DSH / 大肥鱼、Antigravity、Claude Code、Cursor 等）使用，用于安全地操作与维护 AI Game Server 托管的游戏服务端。

## 安全铁律

1. **只读优先**：排查任何问题前，先调用 L0 只读工具（查看实例状态、崩溃摘要、受限日志尾行），严禁盲目重启或修改配置。
2. **变更必快照**：修改配置文件或增删插件/Mod 时，必须确保已生成变更前快照；若重启验证失败，优先执行回滚再继续排查。
3. **禁止越权**：不要尝试绕过 MCP 权限分级直接操作宿主机文件或删除世界存档（L2 高危操作必须交由用户在 Web 面板确认）。
4. **控制上下文体积**：读取日志时默认拉取最近 100 行或使用崩溃分析摘要，避免一次性拉取完整大日志文件。

## 标准故障排查 SOP（Minecraft 示例）

1. 调用 `get_instance_status` 确认实例状态与内存占用。
2. 调用 `analyze_crash` 或 `get_instance_logs` 获取结构化报错摘要（重点识别 Java 版本不匹配、端口占用、EULA 未同意、插件/Mod 冲突、OOM）。
3. 给出明确的根因判断与修复方案（若涉及配置变更或禁用冲突插件，说明回滚点）。
4. 执行修复后重启实例，等待健康检查通过并向用户汇报结果。
