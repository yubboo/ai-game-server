/**
 * @ai-game-server/api-mcp 单元测试（packages/api/mcp/tests/mcp-server.test.ts）
 * 职责：验证 MCP 工具注册、L0 只读脱敏日志/崩溃分析、L1 改配置自动快照与回滚、
 *       L2 高危删除硬拦截以及 Zod 非法参数结构化错误返回。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import localWebBundle from "../../../bundle/local-web/src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function createMcpTestContext() {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ags-mcp-test-"));
  tempDirs.push(dataRoot);
  const ctx = new Context();
  const bundleFiber = ctx.plugin(localWebBundle, { dataRoot });
  await bundleFiber;

  await new Promise<void>((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error("等待 MCP 服务就绪超时")), 3000);
    ctx.inject(["mcp"], () => {
      clearTimeout(timer);
      resolveReady();
    });
  });

  return {
    ctx,
    dataRoot,
    dispose: async () => {
      await bundleFiber.dispose();
    },
  };
}

/** 在测试数据目录中预置一个最小可读写实例目录与崩溃日志。 */
async function seedInstance(dataRoot: string, instanceId: string): Promise<string> {
  const dir = path.join(dataRoot, "instances", instanceId);
  await fs.mkdir(path.join(dir, "logs"), { recursive: true });
  await fs.writeFile(
    path.join(dir, "instance.json"),
    JSON.stringify(
      {
        instanceId,
        core: "paper",
        category: "plugin",
        minecraftVersion: "1.21.4",
        port: 25565,
        minRamMb: 1024,
        maxRamMb: 2048,
        eulaAccepted: true,
        state: "stopped",
        createdAt: new Date().toISOString(),
        minimumJava: 21,
        build: 1,
      },
      null,
      2,
    ),
    "utf8",
  );
  await fs.writeFile(path.join(dir, "server.properties"), "server-port=25565\nmax-players=20\n", "utf8");
  await fs.writeFile(
    path.join(dir, "logs", "latest.log"),
    [
      "[12:00:01 INFO]: Starting minecraft server version 1.21.4",
      "[12:00:02 INFO]: rcon.password=topSecret999 from 198.51.100.77",
      "[12:00:03 FATAL]: java.lang.OutOfMemoryError: Java heap space",
    ].join("\n"),
    "utf8",
  );
  return dir;
}

describe("api-mcp", () => {
  it("L0 工具返回脱敏日志与确定性崩溃诊断，L2 高危工具默认硬拦截", async () => {
    const { ctx, dataRoot, dispose } = await createMcpTestContext();
    try {
      await seedInstance(dataRoot, "mc-test-1");

      const listRes = await ctx.mcp.callTool("list_instances");
      expect(listRes.ok).toBe(true);

      const logsRes = await ctx.mcp.callTool("get_instance_logs", {
        instanceId: "mc-test-1",
        lines: 50,
      });
      expect(logsRes.ok).toBe(true);
      if (logsRes.ok) {
        const joined = JSON.stringify(logsRes.data);
        expect(joined).not.toContain("topSecret999");
        expect(joined).not.toContain("198.51.100.77");
        expect(joined).toContain("<REDACTED_SECRET>");
        expect(joined).toContain("<REDACTED_IP>");
      }

      const crashRes = await ctx.mcp.callTool("analyze_crash", { instanceId: "mc-test-1" });
      expect(crashRes.ok).toBe(true);
      if (crashRes.ok) {
        const report = (crashRes.data as { report: { category: string } }).report;
        expect(report.category).toBe("oom");
      }

      // L2 高危删除工具必须被代码层硬拦截。
      const delRes = await ctx.mcp.callTool("delete_instance", { instanceId: "mc-test-1" });
      expect(delRes.ok).toBe(false);
      if (!delRes.ok) {
        expect(delRes.error.code).toBe("HIGH_RISK_CONFIRMATION_REQUIRED");
      }

      // 非法参数必须触发 Zod 结构化错误。
      const badRes = await ctx.mcp.callTool("get_instance_logs", {
        instanceId: "../escape",
      });
      expect(badRes.ok).toBe(false);
      if (!badRes.ok) {
        expect(badRes.error.code).toBe("INVALID_ARGUMENTS");
      }
    } finally {
      await dispose();
    }
  });

  it("L1 update_config 自动触发变更前快照、登记 Watchdog 护栏并支持一键回滚", async () => {
    const { ctx, dataRoot, dispose } = await createMcpTestContext();
    try {
      const dir = await seedInstance(dataRoot, "mc-test-2");

      const updateRes = await ctx.mcp.callTool("update_config", {
        instanceId: "mc-test-2",
        relativePath: "server.properties",
        content: "server-port=25577\nmax-players=50\n",
        reason: "AI 调整端口与人数上限",
      });
      expect(updateRes.ok).toBe(true);
      if (!updateRes.ok) return;

      const snapshotId = (updateRes.data as { snapshot: { id: string } }).snapshot.id;
      expect(ctx.watchdog.getStatus("mc-test-2").pendingRollbackSnapshotId).toBe(snapshotId);

      const updatedText = await fs.readFile(path.join(dir, "server.properties"), "utf8");
      expect(updatedText).toContain("server-port=25577");

      // 回滚快照后配置应恢复原值。
      const rollbackRes = await ctx.mcp.callTool("rollback_snapshot", {
        instanceId: "mc-test-2",
        snapshotId,
      });
      expect(rollbackRes.ok).toBe(true);

      const restoredText = await fs.readFile(path.join(dir, "server.properties"), "utf8");
      expect(restoredText).toContain("server-port=25565");

      // 审计日志中应记录 update_config 与 rollback_snapshot。
      const auditNames = ctx.mcp.getAuditLogs().map((entry) => entry.toolName);
      expect(auditNames).toContain("update_config");
      expect(auditNames).toContain("rollback_snapshot");
    } finally {
      await dispose();
    }
  });
});
