/**
 * AI Game Server MCP 标准工具注册表（packages/api/mcp/src/tools.ts）
 * 职责：定义全部 L0（只读）/ L1（可逆运维）/ L2（高危拦截）MCP 工具及其 Zod 参数契约，
 *       将快照护栏、日志脱敏摘要与 Watchdog 熔断状态无缝暴露给任意外部 AI Agent。
 * 运行环境：Host / Node.js 22+。
 */

import path from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import "@ai-game-server/core-sandbox";
import "@ai-game-server/game-minecraft";
import "@ai-game-server/ops-log-analyzer";
import "@ai-game-server/ops-snapshot";
import "@ai-game-server/ops-watchdog";
import "@ai-game-server/runtime-java-manager";
import { z } from "zod";
import type { GuardedToolDefinition } from "./guard.js";

const DEFAULT_SNAPSHOT_INCLUDES = [
  "server.properties",
  "bukkit.yml",
  "spigot.yml",
  "eula.txt",
  "config",
];

const InstanceIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, "instanceId 仅允许字母、数字、短横线与下划线");

/**
 * 构建绑定到当前 Cordis Context 的全部 MCP 工具清单。
 */
export function buildMcpTools(ctx: Context, dataRoot: string): GuardedToolDefinition[] {
  const instancesRoot = path.join(dataRoot, "instances");
  const resolveInstanceDir = (instanceId: string) =>
    ctx.sandbox.resolveInside(instancesRoot, instanceId);

  return [
    // ======================== L0 只读诊断工具 ========================
    {
      name: "list_instances",
      riskLevel: "L0",
      description: "[L0 只读] 列出当前托管的所有游戏服务端实例及其状态摘要。",
      inputSchema: z.object({}),
      handler: async () => {
        const instances = await ctx.minecraft.runtime.listInstances();
        return { instances };
      },
    },
    {
      name: "get_instance_status",
      riskLevel: "L0",
      description: "[L0 只读] 查询指定实例的运行健康状态、端口连通性与 Watchdog 看门狗状态。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        const health = await ctx.minecraft.runtime.checkHealth(instanceId);
        const watchdog = ctx.watchdog.getStatus(instanceId);
        return { health, watchdog };
      },
    },
    {
      name: "get_instance_logs",
      riskLevel: "L0",
      description:
        "[L0 只读] 读取实例最近受限尾行日志（默认 100 行，硬上限 500 行，支持关键词过滤，自动脱敏敏感信息）。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        lines: z.number().int().min(1).max(500).default(100),
        keyword: z.string().max(120).optional(),
      }),
      handler: async ({ instanceId, lines, keyword }) => {
        const tail = await ctx.minecraft.runtime.tailLogs(instanceId, lines, keyword);
        return {
          instanceId: tail.instanceId,
          source: tail.source,
          totalMatched: tail.totalMatched,
          lines: ctx.logAnalyzer.sanitizeLines(tail.lines),
        };
      },
    },
    {
      name: "get_log_summary",
      riskLevel: "L0",
      description:
        "[L0 只读] 获取省 Token 的脱敏日志摘要（去重高频报错/告警计数与最近异常堆栈），排障时优先使用。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        lines: z.number().int().min(20).max(500).default(200),
      }),
      handler: async ({ instanceId, lines }) => {
        const tail = await ctx.minecraft.runtime.tailLogs(instanceId, lines);
        return {
          instanceId,
          source: tail.source,
          summary: ctx.logAnalyzer.summarizeLogs(tail.lines),
        };
      },
    },
    {
      name: "analyze_crash",
      riskLevel: "L0",
      description:
        "[L0 只读] 0-Token 确定性崩溃分析：识别 OOM、端口占用、Java 版本冲突、插件报错并给出修复建议。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        lines: z.number().int().min(20).max(500).default(250),
      }),
      handler: async ({ instanceId, lines }) => {
        const tail = await ctx.minecraft.runtime.tailLogs(instanceId, lines);
        return {
          instanceId,
          source: tail.source,
          report: ctx.logAnalyzer.analyzeCrash(tail.lines),
        };
      },
    },
    {
      name: "list_snapshots",
      riskLevel: "L0",
      description: "[L0 只读] 列出指定实例的历史配置快照（按时间从新到旧排序）。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        const snapshots = await ctx.snapshot.listSnapshots(instanceId);
        return { instanceId, snapshots };
      },
    },
    {
      name: "check_java_environment",
      riskLevel: "L0",
      description: "[L0 只读] 探测本机已安装的 Java 运行时，并检查指定 Minecraft 版本的兼容性。",
      inputSchema: z.object({
        mcVersion: z.string().min(1).max(32).default("1.21.4"),
      }),
      handler: async ({ mcVersion }) => {
        const resolved = await ctx.javaManager.resolveForMinecraft(mcVersion);
        return resolved;
      },
    },
    {
      name: "list_supported_cores",
      riskLevel: "L0",
      description: "[L0 只读] 列出当前支持及规划中的 Minecraft 服务端核心列表。",
      inputSchema: z.object({
        includePlanned: z.boolean().default(false),
      }),
      handler: async ({ includePlanned }) => {
        return { cores: ctx.minecraft.runtime.listCores(includePlanned) };
      },
    },

    // ======================== L1 可逆运维工具 ========================
    {
      name: "create_instance",
      riskLevel: "L1",
      description: "[L1 可逆] 创建一个新的 Minecraft 服务端实例（须明确由用户确认 EULA）。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        core: z.string().min(1).max(32).default("paper"),
        minecraftVersion: z.string().min(1).max(32),
        port: z.number().int().min(1024).max(65535).default(25565),
        minRamMb: z.number().int().min(512).max(65536).default(1024),
        maxRamMb: z.number().int().min(512).max(65536).default(2048),
        eulaAccepted: z.boolean(),
      }),
      handler: async (args) => {
        const instance = await ctx.minecraft.runtime.createInstance(args);
        ctx.watchdog.registerInstance(args.instanceId);
        return { instance };
      },
    },
    {
      name: "start_instance",
      riskLevel: "L1",
      description: "[L1 可逆] 启动指定游戏服务端实例，并开启 Watchdog 健康观察窗口。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        const health = await ctx.minecraft.runtime.startInstance(instanceId);
        const watchdog = ctx.watchdog.notifyStarted(instanceId);
        return { health, watchdog };
      },
    },
    {
      name: "stop_instance",
      riskLevel: "L1",
      description: "[L1 可逆] 优雅停止指定游戏服务端实例，并通知 Watchdog 为人工停服。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        const watchdog = ctx.watchdog.notifyStoppedManually(instanceId);
        const health = await ctx.minecraft.runtime.stopInstance(instanceId);
        return { health, watchdog };
      },
    },
    {
      name: "restart_instance",
      riskLevel: "L1",
      description: "[L1 可逆] 优雅停止并重新启动指定游戏服务端实例。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        ctx.watchdog.notifyStoppedManually(instanceId);
        await ctx.minecraft.runtime.stopInstance(instanceId);
        const health = await ctx.minecraft.runtime.startInstance(instanceId);
        const watchdog = ctx.watchdog.notifyStarted(instanceId);
        return { health, watchdog };
      },
    },
    {
      name: "send_console_command",
      riskLevel: "L1",
      description: "[L1 可逆] 向运行中的游戏服务端控制台发送单行指令（禁止多行注入）。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        command: z.string().min(1).max(256),
      }),
      handler: async ({ instanceId, command }) => {
        return ctx.minecraft.runtime.sendCommand(instanceId, command);
      },
    },
    {
      name: "update_config",
      riskLevel: "L1",
      description:
        "[L1 可逆] 在实例沙箱内更新配置文件；写入前自动创建快照并登记至 Watchdog，重启失败可自动回滚。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        relativePath: z.string().min(1).max(256),
        content: z.string(),
        reason: z.string().min(1).max(120).default("MCP 修改配置前自动快照"),
      }),
      handler: async ({ instanceId, relativePath, content, reason }) => {
        const instanceDir = resolveInstanceDir(instanceId);
        const includes = [...new Set([...DEFAULT_SNAPSHOT_INCLUDES, relativePath])];
        const snapshot = await ctx.snapshot.createSnapshot({
          instanceId,
          instanceDir,
          includes,
          reason,
        });
        ctx.watchdog.markPendingChange(instanceId, snapshot.id, instanceDir);
        const writeResult = await ctx.minecraft.runtime.writeInstanceFile(
          instanceId,
          relativePath,
          content,
        );
        return { snapshot, writeResult };
      },
    },
    {
      name: "create_snapshot",
      riskLevel: "L1",
      description: "[L1 可逆] 手动为指定实例创建轻量配置快照。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        reason: z.string().min(1).max(120).default("MCP 手动创建快照"),
        includes: z.array(z.string().min(1).max(256)).optional(),
      }),
      handler: async ({ instanceId, reason, includes }) => {
        const instanceDir = resolveInstanceDir(instanceId);
        const snapshot = await ctx.snapshot.createSnapshot({
          instanceId,
          instanceDir,
          includes: includes && includes.length > 0 ? includes : DEFAULT_SNAPSHOT_INCLUDES,
          reason,
        });
        return { snapshot };
      },
    },
    {
      name: "rollback_snapshot",
      riskLevel: "L1",
      description: "[L1 可逆] 将指定实例配置回滚恢复至历史快照版本。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
        snapshotId: z.string().min(1).max(64),
      }),
      handler: async ({ instanceId, snapshotId }) => {
        const instanceDir = resolveInstanceDir(instanceId);
        return ctx.snapshot.restoreSnapshot({ instanceId, instanceDir, snapshotId });
      },
    },
    {
      name: "reset_watchdog_circuit",
      riskLevel: "L1",
      description: "[L1 可逆] 修复崩溃原因后，手动解除指定实例的 Watchdog 熔断状态。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        return { watchdog: ctx.watchdog.resetCircuit(instanceId) };
      },
    },

    // ======================== L2 高危破坏工具（代码层硬拦截） ========================
    {
      name: "delete_instance",
      riskLevel: "L2",
      description: "[L2 高危] 删除游戏实例与存档目录（默认硬拦截，须用户在 Web 面板人工确认）。",
      inputSchema: z.object({
        instanceId: InstanceIdSchema,
      }),
      handler: async ({ instanceId }) => {
        return {
          blocked: true,
          instanceId,
          message: "删除实例属于不可逆高危操作，请前往 Web 管理面板手动确认。",
        };
      },
    },
  ];
}
