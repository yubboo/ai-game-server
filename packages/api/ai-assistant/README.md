# @ai-game-server/api-ai-assistant

Built-in OpenAI-compatible AI Ops Assistant Cordis plugin (`ctx.aiAssistant`) for AI Game Server.

## Capabilities

- Connects to any OpenAI-compatible `/chat/completions` provider (DeepSeek, OpenAI, DashScope, SiliconFlow, Ollama, custom gateways).
- Persists model settings locally under `<dataRoot>/ai-config.json` and masks API keys before returning configuration to the Web UI.
- Executes Function Calling tool loops exclusively through `ctx.mcp.callTool(...)`, inheriting all `L0 / L1 / L2` safety guardrails, pre-change snapshots, Watchdog protection, and audit logs.
