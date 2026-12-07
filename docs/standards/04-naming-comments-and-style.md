---
description: DSH 对齐的命名规范（PascalCase / - / _ / .）、模块级详细中文注释规范、小文件与留白约定
---

# 规则 04：命名符号、中文注释与代码可读性规范

## 1. `PascalCase` 与 `-`、`_`、`.` 符号分工（对齐 DSH，强制）
按文件类别和语义角色选择命名风格，禁止混用：
*   **`PascalCase`（大驼峰，React 组件与配套 CSS Modules）**：
    - 对齐 `deepseek-harness` 约定：组件与样式模块同基础名成对出现，如 `ServerConsole.tsx` + `ServerConsole.module.css`、`InstanceCard.tsx` + `InstanceCard.module.css`、`SnapshotDrawer.tsx` + `SnapshotDrawer.module.css`。
*   **`-`（连字符 `kebab-case`，包名、目录与纯 TS 逻辑模块）**：
    - 包名与目录名统一小写 `kebab-case`：如 `native-process/`、`ui-console/`、`local-web/`；
    - 手写服务、状态存储、工具函数、脚本：如 `instance-service.ts`、`log-stream.ts`、`presentation-policy.ts`、`check-workspace.mjs`。
*   **`_`（下划线，测试夹具、静态素材、原生桥接与外部协议字段）**：
    - 结构化测试夹具：`crash_oom.fixture.log`、`invalid_pack.fixture.json`；
    - 同类静态素材：`server_empty_state.svg`；
    - 原生/平台桥接文件与外部 API 既定字段（如 `server_id`、`max_memory_mb` 不得擅自改为驼峰）。
*   **`.`（点号，文件角色、语言与扩展名）**：
    - 角色后缀：`.module.css`、`.test.ts`、`.test.tsx`、`.d.ts`、`.patch.yml`、`.config.ts`；
    - 双语文档与多端配置：`README.md`、`README.zh.md`、`README.i18n.yaml`、`tsconfig.host.json`、`tsconfig.client.json`。
*   **基础名控制**：短、准确、有语义，普通手写文件基础名建议不超过 30 个字符；禁止 `Helper.ts`、`Data.ts`、`Temp2.ts` 等含糊命名。React Hook 按社区约定使用 `useInstances.ts`。

## 2. 模块级详细中文注释规范（强制）
注释同时服务于**后续接手的 AI Agent** 和 **人类开发者**：
1. **文件头注释**：每个 `.ts` / `.tsx` / `.mjs` / `.css` 文件顶部必须有简洁中文文件头，写明：本文件职责、所属分组/运行环境（Host 或 Client）、关键上下游依赖。
2. **模块与逻辑块内详细中文注释**：
   - 注释不能只堆在文件开头！在每个函数、类、Cordis `apply()` 装配块、状态机分支、安全校验块和关键步骤处，必须用清晰的中文写明：**这一块是什么功能、写了什么逻辑、为什么这样实现（如跨平台坑点、回滚顺序、边界条件）**。
   - React 组件内，每个主要 UI 区块（顶栏、实例列表、控制台流、快照抽屉、空态/错误态）上方必须有块级中文注释说明该区块用途与数据来源。
3. **高信噪比原则**：禁止写 `count++ // 计数加一` 这类无意义语法翻译；代码行为变更时必须同步更新对应中文注释，禁止注释与实现脱节。

## 3. 小文件上限与代码留白
*   **文件行数软/硬上限**：
    - `*.tsx`：超过 250 行评估拆分，硬上限 400 行；
    - `*.ts` / `*.mjs`：超过 300 行评估拆分，硬上限 500 行；
    - `*.module.css`：超过 250 行评估拆分，硬上限 400 行。
    - 严禁用 `part1.ts` 等无语义方式拆文件，必须按职责拆分。
*   **逻辑块留白**：函数、类、类型组、Hook、核心逻辑段、TSX 主要区块之间留 **1 个空行**；同一逻辑块内紧密语句不乱空行；禁止连续空两行及以上。
