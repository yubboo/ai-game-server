---
description: Agent 开发工作流、测试必测清单与交付验收标准
---

# 规则 05：开发流程与验收规范

## 1. 增量开发原则
*   每次只推进一个清晰、可验证的小纵切片（如“移植 Cordis Loader 与基础检查脚本”或“实现路径沙箱与 Paper 下载插件”），禁止一次性倾倒大量未经验证的空壳包。
*   优先保障 **Phase 1（家用 Windows 电脑本地开服 + Web 面板实测）** 全链路真实可运行，再推进 MCP 接入、Steam 游戏包与云端适配。

## 2. 强制验证门禁（Evidence Before Assertions）
*   完成任何代码修改后，汇报完成前**必须**真实运行并确认通过：
    1. `pnpm check`（工作区结构、分组边界与架构依赖检查，门禁搭建后全量启用）
    2. `pnpm typecheck`（TypeScript 零错误）
    3. `pnpm test`（Vitest 单元测试全部通过）
    4. 涉及宿主装配变更时运行 `pnpm probe:boot`；涉及 Web UI 改动时实际启动本地服务验收。
*   禁止在未运行命令的情况下口头宣称“已修复”或“全部通过”。

## 3. 核心必测清单
*   Cordis 插件加载、依赖注入（`inject`）与卸载清理（`dispose`）
*   路径沙箱防穿越校验（Windows 盘符、相对路径 `../`、边界目录）
*   Game Pack 清单 Zod 校验与 Java 版本自动匹配规则
*   `server.properties` 解析与安全写回（保留未修改项与注释）
*   变更前快照创建与失败自动回滚
*   日志编码转码（GBK/UTF-8）、敏感信息脱敏与崩溃摘要提取
*   Watchdog 退避重启与熔断机制

## 4. 文档同步与 Git 纪律
*   新增/调整包分组、公开契约或 MCP 工具时，同轮同步更新 `docs/architecture.md`、`docs/dev-standards.md` 或 `skills/game-server-ops/SKILL.md`。
*   未经负责人明确要求，不得自动执行 `git commit`、`git push`、`git reset --hard` 或覆盖用户本地未提交改动。
*   Git 提交信息遵循 Conventional Commits：`feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`chore:`。
