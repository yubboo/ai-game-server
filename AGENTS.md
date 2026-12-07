# AGENTS.md — AI Game Server 项目总规则

本文件为所有在本仓库中工作的 AI Agent（Antigravity、Codex、DSH、Claude Code、Cursor 等）必须遵守的最高准则。

## 1. 项目定位与核心理念（禁止跑偏）

*   本项目是一款**跨平台统一（Windows 家用电脑 / Windows Server / Linux / Ubuntu 云服务器）的独立游戏开服运维软件**。
*   **万物皆插件（Cordis 架构）**：基于 `@deepseek-ai/cordis` + `packages/<group>/<package>` 多包结构构建（精简移植自 `E:\lfaa` 成熟底座），通过不同 `bundle` 装配适配本地 Web、云端无头部署与纯 MCP 模式。
*   **一套程序 + 一套 Web 面板**覆盖全平台；严禁为 Windows 单独维护第二套前端 UI。
*   原生内置 **标准 MCP Server + 通用 Skill**，不绑定任何单一 AI Agent 框架（支持 Codex、DSH/大肥鱼、Antigravity、LFAA、Claude Code、Cursor 等同时接管）。
*   采用 **通用运维内核 + 插件化游戏模板包（Game Pack）**：先做 Minecraft，后续通过 SteamCMD 扩展 Steam 游戏，**核心层严禁写死某款游戏的专属逻辑**。

## 2. 项目本地开发 Skill 约定（`.agents/skills/`）

*   `.agents/skills/` 专门存放供开发本软件的 AI Agent（Codex、Antigravity 等）使用的工程与设计技能（`modern-web-guidance`、`impeccable`、`frontend-design`、`design-taste-frontend`、`taste-skill`、`antfu`、`ui-screenshot`、`find-skills`）。
*   **写代码前必须按任务匹配阅读对应 Skill**：
    - 涉及 Web 面板界面、布局、交互、样式或动画时，须先结合 `modern-web-guidance`、`impeccable`、`frontend-design`、`design-taste-frontend`、`taste-skill`；
    - 涉及 TS/JS 工程与工具链配置时，参考 `antfu`；
    - 改动任何界面后，按 `ui-screenshot` 截图自查，不得凭想象验收。

## 3. 协作与调研铁律

1. **禁止迎合**：发现需求冲突、过度设计、安全隐患或更优开源方案时，必须直接指出并给出客观利弊分析。
2. **先调研，再适配，最后才自研**：动手写非核心通用能力前，优先检查 `E:\lfaa` 已有成熟实现、DeepSeek Harness / Cordis 官方实现及 GitHub 开源项目（必须符合 MIT 协议兼容要求，禁止抄入 GPL 代码）。
3. **先设计后编码**：涉及新增包分组、修改公开契约或调整目录结构时，先同步更新 [docs/architecture.md](docs/architecture.md) 与 [docs/dev-standards.md](docs/dev-standards.md)，再动手写代码。
4. **证据优先，严禁口头宣称完成**：修改代码后，必须实际运行 `pnpm check`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm probe:boot` 并确认全部通过，才可报告完成。
5. **前端与 UI 改动必须通过内置浏览器实机验收**：每次完成任何界面、布局或样式改动后，必须启动本地服务（`pnpm ags web`）并通过内置浏览器打开实际页面验收视觉效果、交互与响应式布局，确保真实可见、无错位后再交付。
6. **高端 UI 动效与平滑过渡规范**：遵循 `.agents/skills/impeccable` 与 `taste-skill` 规范；全站采用纯中性黑白灰语义变量体系（组件禁止硬编码色值）；所有视图切换、弹窗/悬浮卡片展开、侧栏拖拽折叠、按钮悬停/按压与主操作微扫光均须采用 GPU 加速平滑指数缓动（`transform` / `opacity` / `box-shadow`），并完整支持 `prefers-reduced-motion: reduce`。

## 3.1 版本发布、自动递增与推送规范

*   **成组发版，禁止碎步刷版本号**：开发新功能或修复问题时，先在本地累积一组完整的「新增 / 修复 / 优化」，确认整体可用后再统一升版发布。
*   **推送时自动按百进位规则递增版本**：当用户要求「推送」时，必须先核对当前工作区路径与 `git remote -v`，通过 `git log` 与 `package.json` 核对上一次推送的实际版本，**自动递增一个版本**（每 100 个小版本进位一次大版本：`0.0.1` → … → `0.0.100` → `0.1.0` → … → `0.1.100` → `0.2.0` → … → `1.0.0`），同步更新 `package.json` 与 `CHANGELOG.md`，跑通全套校验后提交并推送；汇报时必须明确写出**本地工作区路径 + 远端仓库 URL + 新版本号**。
*   **规范的 Git 提交说明（Conventional Commits）**：每次提交清晰写明改动类型、模块范围与具体内容（如 `feat(web): 落地四栏可拖拽工作台面板`、`release(ags): v0.0.4`），禁止只写纯版本号。

## 4. 多包分组、命名与中文注释红线（摘要）

*   **多包结构**：仓库根目录只保留工程顶层目录（`apps/`、`packages/`、`vendor/`、`docs/`、`scripts/`、`.agents/`）；pnpm workspace 包含 `apps/*`、`packages/*/*`、`vendor/*`。禁止在 `packages/` 根目录建散包，所有包必须落入已登记分组（`core` / `runtime` / `ops` / `game` / `api` / `host` / `bundle` / `ui` / `client`）。
*   **插件默认导出与双语文档三件套**：每个 Cordis 插件包 `src/index.ts` 必须 `export default xxxPlugin`，显式声明 `name`、`inject` 与卸载清理；**每个包分组与每个包都必须配备 DSH 标准的双语文档三件套（`README.md`、`README.zh.md`、`README.i18n.yaml`）**；`packages/bundle/*` 配备 `cordis.patch.yml` 声明式装配清单。
*   **界面与能力分家（对齐 DSH `packages/client/ui-*`）**：功能 Web UI 放 `packages/client/ui-<功能>/`，包内采用 DSH 标配：`locale/`、`src/index.ts`（Host 配置入口）、`src/css-modules.d.ts`、`src/client/`（`index.ts`、`apply.ts`、`locale.ts`、`stores.ts` 及功能组件目录）、`tsconfig.json` + `tsconfig.host.json` + `tsconfig.client.json` + `tsdown.config.ts`。能力包只放 `src/` 与 `contract/`，严禁混入 React/DOM/CSS。
*   **`-`、`_`、`.` 与组件命名分工（对齐 DSH）**：
    - `PascalCase`：React 组件及配套样式模块（如 `ServerConsole.tsx`、`ServerConsole.module.css`）；
    - `-`：包名、目录名与纯 TS 逻辑模块（如 `ui-console/`、`instance-service.ts`、`log-stream.ts`、`cordis.patch.yml`）；
    - `_`：结构化测试夹具、素材、原生桥接、外部协议字段（如 `crash_oom.fixture.log`、`session_id`）；
    - `.`：文件角色、语言与扩展名（如 `ServerConsole.module.css`、`instance-service.test.ts`、`README.zh.md`、`README.i18n.yaml`、`tsconfig.client.json`）。
*   **模块级详细中文注释（强制）**：每个源码文件须有简洁中文文件头；**在每个功能模块、核心逻辑段与关键分支处必须编写清晰的中文注释，说明“这块是什么功能、写了什么、怎么实现的”**（既给后续 Agent 看，也给人看；不写 `i++ // i加1` 这种无信息量的逐行翻译）。

## 5. 细化规范索引（`docs/standards/`）

详细强制条款全部放在 `docs/standards/`（跨所有 Agent 统一查阅）：

*   [01-architecture-boundaries.md](docs/standards/01-architecture-boundaries.md) — Cordis 插件规范、`packages/*/*` 分组边界与开源复用约束
*   [02-cross-platform-and-safety.md](docs/standards/02-cross-platform-and-safety.md) — Windows/Linux 跨平台红线、路径沙箱、变更前快照与公网门禁
*   [03-mcp-and-api-contracts.md](docs/standards/03-mcp-and-api-contracts.md) — MCP `L0/L1/L2` 权限拦截、Zod 契约与 Token 保护
*   [04-naming-comments-and-style.md](docs/standards/04-naming-comments-and-style.md) — `- _ .` 命名细节、模块级详细中文注释规范、小文件上限与留白
*   [05-workflow-and-verification.md](docs/standards/05-workflow-and-verification.md) — 增量开发节奏、测试清单与交付验收底线
