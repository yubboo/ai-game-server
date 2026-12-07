---
description: Cordis 万物皆插件规范、packages/*/* 分组边界与开源协议红线
---

# 规则 01：Cordis 插件架构与包分组边界

## 1. 万物皆插件（Cordis 4.1 约定）
*   主包全部采用 `@deepseek-ai/cordis` 插件模型，通过 `vendor/loader`（`@deepseek-ai/cordis-plugin-loader`）按 Profile / Bundle 装配。
*   每个 Host 插件包的 `src/index.ts` **必须默认导出插件本体**（`export default xxxPlugin`），同时显式声明 `name`、`inject` 依赖列表，并在 `ctx.on('dispose', ...)` 或 Cordis `effect` 中清理定时器、子进程、文件句柄与事件监听。
*   `apps/` 只负责入口启动、CLI 参数解析与 Bundle 装配，严禁在 `apps/` 里编写业务路由或进程管理逻辑。

## 2. 已登记包分组（`packages/<group>/<package>`）
禁止在 `packages/` 根目录建散包，新增包必须先归属以下分组之一：
*   `packages/core/*`：纯领域内核服务（如实例注册表、配置与路径沙箱、事件总线）。**严禁依赖** HTTP 框架、React、MCP SDK 或任何 LLM SDK。
*   `packages/runtime/*`：跨平台执行后端插件（如 `native-process`、`docker`、`java-manager`、`steamcmd`）。
*   `packages/ops/*`：确定性运维守护插件（如 `watchdog`、`snapshot`、`log-analyzer`）。
*   `packages/game/*`：游戏模板包插件（如 `minecraft`、`steam-pack`），封装特定游戏的版本 API、启动参数、停服指令与崩溃识别规则。
*   `packages/api/*`：对外协议网关插件（如 `gateway` HTTP/WS 接口、`mcp` 标准 MCP Server）。
*   `packages/host/*`：宿主基础设施插件（如 `web-server`、`terminal`）。
*   `packages/bundle/*`：可运行形态装配包（如 `local-web`、`cloud-headless`、`mcp-only`）。
*   `packages/ui/*`：共享基础 UI（`theme`、`primitives`、`layout`、`icons`）。
*   `packages/client/ui-*`：具体功能 Web 界面插件（如 `ui-instances`、`ui-console`、`ui-config`、`ui-snapshots`）。

## 3. 界面与能力分家
*   能力包只放 `src/` 与 `contract/`，不得出现 React 组件或样式文件。
*   Host 侧代码禁止导入 React、DOM、CSS；Client 侧代码禁止导入 Node 专有模块、凭据或 Host 内部路径；双方仅通过 `contract/` 类型与 HTTP/WS/事件交互。
*   禁止跨包深层导入 `src/` 内部文件，禁止循环依赖。

## 4. 开源复用与协议红线
*   本项目采用 **MIT** 协议，优先精简移植 `E:\lfaa` 成熟基础设施（Cordis Loader、门禁脚本、Web Server、Terminal、基础 UI 令牌）。
*   引入第三方库或参考 GitHub 开源实现前必须核对许可证（仅兼容 MIT / Apache-2.0 / BSD / ISC），**严禁直接复制 GPL / AGPL 代码**。
