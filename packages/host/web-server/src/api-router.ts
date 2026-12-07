/**
 * Web 宿主控制平面 REST & SSE 路由模块（packages/host/web-server/src/api-router.ts）
 * 职责：将 Cordis `ctx.controlStore` 与 `ctx.minecraft` 暴露为标准 HTTP/SSE 接口，
 *       提供节点状态、工具执行、审批流放行/拒绝、审计日志与 MCP 配置生成能力。
 * 运行环境：Host / Node.js 22+。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Context } from "@deepseek-ai/cordis";
import type { ToolExecutionResponse } from "@ai-game-server/core-contracts";
import "@ai-game-server/core-control-store";
import "@ai-game-server/game-minecraft";

export interface ApiRouterContext {
  ctx: Context;
  host: string;
  port: number;
  apiToken: string;
}

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) throw new Error("请求体超过 1MB 上限");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  const parsed = JSON.parse(text) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("请求体必须为 JSON 对象");
  }
  return parsed as Record<string, unknown>;
}

/** 校验 Bearer Token；本机回环地址若携带正确 Token 或查询参数 token 均放行。 */
function isAuthorized(req: IncomingMessage, reqUrl: URL, apiToken: string): boolean {
  const header = req.headers.authorization ?? "";
  if (header === `Bearer ${apiToken}`) return true;
  if (reqUrl.searchParams.get("token") === apiToken) return true;
  return false;
}

/** 根据工具名称分发至 `ctx.minecraft.runtime` 执行具体运维操作。 */
async function dispatchMinecraftTool(
  ctx: Context,
  toolName: string,
  rawInput: unknown,
): Promise<unknown> {
  const mc = ctx.get("minecraft")?.runtime;
  if (!mc) throw new Error("Minecraft 运行时插件尚未就绪");
  const input = (typeof rawInput === "object" && rawInput !== null ? rawInput : {}) as Record<string, unknown>;

  switch (toolName) {
    case "minecraft.cores.list":
      return mc.listCores(input.includePlanned !== false);
    case "minecraft.versions.list":
      return mc.listVersions(String(input.core ?? "paper"));
    case "minecraft.env.check":
      return mc.checkEnvironment(String(input.core ?? "paper"), String(input.minecraftVersion ?? "1.21.4"));
    case "minecraft.instances.list":
    case "minecraft.instance.list":
      return mc.listInstances();
    case "minecraft.instance.create":
      return mc.createInstance({
        instanceId: String(input.instanceId ?? ""),
        core: String(input.core ?? "paper"),
        minecraftVersion: String(input.minecraftVersion ?? "1.21.4"),
        port: Number(input.port ?? 25565),
        minRamMb: Number(input.minRamMb ?? 1024),
        maxRamMb: Number(input.maxRamMb ?? 2048),
        eulaAccepted: input.eulaAccepted === true ? true : (false as unknown as true),
      });
    case "minecraft.instance.start":
      return mc.startInstance(String(input.instanceId ?? ""));
    case "minecraft.instance.stop":
      return mc.stopInstance(String(input.instanceId ?? ""));
    case "minecraft.instance.health":
      return mc.checkHealth(String(input.instanceId ?? ""));
    case "minecraft.logs.tail":
      return mc.tailLogs(
        String(input.instanceId ?? ""),
        typeof input.lines === "number" ? input.lines : 100,
        typeof input.keyword === "string" ? input.keyword : undefined,
      );
    case "minecraft.files.read":
      return mc.readInstanceFile(String(input.instanceId ?? ""), String(input.relativePath ?? ""));
    case "minecraft.files.write":
      return mc.writeInstanceFile(
        String(input.instanceId ?? ""),
        String(input.relativePath ?? ""),
        String(input.content ?? ""),
      );
    case "minecraft.command.send":
      return mc.sendCommand(String(input.instanceId ?? ""), String(input.command ?? ""));
    default:
      throw new Error(`未知工具：${toolName}`);
  }
}

/** 构造供 DSH / Codex / Antigravity 接入的 MCP 配置摘要。 */
function buildMcpConfig(host: string, port: number) {
  const baseUrl = `http://${host}:${port}`;
  return {
    mcpUrl: `${baseUrl}/mcp`,
    transport: "streamable-http",
    authHeader: "Authorization: Bearer <AGS_API_TOKEN>",
    dshPatchYaml: [
      "# AI Game Server MCP 接入配置片段",
      "mcpServers:",
      "  ai-game-server:",
      "    transport: streamable-http",
      `    url: "${baseUrl}/mcp"`,
      "    headers:",
      '      Authorization: "Bearer <AGS_API_TOKEN>"',
    ].join("\n"),
  };
}

/**
 * 处理控制平面 `/api/*` 业务请求；若路径已处理返回 `true`，否则交回外层静态托管。
 */
export async function handleControlApi(
  req: IncomingMessage,
  res: ServerResponse,
  reqUrl: URL,
  apiCtx: ApiRouterContext,
): Promise<boolean> {
  const { ctx, host, port, apiToken } = apiCtx;
  const pathname = reqUrl.pathname;
  const method = req.method ?? "GET";
  const store = ctx.get("controlStore");

  // 本机回环免拷贝令牌引导接口：仅在 127.0.0.1 / localhost / ::1 监听时下发本机令牌。
  if (pathname === "/api/auth/bootstrap" && method === "GET") {
    const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
    if (!isLoopback) {
      sendJson(res, 403, { error: "公网模式禁止自动下发访问令牌，请手动输入 Bearer Token。" });
      return true;
    }
    sendJson(res, 200, { token: apiToken });
    return true;
  }

  // 其余控制平面接口统一要求 Bearer Token 鉴权。
  const isControlRoute =
    pathname === "/api/nodes" ||
    pathname === "/api/tasks" ||
    pathname === "/api/events" ||
    pathname === "/api/events/stream" ||
    pathname === "/api/logs" ||
    pathname === "/api/mcp/config" ||
    pathname === "/api/tools/execute" ||
    pathname.startsWith("/api/tasks/");

  if (!isControlRoute) return false;

  if (!isAuthorized(req, reqUrl, apiToken)) {
    sendJson(res, 401, { error: "未授权访问：缺少或无效的 Bearer Token。" });
    return true;
  }

  if (!store) {
    sendJson(res, 503, { error: "控制状态服务尚未就绪。" });
    return true;
  }

  if (pathname === "/api/nodes" && method === "GET") {
    sendJson(res, 200, { nodes: store.listNodes() });
    return true;
  }

  if (pathname === "/api/tasks" && method === "GET") {
    sendJson(res, 200, { tasks: store.listTasks() });
    return true;
  }

  if (pathname === "/api/events" && method === "GET") {
    sendJson(res, 200, { events: store.listAudits() });
    return true;
  }

  if (pathname === "/api/logs" && method === "GET") {
    const limit = Number(reqUrl.searchParams.get("limit") ?? "160");
    sendJson(res, 200, { logs: store.listLogs(Number.isFinite(limit) ? limit : 160) });
    return true;
  }

  if (pathname === "/api/mcp/config" && method === "GET") {
    sendJson(res, 200, buildMcpConfig(host, port));
    return true;
  }

  // SSE 实时事件流：按具名事件推送任务状态更新、审计事件与控制台日志。
  if (pathname === "/api/events/stream" && method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    const unsubscribe = store.subscribe((event) => {
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);
    });
    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 20_000);
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
    return true;
  }

  // 统一工具调用入口：只读工具立即执行，变更类工具自动挂起等待人工审批。
  if (pathname === "/api/tools/execute" && method === "POST") {
    const body = await readJsonBody(req);
    const toolName = String(body.toolName ?? "");
    const nodeId = String(body.nodeId ?? "local-node");
    const source = body.source === "mcp" || body.source === "system" ? body.source : "manual";
    const tool = store.getTool(toolName);
    if (!tool) {
      sendJson(res, 404, { error: `未注册的工具：${toolName}` });
      return true;
    }

    if (tool.requiresApproval) {
      const task = store.createTask({
        nodeId,
        toolName,
        input: body.input ?? {},
        source,
        status: "pending-approval",
        riskLevel: tool.riskLevel,
        requiresApproval: true,
      });
      store.recordAudit({
        kind: "approval.requested",
        message: `已提交 ${toolName} 审批请求`,
        nodeId,
        taskId: task.id,
      });
      const reply: ToolExecutionResponse = { task, approvalRequired: true };
      sendJson(res, 202, reply);
      return true;
    }

    const task = store.createTask({
      nodeId,
      toolName,
      input: body.input ?? {},
      source,
      status: "running",
      riskLevel: tool.riskLevel,
      requiresApproval: false,
    });
    try {
      const result = await dispatchMinecraftTool(ctx, toolName, body.input);
      const completed = store.updateTask(task.id, { status: "succeeded", result }) ?? task;
      const reply: ToolExecutionResponse = { task: completed, approvalRequired: false };
      sendJson(res, 200, reply);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failed = store.updateTask(task.id, { status: "failed", error: message }) ?? task;
      sendJson(res, 400, { error: message, task: failed, approvalRequired: false });
    }
    return true;
  }

  // 审批放行：将挂起任务切为 running 并异步执行真实运维工具。
  const approveMatch = /^\/api\/tasks\/([^/]+)\/approve$/.exec(pathname);
  if (approveMatch && method === "POST") {
    const taskId = decodeURIComponent(approveMatch[1] ?? "");
    const existing = store.getTask(taskId);
    if (!existing) {
      sendJson(res, 404, { error: `找不到审批任务 ${taskId}` });
      return true;
    }
    if (existing.status !== "pending-approval") {
      sendJson(res, 409, { error: `任务 ${taskId} 当前状态为 ${existing.status}，无法重复审批` });
      return true;
    }

    const running = store.updateTask(taskId, { status: "running" }) ?? existing;
    store.recordAudit({
      kind: "approval.approved",
      message: `人工批准执行 ${existing.toolName}`,
      nodeId: existing.nodeId,
      taskId,
    });
    sendJson(res, 200, { task: running });

    void (async () => {
      try {
        const result = await dispatchMinecraftTool(ctx, existing.toolName, existing.input);
        store.updateTask(taskId, { status: "succeeded", result });
        store.recordAudit({
          kind: "task.succeeded",
          message: `工具 ${existing.toolName} 执行成功`,
          nodeId: existing.nodeId,
          taskId,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        store.updateTask(taskId, { status: "failed", error: message });
        store.recordAudit({
          kind: "task.failed",
          message: `工具 ${existing.toolName} 执行失败：${message}`,
          nodeId: existing.nodeId,
          taskId,
        });
      }
    })();
    return true;
  }

  // 审批拒绝或取消：将挂起任务标记为 rejected / cancelled 并记录审计事件。
  const rejectMatch = /^\/api\/tasks\/([^/]+)\/(reject|cancel)$/.exec(pathname);
  if (rejectMatch && method === "POST") {
    const taskId = decodeURIComponent(rejectMatch[1] ?? "");
    const action = rejectMatch[2] === "cancel" ? "cancelled" : "rejected";
    const existing = store.getTask(taskId);
    if (!existing) {
      sendJson(res, 404, { error: `找不到审批任务 ${taskId}` });
      return true;
    }
    if (existing.status !== "pending-approval") {
      sendJson(res, 409, { error: `任务 ${taskId} 当前状态为 ${existing.status}，无法变更` });
      return true;
    }
    const updated =
      store.updateTask(taskId, {
        status: action,
        error: action === "cancelled" ? "任务已取消" : "已由管理员拒绝",
      }) ?? existing;
    store.recordAudit({
      kind: `approval.${action}`,
      message: `${action === "cancelled" ? "取消" : "人工拒绝"}执行 ${existing.toolName}`,
      nodeId: existing.nodeId,
      taskId,
    });
    sendJson(res, 200, { task: updated });
    return true;
  }

  return false;
}
