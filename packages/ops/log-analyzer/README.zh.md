# @ai-game-server/ops-log-analyzer

AI Game Server 的确定性日志清洗脱敏、堆栈提取、省 Token 摘要与崩溃根因诊断插件（挂载于 `ctx.logAnalyzer`）。

## 核心能力

- 清理 ANSI 颜色控制符，自动脱敏凭据/密钥、非回环 IPv4 地址以及本机用户目录路径。
- 对重复报错与告警进行去重计数聚合，提取 Java / 通用异常堆栈，生成紧凑的故障摘要供 MCP 与 AI Agent 低成本消费。
- 内置确定性崩溃规则库（`oom`、`port_in_use`、`eula_not_accepted`、`java_version_mismatch`、`plugin_or_mod_error`、`corrupted_world_or_config`），输出结构化根因与修复建议。
