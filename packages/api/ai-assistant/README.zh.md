# @ai-game-server/api-ai-assistant

AI Game Server 内置 AI 运维助手 Cordis 插件（挂载于 `ctx.aiAssistant`），让普通用户在 Web 面板内直接填写 OpenAI 兼容模型配置即可对话开服与排障。

## 核心能力

- 兼容任意 OpenAI `/chat/completions` 接口（DeepSeek、OpenAI、阿里云百炼、硅基流动、Ollama 及自建网关）。
- 配置持久化至本地 `<dataRoot>/ai-config.json`，API Key 仅保留服务端，向前端严格脱敏掩码展示。
- 所有 Function Calling 工具调用统一经由 `ctx.mcp.callTool(...)` 执行，100% 继承 `L0 / L1 / L2` 权限硬拦截、变更前自动快照、Watchdog 护栏与审计日志。
