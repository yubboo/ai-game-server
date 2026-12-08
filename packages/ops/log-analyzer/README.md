# @ai-game-server/ops-log-analyzer

Deterministic log sanitization, stack-trace extraction, token-saving log summarization, and crash root-cause diagnosis plugin (`ctx.logAnalyzer`) for AI Game Server.

## Capabilities

- Strips ANSI escape sequences and redacts secrets, IPv4 addresses (preserving loopback), and OS user home paths.
- Aggregates repetitive warnings/errors and extracts Java/generic stack traces into a compact digest before sending context to AI agents.
- Diagnoses common server crashes (`oom`, `port_in_use`, `eula_not_accepted`, `java_version_mismatch`, `plugin_or_mod_error`, `corrupted_world_or_config`) with actionable recovery steps.
