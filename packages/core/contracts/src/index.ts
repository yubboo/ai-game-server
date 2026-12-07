/**
 * @ai-game-server/core-contracts 共享领域契约类型（packages/core/contracts/src/index.ts）
 * 职责：集中定义工具描述、宿主机节点、Minecraft 核心与实例、审批任务、审计事件与控制台日志等纯类型契约，
 *       零外部 Web/AI 依赖，供内核、游戏插件、Web 宿主与前端控制中心共同引用。
 * 运行环境：通用 TypeScript（Host + Client 类型安全共享）。
 */

import type { Context, Plugin } from "@deepseek-ai/cordis";

/** 工具风险等级：read 只读直接放行；low/medium/high 按策略进入人工审批。 */
export type ToolRiskLevel = "read" | "low" | "medium" | "high";

/** 单个可调用工具的元数据描述（同时供 Web 面板与 MCP 协议暴露）。 */
export interface ToolDescriptor {
  name: string;
  description: string;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
}

/** 任务状态机枚举：覆盖审批等待、执行中与终态。 */
export type TaskStatus =
  | "pending-approval"
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "rejected"
  | "cancelled"
  | "timed-out";

/** 任务触发来源：手动面板操作、MCP/AI 调用或系统自动任务。 */
export type TaskSource = "manual" | "mcp" | "system";

/** 审批与任务执行记录（人类操作与 AI/MCP 调用统一落账）。 */
export interface ControlTask {
  id: string;
  nodeId: string;
  toolName: string;
  input: unknown;
  source: TaskSource;
  status: TaskStatus;
  riskLevel: ToolRiskLevel;
  requiresApproval: boolean;
  createdAt: string;
  updatedAt: string;
  result?: unknown;
  error?: string;
}

/** 受管宿主机节点信息（本机单节点或未来多节点扩展）。 */
export interface NodeRecord {
  id: string;
  name: string;
  platform: string;
  version: string;
  registeredAt: string;
  lastSeenAt: string;
  online: boolean;
  tools: ToolDescriptor[];
}

/** 结构化审计事件记录。 */
export interface AuditEvent {
  id: string;
  at: string;
  kind: string;
  message: string;
  taskId?: string;
  nodeId?: string;
  metadata?: Record<string, unknown>;
}

/** 统一控制台日志条目（供实时终端与日志筛选使用）。 */
export interface LogEntry {
  id: string;
  at: string;
  nodeId: string;
  source: string;
  instanceId?: string;
  level: "info" | "warn" | "error";
  line: string;
}

/** 工具执行统一响应结构（与前端控制中心及 MCP 协议对齐）。 */
export interface ToolExecutionResponse {
  task: ControlTask;
  approvalRequired: boolean;
}

/** Minecraft 服务端核心分类（原版 / 插件端 / 模组端 / 混合端 / 群组端）。 */
export type MinecraftCoreCategory = "vanilla" | "plugin" | "modded" | "hybrid" | "proxy";

/** 服务端核心元信息，用于建服向导展示与版本选择。 */
export interface MinecraftCoreInfo {
  id: string;
  name: string;
  category: MinecraftCoreCategory;
  description: string;
  supportsPlugins: boolean;
  supportsMods: boolean;
  isProxy: boolean;
  implemented: boolean;
}

/** 单个 Minecraft 游戏实例的运行态与配置摘要。 */
export interface MinecraftInstanceSummary {
  instanceId: string;
  core: string;
  category: MinecraftCoreCategory;
  minecraftVersion: string;
  port: number;
  minRamMb: number;
  maxRamMb: number;
  eulaAccepted: true;
  state: "created" | "running" | "stopped" | "failed";
  createdAt: string;
  minimumJava: number;
  build: string | number;
}

/**
 * Cordis 占位插件默认导出：满足工作区门禁对 Host 包 `export default` 的统一约束。
 */
const contractsPlugin: Plugin.Object = {
  name: "core-contracts",
  apply(_ctx: Context) {
    // 纯类型契约包，无需运行时副作用。
  },
};

export default contractsPlugin;
