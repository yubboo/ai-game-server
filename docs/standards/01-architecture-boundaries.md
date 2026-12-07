---
description: Cordis 万物皆插件规范、DSH 标准包内结构、packages/*/* 分组边界与开源协议红线
---

# 规则 01：Cordis 插件架构与 DSH 标准包结构

## 1. 万物皆插件（Cordis 4.1 约定）
*   主包全部采用 `@deepseek-ai/cordis` 插件模型，通过 `vendor/loader`（`@deepseek-ai/cordis-plugin-loader`）按 Profile / Bundle 装配。
*   每个 Host 插件包的 `src/index.ts` **必须默认导出插件本体**（`export default xxxPlugin`），显式声明 `name`、`inject`，并在 `ctx.effect` 中清理定时器、子进程、句柄与事件监听。
*   `apps/` 只负责入口启动、CLI 参数解析与 Bundle 装配，严禁在 `apps/` 编写业务路由或进程管理逻辑。

## 2. 已登记包分组（`packages/<group>/<package>`）
禁止在 `packages/` 根目录建散包，新增包必须归属以下分组之一：
*   `packages/core/*`：纯领域内核服务（零 HTTP 框架、React、MCP SDK 或 LLM SDK 依赖）。
*   `packages/runtime/*`：跨平台执行后端插件（`native-process`、`docker`、`java-manager`、`steamcmd`）。
*   `packages/ops/*`：确定性运维守护插件（`watchdog`、`snapshot`、`log-analyzer`）。
*   `packages/game/*`：游戏模板包插件（`minecraft`、`steam-pack`）。
*   `packages/api/*`：对外协议网关插件（`gateway`、`mcp`）。
*   `packages/host/*`：宿主基础设施插件（`web-server`、`terminal`）。
*   `packages/bundle/*`：可运行形态装配包（`local-web`、`cloud-headless`、`mcp-only`）。
*   `packages/ui/*`：共享基础 UI（`theme`、`primitives`、`layout`、`icons`）。
*   `packages/client/ui-*`：具体功能 Web 界面插件（`ui-instances`、`ui-console`、`ui-config`、`ui-snapshots`）。

## 3. DSH 标配包内结构（强制对齐 `deepseek-harness`）
1. **双语文档三件套（所有分组目录与所有包目录必备）**：
   - `README.md`（英文）、`README.zh.md`（中文）、`README.i18n.yaml`（双语配对一致性记录）。
2. **`packages/bundle/<profile>/` 装配包标配**：
   - `cordis.patch.yml`（声明式 Cordis 插件叠加/禁用清单）、`src/index.ts`、`tests/`、`package.json`、`tsconfig.json` 及双语文档三件套。
3. **`packages/client/ui-<feature>/` 界面包标配**：
   - `locale/`（多语言词典目录）；
   - `src/index.ts`（Host 侧配置/元数据入口）、`src/css-modules.d.ts`；
   - `src/client/`（浏览器端代码：`index.ts`、`apply.ts`、`locale.ts`、`stores.ts` 及按功能拆分的子目录，组件采用 `PascalCase.tsx` + `PascalCase.module.css`）；
   - `tsconfig.json`（Project References 指向 `tsconfig.host.json` 与 `tsconfig.client.json`）、`tsconfig.host.json`、`tsconfig.client.json`、`tsdown.config.ts`；
   - `tests/`、`package.json` 及双语文档三件套。
4. **Host / Client 隔离红线**：
   - 能力包只放 `src/` 与 `contract/`，严禁混入 React/DOM/CSS；
   - `src/client/` 严禁导入 Node 专有模块、凭据或 Host 内部路径；双方仅通过公开契约与 HTTP/WS/事件交互。

## 4. 开源复用与协议红线
*   本项目采用 **MIT** 协议，优先精简移植 `E:\lfaa` 与 `deepseek-harness` 的 MIT 成熟底座。
*   引入第三方库或参考 GitHub 实现前必须核对许可证（仅兼容 MIT / Apache-2.0 / BSD / ISC），**严禁直接复制 GPL / AGPL 代码**。
