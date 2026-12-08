# @ai-game-server/ops-watchdog

Zero-token deterministic crash watchdog, exponential backoff restarter, circuit breaker, and automatic snapshot rollback plugin (`ctx.watchdog`) for AI Game Server.

## Capabilities

- Tracks crash timestamps in a sliding window and schedules exponential backoff restarts.
- Trips the circuit breaker after consecutive crash thresholds (default: 3 crashes within 5 minutes) to prevent infinite restart loops.
- Automatically rolls back to a registered pre-change snapshot via `ctx.snapshot` when a startup fails or the circuit trips after a config/plugin change, and attaches a structured crash diagnosis from `ctx.logAnalyzer`.
