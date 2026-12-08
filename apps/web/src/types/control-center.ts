import type { MinecraftCoreCategory } from "@ai-game-server/core-contracts";

export type ThemeMode = "dark" | "system" | "light";

export type ResolvedTheme = "dark" | "light";

export type RailView = "overview" | "console" | "approvals" | "mcp" | "assistant";

export type ApprovalsSection = "pending" | "tasks" | "audit";

export type McpSection = "patch" | "nodes" | "cores" | "token";

export type CategoryFilter = "all" | MinecraftCoreCategory;

export type LogLevelFilter = "all" | "info" | "warn" | "error";

export interface McpConfigReply {
  mcpUrl: string;
  transport: string;
  authHeader: string;
  dshPatchYaml: string;
}

export const CATEGORY_LABELS: Record<MinecraftCoreCategory, string> = {
  vanilla: "原版端",
  plugin: "插件端",
  modded: "模组端",
  hybrid: "混合端",
  proxy: "群组端",
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  "pending-approval": "等待审批",
  queued: "排队中",
  running: "执行中",
  succeeded: "已完成",
  failed: "失败",
  rejected: "已拒绝",
  cancelled: "已取消",
  "timed-out": "已超时",
};

export const INSTANCE_STATE_LABELS: Record<string, string> = {
  running: "运行中",
  stopped: "已停止",
  created: "已创建",
  failed: "异常",
};
