# AI Game Server 架构设计文档

> **定位**：一套全平台统一（Windows 家用电脑 / Windows Server / Linux / Ubuntu 云服务器）的**独立游戏开服运维软件**，自带 Web 控制面板，并原生暴露 **标准 MCP + 通用 Skill**，让 **Codex、DSH（大肥鱼）、Antigravity、Claude Code、Cursor** 等任意 AI Agent 都能即插即用、安全接管游戏服务器的部署与维护。

---

## 1. 核心设计原则

1. **一套程序，全平台统一**：Windows、Windows Server、Linux/Ubuntu 运行完全相同的后台服务与 Web 面板，绝不维护两套前端 UI。
2. **AI 与运行态彻底解耦**：断网、不接 AI、或外部 Agent 关闭时，软件自身的开服、进程守护、崩溃自启、定时备份与失败回滚仍 100% 独立运行。
3. **通用底座 + 游戏模板包（Game Pack）**：核心引擎不写死任何具体游戏；先落地 Minecraft（Java 版），后续通过声明式游戏包无缝扩展 Steam 游戏（幻兽帕鲁、泰拉瑞亚、CS2、饥荒等）。
4. **安全与省 Token 优先**：
   - 7×24 监控由确定性 Watchdog 代码完成（0 Token 消耗）；
   - 日志经清洗脱敏与堆栈提取后再交给 AI；
   - 所有变更操作强制“先快照、再修改、后健康检查、失败自动回滚”；
   - MCP 工具按 `L0 / L1 / L2` 三级权限硬拦截，不靠 Prompt 祈祷。

---

## 2. 系统总体架构（Cordis 万物皆插件 + `packages/*/*` 多包分组）

本仓库精简移植 `E:\lfaa` 的 `@deepseek-ai/cordis` 4.1 + `vendor/loader` 插件底座，按领域拆分为 `packages/<group>/<package>`，由 `packages/bundle/*` 按运行形态装配：

```text
┌──────────────────────────────────────────────────────────────────────┐
│                         入口层 (apps/*)                              │
│  ├─ apps/cli  : 命令行启动器（支持 local-web / cloud-headless / mcp）  │
│  └─ apps/web  : Web 前端入口（装配 packages/ui/* + packages/client/*） │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ 装配 packages/bundle/*
┌──────────────────────────────────▼───────────────────────────────────┐
│                对外协议与宿主插件 (packages/api/* & host/*)            │
│  • packages/host/web-server : 静态托管 + HTTP/WS 宿主（默认127.0.0.1） │
│  • packages/host/terminal   : 跨平台 PTY / 控制台流托管                │
│  • packages/api/gateway     : REST API + WS 实时控制台 + 密码/Token鉴权│
│  • packages/api/mcp         : 标准 MCP Server (L0/L1/L2 权限硬拦截)    │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ Cordis Context / inject
┌──────────────────────────────────▼───────────────────────────────────┐
│              核心与确定性运维插件 (packages/core/* & ops/*)            │
│  • packages/core/instance   : 实例注册表、生命周期状态机、路径沙箱      │
│  • packages/ops/watchdog    : 0-Token 崩溃检测、退避重启与熔断         │
│  • packages/ops/snapshot    : 变更前强制快照、校验与失败自动回滚        │
│  • packages/ops/log-analyzer: GBK/UTF-8 转码、脱敏与崩溃堆栈摘要       │
└──────────────────────────────────┬───────────────────────────────────┘
                                   │ Cordis Service 扩展点
┌──────────────────────────────────▼───────────────────────────────────┐
│            跨平台运行时与游戏包插件 (packages/runtime/* & game/*)      │
│  • packages/runtime/native-process : Win/Linux 原生进程与进程树托管    │
│  • packages/runtime/java-manager   : Adoptium JDK 自动检测与版本匹配   │
│  • packages/runtime/steamcmd       : SteamCMD 自动化（Phase 3）        │
│  • packages/runtime/docker         : Linux 云端容器模式（Phase 4）     │
│  • packages/game/minecraft         : Paper/Fabric/Forge 游戏模板插件   │
│  • packages/game/steam-pack        : 幻兽帕鲁/泰拉瑞亚等模板（Phase 3）│
└──────────────────────────────────────────────────────────────────────┘
```

---

## 3. 跨平台与网络部署方案

### 3.1 Windows / Linux 统一运行形态

| 运行环境 | 运行形态 | 访问方式 | 底层进程托管 |
| :--- | :--- | :--- | :--- |
| **家用 Windows 电脑（第一阶段重点）** | 一键启动后台服务（后续加系统托盘图标） | 浏览器访问 `http://127.0.0.1:24444` | `NativeProcessAdapter`（stdin 优雅停服 + 进程树清理 + GBK/UTF-8 转码） |
| **Windows Server** | Windows Service 常驻后台 | `http://IP:24444` 或域名 HTTPS 反代 | 同上 + 防火墙端口放行检测 |
| **Linux / Ubuntu 云服务器** | `systemd` 服务 或 `Docker Compose` | `http://IP:24444` 或 Caddy/Nginx 域名 HTTPS | `NativeProcessAdapter`（POSIX 信号）或 `DockerRuntimeAdapter` |

### 3.2 域名与联机网络划分（避免混淆）

1. **管理面板 & 远程 MCP（HTTP/WS）**：
   - 云服务器：通过 Nginx / Caddy 反代绑定域名（如 `https://panel.example.com`），启用 TLS 加密与 Token 鉴权。
   - 本地电脑：默认 `127.0.0.1` 仅本机访问，安全无暴露风险。
2. **玩家连接游戏服（TCP / UDP）**：
   - **云服务器（有公网 IP）**：配置 DNS `A` 记录指向服务器公网 IP；Minecraft 额外支持 `SRV` 记录隐藏端口号（如直接输入 `mc.example.com` 进服）；Steam 游戏多为 UDP，直连 `域名:端口`。
   - **家用电脑本地开服（无公网 IP）**：局域网玩家直接连内网 IP；外网联机通过可选的**内网穿透模块**（托管 `frpc` / SakuraFrp / Playit.gg 配置）生成公网联机地址。

---

## 4. MCP 工具分级与安全护栏

所有暴露给 AI Agent 的 MCP Tool 必须归属以下三个安全级别之一（在代码层强校验）：

| 级别 | 权限说明 | 典型工具示例 | 执行策略 |
| :--- | :--- | :--- | :--- |
| **L0 只读** | 不改变服务器状态 | `list_instances`、`get_instance_status`、`get_log_summary`、`analyze_crash`、`search_modrinth` | 默认直接放行 |
| **L1 可逆运维** | 改变配置/运行态，但可自动回滚 | `create_instance`、`start_instance`、`stop_instance`、`restart_instance`、`update_config`、`install_plugin`、`rollback_snapshot` | 变更前强制快照 + 写入审计日志 |
| **L2 高危破坏** | 不可逆或高风险操作 | `delete_instance`、`delete_world`、`exec_host_command`、`expose_public_network` | 默认拒绝或强制人工在 Web 面板确认 |

### 自动回滚与防死循环熔断规则
*   AI 修改配置文件或增删插件/Mod 前，`Snapshot Engine` 自动备份配置文件与插件清单。
*   重启后 `Watchdog` 在健康检查窗口（默认 60s）内监控启动日志与进程存活。
*   若启动失败或连续崩溃达到阈值（默认 3 次），立即熔断停止重启，自动回滚到变更前快照，并生成结构化故障摘要供人类或 AI 排查。

---

## 5. GitHub 成熟开源技术复用与参考清单

坚持“不重复造轮子”，各模块明确复用或借鉴以下开源项目（均注意开源协议兼容，本项目采用 MIT）：

| 模块 | 参考 / 复用开源项目 | 复用方式 |
| :--- | :--- | :--- |
| 跨平台进程与编码处理 | [MCSManager/MCSManager](https://github.com/MCSManager/MCSManager) | 借鉴其 Win/Linux 进程树终止、控制台字符编码适配思路；后期可做可选 Adapter |
| 多游戏声明式模板 | [pelican-eggs/minecraft](https://github.com/pelican-eggs/minecraft) & [pelican-eggs/games-steamcmd](https://github.com/pelican-eggs/games-steamcmd) | 借鉴并兼容其游戏定义结构（安装指令、启动参数、配置文件路径、停服指令、端口定义） |
| Linux 容器化开服 | [itzg/docker-minecraft-server](https://github.com/itzg/docker-minecraft-server) | 云端 Docker 模式直接复用其环境变量与健康检查理念 |
| 日志清洗与性能剖析 | [aternosorg/mclogs](https://github.com/aternosorg/mclogs) & [lucko/spark](https://github.com/lucko/spark) | 移植日志脱敏与报错堆栈提取规则；推荐服务端内置 Spark 供 AI 读取性能瓶颈 |
| 核心/运行环境官方 API | PaperMC Fill API / Adoptium API / Modrinth API / Hangar API / SteamCMD | 直接对接官方 API 实现零手动配置下载与版本匹配 |
| Agent 技能与 MCP 生态 | Model Context Protocol SDK (`@modelcontextprotocol/sdk`) & `libtv-skills` 风格 | 标准 MCP 协议 + 独立 `SKILL.md` 适配 Codex / DSH / Antigravity / Cursor |

---

## 6. 分阶段落地路线（先本地跑通，再上云与扩 Steam）

### Phase 1：本地开服 + Web 面板跑通（当前阶段）
*   完成 `packages/core` 通用内核（实例管理、Win/Linux 进程托管、日志流、快照回滚、Watchdog）。
*   完成第一个 Game Pack：`minecraft-paper`（自动检测/下载对应 JDK、一键拉取 Paper 核心、自动同意 EULA、修改 `server.properties`）。
*   完成 `packages/server` + `packages/web`：在本地 Windows 电脑启动后，通过浏览器 `http://127.0.0.1:24444` 完成一键创建、启动、实时控制台交互、停止、改配置与快照回滚测试。

### Phase 2：原生 MCP + 通用 Skill 接入 AI Agent
*   完成 `packages/mcp-server`（支持 `stdio` 与 `Streamable HTTP` + Bearer Token）。
*   完善 `skills/game-server-ops/SKILL.md`（MC 崩溃排查、JVM 调优、安全变更 SOP）。
*   实测接入 **Codex / DSH（大肥鱼）/ Antigravity**，实现对话一键开服、崩溃诊断与自动修复。

### Phase 3：Steam 游戏扩展（Game Pack 横向复制）
*   接入 `SteamCMD` 运行时适配器。
*   新增首批 Steam 游戏模板包（如 Palworld 幻兽帕鲁、Terraria 泰拉瑞亚）。

### Phase 4：云服务器一键部署与公网适配
*   Linux / Ubuntu 一键安装脚本（`systemd` + `Docker Compose`）与 Caddy HTTPS 反代模板。
*   Windows Server 服务注册脚本与防火墙放行指引。
*   DNS / SRV 联机指引与可选内网穿透（FRP）模块。
