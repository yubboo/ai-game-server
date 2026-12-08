/**
 * @ai-game-server/api-ai-assistant 内置 AI 运维助手插件（packages/api/ai-assistant/src/index.ts）
 * 职责：管理本地 OpenAI 兼容模型配置（API Key 仅保留在服务端并脱敏输出），
 *       实现多轮 Function Calling 对话循环，并将全部工具执行统一路由至 `ctx.mcp.callTool`
 *       以复用 L0/L1/L2 权限拦截、变更前快照、Watchdog 护栏与审计日志。
 * 运行环境：Host / Node.js 22+。
 */

import fs from "node:fs/promises";
import path from "node:path";
import { type Context, Service } from "@deepseek-ai/cordis";
import "@ai-game-server/api-mcp";
import type { McpRiskLevel } from "@ai-game-server/api-mcp";
import "@ai-game-server/core-sandbox";
import { z } from "zod";
import { zodToJsonSchema } from "./schema.js";

declare module "@deepseek-ai/cordis" {
  interface Context {
    aiAssistant: AiAssistantService;
  }
}

export type AiFetcher = typeof fetch;

/**
 * 持久化到 `<dataRoot>/ai-config.json` 的完整模型配置（含明文 API Key，仅服务端可读）。
 */
export interface StoredAiConfig {
  providerPreset: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxToolSteps: number;
}

/**
 * 向前端面板暴露的脱敏配置（绝不回传明文 API Key）。
 */
export interface PublicAiConfig {
  configured: boolean;
  providerPreset: string;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  temperature: number;
  maxToolSteps: number;
}

/**
 * 前端传入的单条对话消息。
 */
export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * 单次工具调用的执行轨迹（供 Web 面板展示工具名、L0/L1/L2 风险标签与结果摘要）。
 */
export interface AiToolTraceItem {
  id: string;
  name: string;
  riskLevel: McpRiskLevel;
  arguments: Record<string, unknown>;
  ok: boolean;
  result: unknown;
}

/**
 * AI 对话响应结果。
 */
export interface AiChatReply {
  reply: string;
  model: string;
  toolTrace: AiToolTraceItem[];
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

/**
 * 插件配置项。
 */
export interface AiAssistantPluginConfig {
  dataRoot?: string;
  fetcher?: AiFetcher;
}

const DEFAULT_CONFIG: StoredAiConfig = {
  providerPreset: "deepseek",
  baseUrl: "https://api.deepseek.com/v1",
  model: "deepseek-chat",
  apiKey: "",
  temperature: 0.2,
  maxToolSteps: 6,
};

const UpdateConfigSchema = z.object({
  providerPreset: z.string().min(1).max(32).optional(),
  baseUrl: z.string().url("Base URL 必须是有效的 http/https 地址").optional(),
  model: z.string().min(1).max(128).optional(),
  apiKey: z.string().max(512).optional(),
  clearApiKey: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxToolSteps: z.number().int().min(1).max(12).optional(),
});

const ChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(16_000),
      }),
    )
    .min(1)
    .max(40),
  selectedInstanceId: z.string().max(64).optional(),
});

const SYSTEM_PROMPT = [
  "你是 AI Game Server 内置的游戏服运维助手，负责通过受控 MCP 工具帮助用户安全地开服、巡检与排障。",
  "必须严格遵守以下安全规则：",
  "1. 排查故障优先调用 L0 只读工具（list_instances、get_instance_status、analyze_crash、get_log_summary、check_java_environment），避免盲目重启。",
  "2. 修改配置必须调用 update_config（系统会自动创建变更前快照并登记 Watchdog 护栏）。",
  "3. 遇到 L2 高危操作（如 delete_instance）被系统拦截时，不要尝试绕过，如实向用户说明需在 Web 面板手动确认。",
  "4. 回复简洁、结构化、直接给出结论与下一步建议，使用中文。",
].join("\n");

/**
 * 对 API Key 生成脱敏掩码（例如 `sk-****a1b2`）。
 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAiChoiceMessage {
  role: string;
  content?: string | null;
  tool_calls?: OpenAiToolCall[];
}

interface OpenAiChatResponse {
  model?: string;
  choices?: Array<{ message?: OpenAiChoiceMessage }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string };
}

/**
 * 内置 AI 运维助手 Cordis 服务（挂载于 `ctx.aiAssistant`）。
 */
export class AiAssistantService extends Service {
  static inject = ["sandbox", "mcp"] as const;

  private readonly configPath: string;
  private readonly fetcher: AiFetcher;

  constructor(ctx: Context, config: AiAssistantPluginConfig = {}) {
    super(ctx, "aiAssistant");
    const dataRoot = path.resolve(config.dataRoot ?? path.join(process.cwd(), "data"));
    this.configPath = ctx.sandbox.resolveInside(dataRoot, "ai-config.json");
    this.fetcher = config.fetcher ?? fetch;
  }

  /** 读取脱敏后的公开模型配置（供 Web 面板渲染表单）。 */
  async getPublicConfig(): Promise<PublicAiConfig> {
    const cfg = await this.readStoredConfig();
    return {
      configured: Boolean(cfg.baseUrl && cfg.model && (cfg.apiKey || cfg.providerPreset === "ollama")),
      providerPreset: cfg.providerPreset,
      baseUrl: cfg.baseUrl,
      model: cfg.model,
      apiKeyMasked: maskApiKey(cfg.apiKey),
      temperature: cfg.temperature,
      maxToolSteps: cfg.maxToolSteps,
    };
  }

  /** 校验并保存模型配置到本地 `<dataRoot>/ai-config.json`。 */
  async updateConfig(rawInput: unknown): Promise<PublicAiConfig> {
    const patch = UpdateConfigSchema.parse(rawInput ?? {});
    const current = await this.readStoredConfig();

    const nextApiKey = patch.clearApiKey
      ? ""
      : typeof patch.apiKey === "string" && patch.apiKey.trim().length > 0
        ? patch.apiKey.trim()
        : current.apiKey;

    const next: StoredAiConfig = {
      providerPreset: patch.providerPreset ?? current.providerPreset,
      baseUrl: (patch.baseUrl ?? current.baseUrl).replace(/\/+$/, ""),
      model: patch.model ?? current.model,
      apiKey: nextApiKey,
      temperature: patch.temperature ?? current.temperature,
      maxToolSteps: patch.maxToolSteps ?? current.maxToolSteps,
    };

    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    await fs.writeFile(this.configPath, JSON.stringify(next, null, 2), "utf8");
    return this.getPublicConfig();
  }

  /** 测试当前配置的 OpenAI 兼容端点连通性。 */
  async testConnection(): Promise<{ ok: boolean; latencyMs: number; message: string; model: string }> {
    const cfg = await this.readStoredConfig();
    if (!cfg.baseUrl || !cfg.model) {
      throw new Error("请先填写 Base URL 与模型名称。");
    }
    if (!cfg.apiKey && cfg.providerPreset !== "ollama") {
      throw new Error("请先填写 API Key（本地 Ollama 除外）。");
    }

    const startedAt = Date.now();
    const res = await this.callCompletions(cfg, [
      { role: "user", content: "回复 OK 即可。" },
    ], []);
    const latencyMs = Date.now() - startedAt;
    const text = res.choices?.[0]?.message?.content?.trim() ?? "OK";
    return {
      ok: true,
      latencyMs,
      model: res.model ?? cfg.model,
      message: `连接成功（${latencyMs}ms）：${text.slice(0, 60)}`,
    };
  }

  /**
   * 执行多轮 Tool Calling 对话循环：
   * 1. 将 `ctx.mcp` 的 18 个受控工具转为 OpenAI `tools` 列表；
   * 2. 每次模型发起 `tool_calls`，统一调用 `ctx.mcp.callTool` 并记录执行轨迹；
   * 3. 达到最大步数上限或模型产出最终文本回复后返回。
   */
  async chat(rawInput: unknown): Promise<AiChatReply> {
    const parsed = ChatRequestSchema.parse(rawInput ?? {});
    const cfg = await this.readStoredConfig();
    if (!cfg.baseUrl || !cfg.model) {
      throw new Error("尚未配置 AI 模型，请先在设置区填写 Base URL、Model 与 API Key。");
    }
    if (!cfg.apiKey && cfg.providerPreset !== "ollama") {
      throw new Error("尚未配置 API Key，请先在模型设置中填写并保存。");
    }

    const openAiTools = this.ctx.mcp.getToolDefinitions().map((tool) => ({
      type: "function" as const,
      function: {
        name: tool.name,
        description: tool.description,
        parameters: zodToJsonSchema(tool.inputSchema),
      },
    }));

    const contextHint = parsed.selectedInstanceId
      ? `\n当前用户在面板选中的实例 ID 为：${parsed.selectedInstanceId}。`
      : "";

    const conversation: Array<Record<string, unknown>> = [
      { role: "system", content: SYSTEM_PROMPT + contextHint },
      ...parsed.messages.map((m) => ({ role: m.role, content: m.content })),
    ];

    const toolTrace: AiToolTraceItem[] = [];
    let lastUsage: AiChatReply["usage"];
    let resolvedModel = cfg.model;

    for (let step = 0; step < cfg.maxToolSteps; step++) {
      const response = await this.callCompletions(cfg, conversation, openAiTools);
      resolvedModel = response.model ?? resolvedModel;
      if (response.usage) {
        lastUsage = {
          promptTokens: response.usage.prompt_tokens,
          completionTokens: response.usage.completion_tokens,
          totalTokens: response.usage.total_tokens,
        };
      }

      const message = response.choices?.[0]?.message;
      if (!message) {
        throw new Error("上游模型未返回有效消息体。");
      }

      const toolCalls = message.tool_calls;
      if (!toolCalls || toolCalls.length === 0) {
        return {
          reply: message.content?.trim() || "已完成处理。",
          model: resolvedModel,
          toolTrace,
          usage: lastUsage,
        };
      }

      // 将助手的 tool_calls 消息压入上下文，并逐个经由 ctx.mcp.callTool 安全执行。
      conversation.push({
        role: "assistant",
        content: message.content ?? "",
        tool_calls: toolCalls,
      });

      for (const call of toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          const raw = call.function.arguments?.trim();
          parsedArgs = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          parsedArgs = {};
        }

        const guarded = await this.ctx.mcp.callTool(call.function.name, parsedArgs);
        toolTrace.push({
          id: call.id,
          name: call.function.name,
          riskLevel: guarded.riskLevel,
          arguments: parsedArgs,
          ok: guarded.ok,
          result: guarded.ok ? guarded.data : guarded.error,
        });

        conversation.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(guarded),
        });
      }
    }

    return {
      reply: `已执行 ${toolTrace.length} 次工具调用并达到单轮最大步数上限（${cfg.maxToolSteps} 步），请查看上方工具轨迹或继续追问。`,
      model: resolvedModel,
      toolTrace,
      usage: lastUsage,
    };
  }

  private async readStoredConfig(): Promise<StoredAiConfig> {
    try {
      const raw = await fs.readFile(this.configPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredAiConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  private async callCompletions(
    cfg: StoredAiConfig,
    messages: Array<Record<string, unknown>>,
    tools: Array<Record<string, unknown>>,
  ): Promise<OpenAiChatResponse> {
    const endpoint = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (cfg.apiKey) {
      headers.Authorization = `Bearer ${cfg.apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: cfg.model,
      messages,
      temperature: cfg.temperature,
    };
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = "auto";
    }

    const res = await this.fetcher(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as OpenAiChatResponse;
    if (!res.ok) {
      const errMsg = data.error?.message || `HTTP ${res.status} ${res.statusText}`;
      throw new Error(`模型接口请求失败：${errMsg}`);
    }
    return data;
  }
}

/**
 * Cordis 插件入口函数：默认导出并声明依赖 `sandbox` 与 `mcp`。
 */
export function aiAssistantPlugin(ctx: Context, config: AiAssistantPluginConfig = {}): void {
  new AiAssistantService(ctx, config);
}

aiAssistantPlugin.inject = ["sandbox", "mcp"] as const;

export default aiAssistantPlugin;
