# AI Game Server 开发规范 (Development Standards)

本规范为项目所有模块的强制性工程约束，开工前确立，后续编码、代码审查与 CI 均严格遵守。

---

## 1. 技术栈与运行环境

*   **语言**：TypeScript 5.x（严格模式 `strict: true`，禁用隐式 `any`）
*   **运行时**：Node.js 22+ LTS（当前开发环境 Node 24）
*   **包管理**：pnpm 10+（Monorepo Workspace）
*   **协议与校验**：所有外部输入（HTTP API、WebSocket 消息、MCP Tool 参数、Game Pack 清单）必须使用 `zod` 做运行时 Schema 校验
*   **开源协议**：MIT License（引入第三方代码或参考实现前必须核对许可证兼容性，禁止直接复制 GPL 代码）

---

## 2. Monorepo 多包分组与依赖红线（Cordis 万物皆插件）

```text
ai-game-server/
├── AGENTS.md                    # 跨 Agent 通用总规则入口
├── .agents/skills/              # 开发本软件用的 Vibe Coding Skills（给 Codex / Antigravity 等看）
├── docs/
│   ├── architecture.md          # 系统架构设计
│   ├── dev-standards.md         # 开发规范总览
│   ├── standards/               # 5 份细化强制规范（边界、安全、MCP、命名注释、验收）
│   ├── skills/                  # 随产品对外发布的用户侧 Agent Skill 草稿（后续迁入 packages/api/mcp）
│   └── templates/               # 游戏模板参考草案（后续随具体游戏包迁入 packages/game/*）
├── apps/                        # 仅负责启动入口与 Bundle 装配（cli / web）
├── vendor/                      # 移植自 E:\lfaa 的 Cordis Plugin Loader
├── packages/
│   ├── core/*                   # 领域内核插件（零 AI/Web 框架依赖）
│   ├── runtime/*                # 跨平台运行时插件（native-process / java-manager / steamcmd / docker）
│   ├── ops/*                    # 确定性运维插件（watchdog / snapshot / log-analyzer）
│   ├── game/*                   # 游戏模板插件（minecraft / steam-pack）
│   ├── api/*                    # 协议网关插件（gateway / mcp）
│   ├── host/*                   # 宿主服务插件（web-server / terminal）
│   ├── bundle/*                 # 运行形态装配包（local-web / cloud-headless / mcp-only）
│   ├── ui/*                     # 共享基础 UI（theme / primitives / layout / icons）
│   └── client/ui-*              # 功能 Web 界面插件（ui-instances / ui-console / ui-config）
└── scripts/                     # 工作区校验、架构门禁、启动器与探针脚本
```

### 模块依赖与命名/注释铁律
*   禁止在 `packages/` 根目录建散包，所有包必须落入已登记分组并默认导出 Cordis 插件（`export default xxxPlugin`）。
*   界面与能力严格分家：能力包只放 `src/` 与 `contract/`，功能 UI 放 `packages/client/ui-*`；Host 禁止引入 React/DOM/CSS，Client 禁止引入 Node/Host 内部模块。
*   `-`、`_`、`.` 命名符号分工与模块级详细中文注释规范，统一以 [04-naming-comments-and-style.md](standards/04-naming-comments-and-style.md) 为准。

---

## 3. 跨平台编码红线（Windows + Linux 强制要求）

1. **路径处理**：一律使用 `node:path`（`path.join` / `path.resolve`），禁止手拼 `/` 或 `\`，禁止硬编码盘符或 `/root`、`/opt`。
2. **子进程管理**：
   - 禁止直接写死 `bash -c`、`cmd /c`、`kill -9`、`taskkill` 在业务代码里；所有进程启停、信号发送、进程树强杀必须收口在 `core/runtime/` 适配器中。
   - 优雅停服优先向游戏 stdin 发送对应 Game Pack 定义的停服指令（如 MC 为 `stop\n`），等待超时后再由平台适配器执行强制终止。
3. **字符编码**：
   - 所有配置文件读写统一 UTF-8（无 BOM）。
   - 子进程 stdout/stderr 读取必须经过统一解码器，兼容 Windows 中文系统的 GBK 输出与 Linux 的 UTF-8 输出。
4. **换行符与文件权限**：
   - 仓库内统一 LF（通过 `.gitattributes` 或编辑器约束）；
   - 生成的 `.sh` 脚本显式赋予可执行权限，不依赖宿主机默认 umask。

---

## 4. 安全与数据可靠性铁律

1. **公网暴露默认关闭**：
   - `server` 默认绑定 `127.0.0.1`。
   - 绑定 `0.0.0.0` 对外提供服务前，必须校验管理员密码与 MCP Bearer Token 已配置且满足最小长度要求，否则拒绝启动。
2. **路径穿越防护（Path Traversal）**：
   - 所有涉及实例文件读写的接口（Web 文件管理、MCP 改配置）必须先 `path.resolve` 并校验目标路径严格位于该实例沙箱目录内。
3. **变更必快照（Snapshot-Before-Write）**：
   - 任何修改游戏配置、替换核心、增删插件/Mod 的操作，必须由 `core` 自动创建变更前快照；快照创建失败则中止变更。
4. **防死循环熔断**：
   - Watchdog 自动重启必须带退避策略与最大重试上限（默认 3 次 / 5 分钟窗口），超过上限立即熔断并标记实例为 `crashed_halted`。

---

## 5. MCP 工具设计规范

1. **命名规范**：统一使用 `snake_case`，动词开头，如 `list_instances`、`get_instance_logs`、`create_snapshot`。
2. **权限声明**：每个 MCP Tool 必须在元数据中显式标注安全等级 `L0` / `L1` / `L2`。
3. **防上下文爆炸（Token 保护）**：
   - 日志查询工具必须支持 `tailLines`（默认 100 行，硬上限 500 行）和 `keyword` 过滤；
   - 崩溃分析工具优先返回结构化摘要（错误类型、疑似冲突插件/Mod、关键堆栈 30 行内），禁止直接把几 MB 的完整 `latest.log` 塞回模型上下文。
4. **结构化错误返回**：所有工具错误必须返回包含 `code`、`message`、`recoverable` 和 `suggestedAction` 的结构化内容，方便 AI 准确决策。

---

## 6. 代码风格、测试与提交规范

*   **模块格式**：全仓统一 ESM（`"type": "module"`），Node 内置模块一律带 `node:` 前缀（如 `import fs from 'node:fs/promises'`）。
*   **错误处理**：禁止空的 `catch {}`；后台异步任务（进程监听、定时器、Watchdog）必须有顶层错误捕获与结构化日志，严禁未捕获异常导致整个主进程崩溃。
*   **测试要求**：
    - 使用 `vitest` 编写单元测试；
    - `core` 层的核心逻辑（路径安全校验、配置文件读写、日志脱敏与崩溃解析、快照与回滚、Watchdog 熔断）必须有对应单元测试；
    - 后续开启 GitHub Actions 矩阵 CI，同时在 `windows-latest` 与 `ubuntu-latest` 上跑通测试。
*   **Git 提交规范**：遵循 Conventional Commits（`feat:`、`fix:`、`docs:`、`refactor:`、`chore:`、`test:`）。
