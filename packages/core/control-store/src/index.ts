/**
 * @ai-game-server/core-control-store 审批任务、审计日志与事件广播服务（packages/core/control-store/src/index.ts）
 * 职责：统一管理本机节点元数据、工具目录、审批任务队列、结构化审计事件、实时日志环形缓冲区，
 *       并提供进程内事件订阅总线供 Web 宿主向前端 SSE 实时推送状态变更。
 * 运行环境：Host / Node.js 22+（零 Web / AI 外部框架依赖）。
 */

import { randomUUID } from "node:crypto";
import os from "node:os";
import { type Context, Service } from "@deepseek-ai/cordis";
import type {
  AuditEvent,
  ControlTask,
  LogEntry,
  NodeRecord,
  TaskSource,
  TaskStatus,
  ToolDescriptor,
  ToolRiskLevel,
} from "@ai-game-server/core-contracts";

// 向 Cordis 全局 Context 注册 `ctx.controlStore` 服务类型，便于 Web 宿主与插件强类型调用。
declare module "@deepseek-ai/cordis" {
  interface Context {
    controlStore: ControlStoreService;
  }
}

/** 实时事件推送载体（供 SSE 下发至控制中心）。 */
export interface ControlStreamEvent {
  type: "task.updated" | "audit.created" | "log.appended";
  payload: unknown;
}

type EventListener = (event: ControlStreamEvent) => void;

const MAX_TASKS = 200;
const MAX_AUDITS = 300;
const MAX_LOGS = 600;

/** 本机默认暴露的 12 个受控 Minecraft 运维工具清单（只读直接执行，变更类强制审批）。 */
export const DEFAULT_LOCAL_TOOLS: ToolDescriptor[] = [
  { name: "minecraft.cores.list", description: "列出支持与规划中的 Minecraft 服务端核心", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.versions.list", description: "查询指定核心可用的官方游戏版本列表", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.env.check", description: "检查本机 Java 版本是否满足目标核心要求", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.instances.list", description: "列出沙箱目录中的所有 Minecraft 实例", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.instance.health", description: "检查实例进程与 TCP 端口存活状态", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.logs.tail", description: "读取实例最新控制台运行日志", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.files.read", description: "只读查看实例沙箱内配置文件", riskLevel: "read", requiresApproval: false },
  { name: "minecraft.instance.create", description: "校验哈希并创建新的 Minecraft 实例（需同意 EULA）", riskLevel: "medium", requiresApproval: true },
  { name: "minecraft.instance.start", description: "启动指定 Minecraft 实例", riskLevel: "low", requiresApproval: true },
  { name: "minecraft.instance.stop", description: "优雅停止运行中的 Minecraft 实例", riskLevel: "low", requiresApproval: true },
  { name: "minecraft.files.write", description: "备份并修改实例沙箱内允许的配置文件", riskLevel: "medium", requiresApproval: true },
  { name: "minecraft.command.send", description: "向运行中的实例控制台发送单行服务端指令", riskLevel: "high", requiresApproval: true },
];

/**
 * 统一控制状态存储服务（挂载于 Cordis `ctx.controlStore`）。
 */
export class ControlStoreService extends Service {
  private readonly node: NodeRecord;
  private readonly tasks: ControlTask[] = [];
  private readonly audits: AuditEvent[] = [];
  private readonly logs: LogEntry[] = [];
  private readonly listeners = new Set<EventListener>();

  constructor(ctx: Context) {
    super(ctx, "controlStore");
    const now = new Date().toISOString();
    this.node = {
      id: "local-node",
      name: `${os.hostname()}（本机）`,
      platform: `${process.platform}/${process.arch}`,
      version: "0.0.4",
      registeredAt: now,
      lastSeenAt: now,
      online: true,
      tools: DEFAULT_LOCAL_TOOLS,
    };
  }

  /** 按名称查找已注册的工具描述。 */
  getTool(toolName: string): ToolDescriptor | undefined {
    return this.node.tools.find((tool) => tool.name === toolName);
  }

  /** 返回当前在线宿主机节点列表，并刷新心跳时间。 */
  listNodes(): NodeRecord[] {
    this.node.lastSeenAt = new Date().toISOString();
    return [{ ...this.node, tools: [...this.node.tools] }];
  }

  /** 按时间倒序返回任务与审批记录。 */
  listTasks(): ControlTask[] {
    return this.tasks.map((item) => ({ ...item }));
  }

  /** 按 ID 查询单个任务记录。 */
  getTask(taskId: string): ControlTask | undefined {
    const found = this.tasks.find((item) => item.id === taskId);
    return found ? { ...found } : undefined;
  }

  /** 创建一条新任务并广播 `task.updated` 事件。 */
  createTask(input: {
    nodeId: string;
    toolName: string;
    input: unknown;
    source: TaskSource;
    status: TaskStatus;
    riskLevel: ToolRiskLevel;
    requiresApproval: boolean;
  }): ControlTask {
    const now = new Date().toISOString();
    const task: ControlTask = {
      id: `task_${randomUUID().slice(0, 8)}`,
      nodeId: input.nodeId,
      toolName: input.toolName,
      input: input.input,
      source: input.source,
      status: input.status,
      riskLevel: input.riskLevel,
      requiresApproval: input.requiresApproval,
      createdAt: now,
      updatedAt: now,
    };
    this.tasks.unshift(task);
    if (this.tasks.length > MAX_TASKS) {
      this.tasks.length = MAX_TASKS;
    }
    this.emit({ type: "task.updated", payload: { ...task } });
    return { ...task };
  }

  /** 更新任务状态、执行结果或错误信息，并广播 `task.updated` 事件。 */
  updateTask(
    taskId: string,
    patch: Partial<Pick<ControlTask, "status" | "result" | "error">>,
  ): ControlTask | undefined {
    const target = this.tasks.find((item) => item.id === taskId);
    if (!target) return undefined;
    if (patch.status !== undefined) target.status = patch.status;
    if (patch.result !== undefined) target.result = patch.result;
    if (patch.error !== undefined) target.error = patch.error;
    target.updatedAt = new Date().toISOString();
    this.emit({ type: "task.updated", payload: { ...target } });
    return { ...target };
  }

  /** 写入一条结构化审计记录并广播 `audit.created` 事件。 */
  recordAudit(input: {
    kind: string;
    message: string;
    nodeId?: string;
    taskId?: string;
    metadata?: Record<string, unknown>;
  }): AuditEvent {
    const event: AuditEvent = {
      id: `evt_${randomUUID().slice(0, 8)}`,
      at: new Date().toISOString(),
      kind: input.kind,
      message: input.message,
      nodeId: input.nodeId,
      taskId: input.taskId,
      metadata: input.metadata,
    };
    this.audits.unshift(event);
    if (this.audits.length > MAX_AUDITS) {
      this.audits.length = MAX_AUDITS;
    }
    this.emit({ type: "audit.created", payload: { ...event } });
    return { ...event };
  }

  /** 返回最近的审计事件列表。 */
  listAudits(): AuditEvent[] {
    return this.audits.map((item) => ({ ...item }));
  }

  /** 追加一条控制台运行日志并广播 `log.appended` 事件。 */
  appendLog(input: {
    nodeId?: string;
    source?: string;
    instanceId?: string;
    level: "info" | "warn" | "error";
    line: string;
  }): LogEntry {
    const entry: LogEntry = {
      id: `log_${randomUUID().slice(0, 8)}`,
      at: new Date().toISOString(),
      nodeId: input.nodeId ?? this.node.id,
      source: input.source ?? "minecraft",
      instanceId: input.instanceId,
      level: input.level,
      line: input.line,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
    this.emit({ type: "log.appended", payload: { ...entry } });
    return { ...entry };
  }

  /** 返回最近 N 条控制台日志（按时间正序）。 */
  listLogs(limit = 160): LogEntry[] {
    const clamped = Math.max(1, Math.min(limit, MAX_LOGS));
    return this.logs.slice(-clamped).map((item) => ({ ...item }));
  }

  /** 订阅实时状态变更事件，返回取消订阅函数。 */
  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: ControlStreamEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // 单个订阅者异常不影响其他监听者或核心业务执行。
      }
    }
  }
}

/**
 * Cordis 插件默认导出入口：在当前 Context 上挂载 `ctx.controlStore` 服务。
 */
export function controlStorePlugin(ctx: Context): void {
  new ControlStoreService(ctx);
}

export default controlStorePlugin;
