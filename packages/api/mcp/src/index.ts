/**
 * @ai-game-server/api-mcp 原生标准 MCP Server Cordis 插件（packages/api/mcp/src/index.ts）
 * 职责：将游戏运维内核与护栏服务封装为标准 Model Context Protocol（MCP）服务，
 *       支持 stdio 本地直连与 Streamable HTTP 远程接入，内置 L0/L1/L2 权限硬拦截与审计日志。
 * 运行环境：Host / Node.js 22+（适配 Codex / DSH / Antigravity / Claude Code / Cursor）。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { type Context, Service } from "@deepseek-ai/cordis";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  executeGuardedTool,
  type GuardedCallOptions,
  type GuardedToolDefinition,
  type GuardedToolResult,
  type McpAuditEntry,
  type McpRiskLevel,
} from "./guard.js";
import { buildMcpTools } from "./tools.js";

export type {
  GuardedCallOptions,
  GuardedToolDefinition,
  GuardedToolResult,
  McpAuditEntry,
  McpRiskLevel,
};

declare module "@deepseek-ai/cordis" {
  interface Context {
    mcp: McpService;
  }
}

/**
 * MCP 插件配置项。
 */
export interface McpPluginConfig {
  /** 软件数据根目录（用于解析实例目录与快照沙箱）。 */
  dataRoot?: string;
}

/**
 * 对外暴露的工具元信息摘要（用于面板展示与自检）。
 */
export interface McpToolMeta {
  name: string;
  riskLevel: McpRiskLevel;
  description: string;
}

/**
 * 标准 MCP 服务插件本体（挂载于 `ctx.mcp`）。
 */
export class McpService extends Service {
  static inject = [
    "sandbox",
    "controlStore",
    "javaManager",
    "snapshot",
    "logAnalyzer",
    "watchdog",
    "minecraft",
  ] as const;

  private readonly tools: Map<string, GuardedToolDefinition>;
  private readonly auditLogs: McpAuditEntry[] = [];

  constructor(ctx: Context, config: McpPluginConfig = {}) {
    super(ctx, "mcp");
    const dataRoot = path.resolve(config.dataRoot ?? path.join(process.cwd(), "data"));
    const built = buildMcpTools(ctx, dataRoot);
    this.tools = new Map(built.map((tool) => [tool.name, tool]));
  }

  /** 列出全部已注册的 MCP 工具及其风险分级（L0/L1/L2）。 */
  listTools(): McpToolMeta[] {
    return [...this.tools.values()].map((tool) => ({
      name: tool.name,
      riskLevel: tool.riskLevel,
      description: tool.description,
    }));
  }

  /** 返回完整工具定义列表（供内置 AI 助手转换为 Function Calling Schema）。 */
  getToolDefinitions(): GuardedToolDefinition[] {
    return [...this.tools.values()];
  }

  /** 读取最近的 MCP 调用审计日志。 */
  getAuditLogs(): McpAuditEntry[] {
    return [...this.auditLogs];
  }

  /**
   * 经由 L0/L1/L2 权限护栏与 Zod 校验调用指定 MCP 工具（供内部测试与协议层共用）。
   */
  async callTool(
    toolName: string,
    rawArgs: unknown = {},
    options: GuardedCallOptions = {},
  ): Promise<GuardedToolResult> {
    const tool = this.tools.get(toolName);
    if (!tool) {
      return {
        ok: false,
        riskLevel: "L0",
        error: {
          code: "TOOL_NOT_FOUND",
          message: `未找到名为 "${toolName}" 的 MCP 工具。`,
          recoverable: true,
          suggestedAction: "请先调用 tools/list 查看当前可用的 MCP 工具清单。",
        },
      };
    }

    return executeGuardedTool(this.ctx, tool, rawArgs, this.auditLogs, options);
  }

  /**
   * 创建一个绑定当前全部受控工具的官方 `@modelcontextprotocol/sdk` McpServer 实例。
   */
  createMcpServer(): McpServer {
    const server = new McpServer({
      name: "ai-game-server",
      version: "0.1.0",
    });

    for (const tool of this.tools.values()) {
      const shape: z.ZodRawShape =
        tool.inputSchema instanceof z.ZodObject ? (tool.inputSchema.shape as z.ZodRawShape) : {};

      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: shape,
        },
        async (args: Record<string, unknown>) => {
          const result = await executeGuardedTool(this.ctx, tool, args, this.auditLogs);
          return {
            isError: !result.ok,
            content: [
              {
                type: "text" as const,
                text: JSON.stringify(result, null, 2),
              },
            ],
          };
        },
      );
    }

    return server;
  }

  /**
   * 启动标准 stdio MCP 传输（供 `pnpm ags mcp` 被 Codex / Antigravity / Claude Code / DSH 直接拉起）。
   */
  async startStdioServer(): Promise<{ server: McpServer; close: () => Promise<void> }> {
    const server = this.createMcpServer();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return {
      server,
      close: async () => {
        await server.close();
      },
    };
  }

  /**
   * 处理无状态 Streamable HTTP MCP 请求（挂载于 Web 宿主 `/mcp` 端点）。
   * 若配置了 `bearerToken`，则强制校验 `Authorization: Bearer <token>` 请求头。
   */
  async handleHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    options: { bearerToken?: string } = {},
  ): Promise<void> {
    if (options.bearerToken) {
      const authHeader = req.headers.authorization ?? "";
      const expected = `Bearer ${options.bearerToken}`;
      if (authHeader !== expected) {
        res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            code: "UNAUTHORIZED",
            message: "缺少或无效的 MCP Bearer Token。",
            recoverable: true,
            suggestedAction: "请在请求头中携带正确的 Authorization: Bearer <token>。",
          }),
        );
        return;
      }
    }

    const server = this.createMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close().catch(() => {});
      void server.close().catch(() => {});
    });

    await server.connect(transport);
    await transport.handleRequest(req, res);
  }
}

/**
 * Cordis 插件入口函数：默认导出并声明全部下游依赖服务。
 */
export function mcpPlugin(ctx: Context, config: McpPluginConfig = {}): void {
  new McpService(ctx, config);
}

mcpPlugin.inject = [
  "sandbox",
  "controlStore",
  "javaManager",
  "snapshot",
  "logAnalyzer",
  "watchdog",
  "minecraft",
] as const;

export default mcpPlugin;
