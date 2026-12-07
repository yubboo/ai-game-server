# AI Game Server

一套跨平台（Windows / Windows Server / Linux / Ubuntu）的**独立游戏开服运维软件**，自带 Web 控制面板，并原生内置 **标准 MCP Server + 通用 Agent Skill**。

*   **给人用**：像普通开服软件一样独立运行，通过浏览器 Web 面板一键开服、看控制台、改配置、定时备份、崩溃自启与自动回滚。
*   **给 AI Agent 用**：通过标准 MCP 协议与 `SKILL.md`，直接接入 **Codex、DSH（大肥鱼）、Antigravity、Claude Code、Cursor** 等任意 AI Agent，实现对话开服与自动故障排查。
*   **多游戏扩展**：采用声明式游戏模板包（Game Pack），第一阶段支持 Minecraft（Java 版），后续通过 SteamCMD 扩展幻兽帕鲁、泰拉瑞亚、CS2 等 Steam 游戏。

## 文档索引

*   [架构设计文档](docs/architecture.md)
*   [开发规范](docs/dev-standards.md)
*   [项目总规则 (AGENTS.md)](AGENTS.md)
*   [产品侧通用 Agent Skill](docs/skills/game-server-ops/SKILL.md)

## 当前阶段

*   **Phase 1（进行中）**：本地 Windows 开服 + Web 面板联调（Minecraft Paper 一键开服、进程守护、实时控制台、配置快照与回滚）。
*   **Phase 2**：标准 MCP Server + Skill 联调（接入 Codex / DSH / Antigravity）。
*   **Phase 3**：SteamCMD 游戏模板包扩展。
*   **Phase 4**：Linux / Ubuntu 与 Windows Server 云端一键部署适配。
