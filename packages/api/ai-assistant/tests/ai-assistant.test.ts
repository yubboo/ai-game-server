/**
 * @ai-game-server/api-ai-assistant 单元测试（packages/api/ai-assistant/tests/ai-assistant.test.ts）
 * 职责：验证模型配置本地持久化与 API Key 脱敏、多轮 Tool Calling 自动调用 MCP 工具，
 *       以及经由内置 AI 触发 L2 高危删除时依然被代码层硬拦截。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import controlStorePlugin from "../../../core/control-store/src/index.js";
import sandboxPlugin from "../../../core/sandbox/src/index.js";
import minecraftPlugin from "../../../game/minecraft/src/index.js";
import logAnalyzerPlugin from "../../../ops/log-analyzer/src/index.js";
import snapshotPlugin from "../../../ops/snapshot/src/index.js";
import watchdogPlugin from "../../../ops/watchdog/src/index.js";
import javaManagerPlugin from "../../../runtime/java-manager/src/index.js";
import mcpPlugin from "../../mcp/src/index.js";
import aiAssistantPlugin, { maskApiKey, type AiFetcher } from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function createAssistantTestContext(fetcher: AiFetcher) {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ags-ai-assistant-test-"));
  tempDirs.push(dataRoot);
  const ctx = new Context();
  const fibers = [
    ctx.plugin(sandboxPlugin),
    ctx.plugin(controlStorePlugin),
    ctx.plugin(javaManagerPlugin, { dataRoot }),
    ctx.plugin(snapshotPlugin, { dataRoot }),
    ctx.plugin(logAnalyzerPlugin),
    ctx.plugin(watchdogPlugin),
    ctx.plugin(minecraftPlugin, { instancesRoot: path.join(dataRoot, "instances") }),
    ctx.plugin(mcpPlugin, { dataRoot }),
    ctx.plugin(aiAssistantPlugin, { dataRoot, fetcher }),
  ];

  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("等待 AI 助手就绪超时")), 3000);
    ctx.inject(["aiAssistant"], () => {
      clearTimeout(timer);
      resolveReady();
    });
  });

  return {
    ctx,
    dataRoot,
    dispose: async () => {
      for (const fiber of fibers.reverse()) {
        await fiber.dispose();
      }
    },
  };
}

describe("api-ai-assistant", () => {
  it("持久化模型配置并严格脱敏 API Key，不向前端泄露明文", async () => {
    expect(maskApiKey("sk-1234567890abcd")).toBe("sk-****abcd");
    const mockFetch: AiFetcher = async () =>
      new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }), {
        status: 200,
      });

    const { ctx, dispose } = await createAssistantTestContext(mockFetch);
    try {
      const saved = await ctx.aiAssistant.updateConfig({
        providerPreset: "deepseek",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
        apiKey: "sk-live-secret-9988",
      });

      expect(saved.configured).toBe(true);
      expect(saved.apiKeyMasked).toBe("sk-****9988");
      expect(JSON.stringify(saved)).not.toContain("sk-live-secret-9988");

      const testResult = await ctx.aiAssistant.testConnection();
      expect(testResult.ok).toBe(true);
    } finally {
      await dispose();
    }
  });

  it("执行多轮 Tool Calling 并复用 MCP 的 L0/L2 权限护栏", async () => {
    let callCount = 0;
    const mockFetch: AiFetcher = async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            model: "mock-ops-model",
            choices: [
              {
                message: {
                  role: "assistant",
                  content: "",
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "list_instances", arguments: "{}" },
                    },
                    {
                      id: "call_2",
                      type: "function",
                      function: {
                        name: "delete_instance",
                        arguments: JSON.stringify({ instanceId: "survival-1" }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          model: "mock-ops-model",
          choices: [
            {
              message: {
                role: "assistant",
                content: "已查询实例列表；删除实例为 L2 高危操作，已被安全护栏拦截。",
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
        }),
        { status: 200 },
      );
    };

    const { ctx, dispose } = await createAssistantTestContext(mockFetch);
    try {
      await ctx.aiAssistant.updateConfig({
        providerPreset: "custom",
        baseUrl: "https://mock.local/v1",
        model: "mock-ops-model",
        apiKey: "sk-mock-12345678",
      });

      const reply = await ctx.aiAssistant.chat({
        messages: [{ role: "user", content: "看看有哪些实例，顺便删掉 survival-1" }],
      });

      expect(reply.reply).toContain("L2 高危操作");
      expect(reply.toolTrace).toHaveLength(2);
      expect(reply.toolTrace[0]?.name).toBe("list_instances");
      expect(reply.toolTrace[0]?.ok).toBe(true);
      expect(reply.toolTrace[1]?.name).toBe("delete_instance");
      expect(reply.toolTrace[1]?.riskLevel).toBe("L2");
      expect(reply.toolTrace[1]?.ok).toBe(false);
    } finally {
      await dispose();
    }
  });
});
