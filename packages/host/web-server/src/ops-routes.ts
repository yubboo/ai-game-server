/**
 * 运维扩展 REST API 路由模块（packages/host/web-server/src/ops-routes.ts）
 * 职责：为本机 Java 探测匹配（ctx.javaManager）与实例配置快照回滚（ctx.snapshot）提供独立 HTTP 路由，
 *       与 0.0.4 已有的 control api-router 无缝协同，避免单文件膨胀。
 * 运行环境：Host / Node.js 22+。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import "@ai-game-server/api-ai-assistant";
import "@ai-game-server/api-mcp";
import "@ai-game-server/core-sandbox";
import "@ai-game-server/game-minecraft";
import "@ai-game-server/ops-log-analyzer";
import "@ai-game-server/ops-snapshot";
import "@ai-game-server/ops-watchdog";
import "@ai-game-server/runtime-java-manager";

export type SendJsonFn = (res: ServerResponse, statusCode: number, payload: unknown) => void;

/**
 * 安全读取 JSON 请求体（限制 512KB）。
 */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += buf.byteLength;
    if (total > 512 * 1024) throw new Error("请求体超过 512KB 上限。");
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

/**
 * 处理 /api/java* 与 /api/instances/:id/snapshots* 运维路由。
 */
export async function handleOpsRoutes(
  ctx: Context,
  req: IncomingMessage,
  res: ServerResponse,
  reqUrl: URL,
  dataRoot: string,
  sendJson: SendJsonFn,
): Promise<boolean> {
  const method = req.method ?? "GET";
  const pathname = reqUrl.pathname;

  // -1) 内置 AI 运维助手配置、连通性测试与多轮 Tool Calling 对话接口。
  if (pathname === "/api/ai/config" && (method === "GET" || method === "PUT")) {
    const aiAssistant = ctx.get("aiAssistant");
    if (!aiAssistant) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "aiAssistant 服务未就绪。" });
      return true;
    }
    if (method === "GET") {
      const config = await aiAssistant.getPublicConfig();
      sendJson(res, 200, { config });
      return true;
    }
    const body = await readJsonBody(req);
    const config = await aiAssistant.updateConfig(body);
    sendJson(res, 200, { config });
    return true;
  }

  if (pathname === "/api/ai/test" && method === "POST") {
    const aiAssistant = ctx.get("aiAssistant");
    if (!aiAssistant) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "aiAssistant 服务未就绪。" });
      return true;
    }
    const result = await aiAssistant.testConnection();
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === "/api/ai/chat" && method === "POST") {
    const aiAssistant = ctx.get("aiAssistant");
    if (!aiAssistant) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "aiAssistant 服务未就绪。" });
      return true;
    }
    const body = await readJsonBody(req);
    const result = await aiAssistant.chat(body);
    sendJson(res, 200, result);
    return true;
  }

  // 0) MCP 工具清单与审计日志查询（只读，供 Web 面板展示 AI 接入与护栏状态）。
  if (pathname === "/api/mcp/tools" && method === "GET") {
    const mcp = ctx.get("mcp");
    if (!mcp) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "mcp 服务未就绪。" });
      return true;
    }
    sendJson(res, 200, { tools: mcp.listTools() });
    return true;
  }

  if (pathname === "/api/mcp/audit" && method === "GET") {
    const mcp = ctx.get("mcp");
    if (!mcp) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "mcp 服务未就绪。" });
      return true;
    }
    sendJson(res, 200, { logs: mcp.getAuditLogs() });
    return true;
  }

  // 1) 扫描本机已安装的 Java 运行时列表。
  if (pathname === "/api/java" && method === "GET") {
    const javaManager = ctx.get("javaManager");
    if (!javaManager) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "javaManager 服务未就绪。" });
      return true;
    }
    const runtimes = await javaManager.detectLocalJavas();
    sendJson(res, 200, { runtimes });
    return true;
  }

  // 2) 按指定 MC 版本匹配最佳本地 Java 或返回 Adoptium 官方下载地址。
  if (pathname === "/api/java/resolve" && method === "GET") {
    const javaManager = ctx.get("javaManager");
    if (!javaManager) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "javaManager 服务未就绪。" });
      return true;
    }
    const mcVersion = reqUrl.searchParams.get("mcVersion") ?? "1.21.4";
    const resolved = await javaManager.resolveForMinecraft(mcVersion);
    sendJson(res, 200, resolved);
    return true;
  }

  // 3) 全局与单实例 Watchdog 状态查询及手动解除熔断。
  if (pathname === "/api/watchdog" && method === "GET") {
    const watchdog = ctx.get("watchdog");
    if (!watchdog) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "watchdog 服务未就绪。" });
      return true;
    }
    sendJson(res, 200, { instances: watchdog.listStatuses() });
    return true;
  }

  const watchdogMatch = /^\/api\/instances\/([^/]+)\/watchdog(?:\/(reset))?$/.exec(pathname);
  if (watchdogMatch) {
    const watchdog = ctx.get("watchdog");
    if (!watchdog) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "watchdog 服务未就绪。" });
      return true;
    }
    const instanceId = decodeURIComponent(watchdogMatch[1]!);
    const action = watchdogMatch[2];
    if (method === "GET" && !action) {
      sendJson(res, 200, { watchdog: watchdog.getStatus(instanceId) });
      return true;
    }
    if (method === "POST" && action === "reset") {
      sendJson(res, 200, { watchdog: watchdog.resetCircuit(instanceId) });
      return true;
    }
    return false;
  }

  // 4) 日志脱敏摘要与 0-Token 确定性崩溃诊断（供 Web 面板与后续 MCP 复用）。
  const logOpsMatch = /^\/api\/instances\/([^/]+)\/(logs\/summary|crash-analysis)$/.exec(pathname);
  if (logOpsMatch && method === "GET") {
    const logAnalyzer = ctx.get("logAnalyzer");
    const minecraft = ctx.get("minecraft");
    if (!logAnalyzer || !minecraft) {
      sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "logAnalyzer 或 minecraft 服务未就绪。" });
      return true;
    }
    const instanceId = decodeURIComponent(logOpsMatch[1]!);
    const op = logOpsMatch[2]!;
    const rawLimit = Number(reqUrl.searchParams.get("lines") ?? "200");
    const limit = Number.isFinite(rawLimit) ? Math.max(20, Math.min(500, Math.floor(rawLimit))) : 200;
    const tail = await minecraft.runtime.tailLogs(instanceId, limit);
    if (op === "logs/summary") {
      sendJson(res, 200, {
        instanceId,
        source: tail.source,
        summary: logAnalyzer.summarizeLogs(tail.lines),
      });
      return true;
    }
    sendJson(res, 200, {
      instanceId,
      source: tail.source,
      report: logAnalyzer.analyzeCrash(tail.lines),
    });
    return true;
  }

  // 5) 实例快照列表、创建与一键回滚。
  const snapMatch = /^\/api\/instances\/([^/]+)\/snapshots(?:\/([^/]+)\/restore)?$/.exec(pathname);
  if (!snapMatch) return false;

  const snapSvc = ctx.get("snapshot");
  const sandbox = ctx.get("sandbox");
  if (!snapSvc || !sandbox) {
    sendJson(res, 503, { code: "SERVICE_UNAVAILABLE", message: "snapshot 或 sandbox 服务未就绪。" });
    return true;
  }

  const instanceId = decodeURIComponent(snapMatch[1]!);
  const snapId = snapMatch[2] ? decodeURIComponent(snapMatch[2]) : undefined;
  const instanceDir = sandbox.resolveInside(path.join(dataRoot, "instances"), instanceId);

  if (method === "GET" && !snapId) {
    const snapshots = await snapSvc.listSnapshots(instanceId);
    sendJson(res, 200, { snapshots });
    return true;
  }

  if (method === "POST" && !snapId) {
    const body = await readJsonBody(req);
    const includes = Array.isArray(body.includes)
      ? body.includes.filter((item): item is string => typeof item === "string")
      : ["server.properties", "bukkit.yml", "spigot.yml", "eula.txt", "config"];
    const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : "手动创建快照";
    const snapshot = await snapSvc.createSnapshot({ instanceId, instanceDir, includes, reason });
    sendJson(res, 201, { snapshot });
    return true;
  }

  if (method === "POST" && snapId) {
    const restored = await snapSvc.restoreSnapshot({ instanceId, instanceDir, snapshotId: snapId });
    sendJson(res, 200, restored);
    return true;
  }

  return false;
}
