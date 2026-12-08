/**
 * MCP 权限分级拦截与审计护栏（packages/api/mcp/src/guard.ts）
 * 职责：落实规则 03 的 L0 / L1 / L2 三级权限硬拦截、Zod 严格参数校验、
 *       统一结构化错误包装以及 L1/L2 操作审计日志落盘。
 * 运行环境：Host / Node.js 22+。
 */

import type { Context } from "@deepseek-ai/cordis";
import "@ai-game-server/core-control-store";
import { ZodError, type ZodTypeAny, type z } from "zod";

/**
 * MCP 工具风险分级枚举：
 * - L0：只读查询，默认直接放行；
 * - L1：可逆运维变更，强制记录审计日志（涉及文件修改前须自动快照）；
 * - L2：高危破坏操作，代码层默认硬拒绝，禁止 AI 单方面静默执行。
 */
export type McpRiskLevel = "L0" | "L1" | "L2";

/**
 * 规则 03 规定的统一结构化失败响应体。
 */
export interface McpStructuredError {
  code: string;
  message: string;
  recoverable: boolean;
  suggestedAction: string;
}

/**
 * MCP 审计日志条目。
 */
export interface McpAuditEntry {
  timestamp: string;
  toolName: string;
  riskLevel: McpRiskLevel;
  outcome: "allowed" | "denied" | "error";
  instanceId?: string;
  summary: string;
}

/**
 * 单条受控 MCP 工具注册定义。
 */
export interface GuardedToolDefinition<TSchema extends ZodTypeAny = ZodTypeAny> {
  name: string;
  riskLevel: McpRiskLevel;
  description: string;
  inputSchema: TSchema;
  handler: (args: z.infer<TSchema>) => Promise<unknown>;
}

/**
 * 统一的工具调用结果（成功返回 data，失败返回结构化 error）。
 */
export type GuardedToolResult =
  | { ok: true; riskLevel: McpRiskLevel; data: unknown }
  | { ok: false; riskLevel: McpRiskLevel; error: McpStructuredError };

/**
 * 工具调用上下文选项（L2 默认关闭，除非显式通过人工确认令牌放行）。
 */
export interface GuardedCallOptions {
  allowHighRisk?: boolean;
}

/**
 * 将未知异常规整为规则 03 约定的统一结构化错误对象。
 */
export function normalizeMcpError(err: unknown): McpStructuredError {
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
    return {
      code: "INVALID_ARGUMENTS",
      message: `参数校验失败：${details}`,
      recoverable: true,
      suggestedAction: "请对照该 MCP 工具的入参 Schema 修正参数后重试。",
    };
  }

  if (err && typeof err === "object" && "code" in err && "message" in err) {
    const candidate = err as Partial<McpStructuredError>;
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      return {
        code: candidate.code,
        message: candidate.message,
        recoverable: typeof candidate.recoverable === "boolean" ? candidate.recoverable : true,
        suggestedAction:
          typeof candidate.suggestedAction === "string"
            ? candidate.suggestedAction
            : "请检查实例状态与日志摘要后再决定下一步动作。",
      };
    }
  }

  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("找不到实例")) {
    return {
      code: "INSTANCE_NOT_FOUND",
      message,
      recoverable: true,
      suggestedAction: "请先调用 list_instances 确认已存在的实例 ID。",
    };
  }

  return {
    code: "TOOL_EXECUTION_FAILED",
    message,
    recoverable: true,
    suggestedAction: "请查看实例日志摘要（get_log_summary）或崩溃分析（analyze_crash）定位原因。",
  };
}

/**
 * 执行受控 MCP 工具：按 L0/L1/L2 硬拦截 -> Zod 校验 -> 执行 -> 写审计日志的统一管线运行。
 */
export async function executeGuardedTool(
  ctx: Context,
  tool: GuardedToolDefinition,
  rawArgs: unknown,
  auditBuffer: McpAuditEntry[],
  options: GuardedCallOptions = {},
): Promise<GuardedToolResult> {
  const recordAudit = (outcome: McpAuditEntry["outcome"], summary: string, instanceId?: string) => {
    const entry: McpAuditEntry = {
      timestamp: new Date().toISOString(),
      toolName: tool.name,
      riskLevel: tool.riskLevel,
      outcome,
      instanceId,
      summary,
    };
    auditBuffer.push(entry);
    if (auditBuffer.length > 200) auditBuffer.splice(0, auditBuffer.length - 200);

    // L1/L2 操作与拒绝事件同步写入 controlStore 审计流，便于面板与日志追溯。
    if (tool.riskLevel !== "L0" || outcome !== "allowed") {
      ctx.get("controlStore")?.appendLog({
        instanceId: instanceId ?? "_mcp_audit",
        source: "mcp",
        level: outcome === "allowed" ? "info" : "warn",
        line: `[MCP ${tool.riskLevel} ${outcome.toUpperCase()}] ${tool.name}: ${summary}`,
      });
    }
  };

  // 1) L2 高危破坏操作在代码层硬拦截，严禁 AI 静默执行。
  if (tool.riskLevel === "L2" && options.allowHighRisk !== true) {
    const error: McpStructuredError = {
      code: "HIGH_RISK_CONFIRMATION_REQUIRED",
      message: `已拦截 L2 高危工具 "${tool.name}"：高危破坏操作禁止由 AI 单方面静默执行。`,
      recoverable: false,
      suggestedAction: "请向用户说明风险并引导用户在 Web 管理面板手动确认执行。",
    };
    recordAudit("denied", error.message);
    return { ok: false, riskLevel: tool.riskLevel, error };
  }

  // 2) 使用 Zod 严格校验外部入参。
  let parsedArgs: Record<string, unknown>;
  try {
    parsedArgs = tool.inputSchema.parse(rawArgs ?? {}) as Record<string, unknown>;
  } catch (err) {
    const error = normalizeMcpError(err);
    recordAudit("error", error.message);
    return { ok: false, riskLevel: tool.riskLevel, error };
  }

  const instanceId = typeof parsedArgs.instanceId === "string" ? parsedArgs.instanceId : undefined;

  // 3) 执行业务处理器并捕获规整全部异常。
  try {
    const data = await tool.handler(parsedArgs);
    recordAudit("allowed", "执行成功", instanceId);
    return { ok: true, riskLevel: tool.riskLevel, data };
  } catch (err) {
    const error = normalizeMcpError(err);
    recordAudit("error", `${error.code}: ${error.message}`, instanceId);
    return { ok: false, riskLevel: tool.riskLevel, error };
  }
}
