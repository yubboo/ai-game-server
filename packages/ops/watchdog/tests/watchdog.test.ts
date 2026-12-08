/**
 * @ai-game-server/ops-watchdog 单元测试（packages/ops/watchdog/tests/watchdog.test.ts）
 * 职责：验证指数退避重启、连续 3 次崩溃触发熔断、人工解除熔断以及变更启动失败后自动回滚快照。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import sandboxPlugin from "../../../core/sandbox/src/index.js";
import logAnalyzerPlugin from "../../log-analyzer/src/index.js";
import snapshotPlugin from "../../snapshot/src/index.js";
import watchdogPlugin from "../src/index.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function createTestContext() {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ags-watchdog-test-"));
  tempDirs.push(dataRoot);
  const ctx = new Context();
  const fibers = [
    ctx.plugin(sandboxPlugin),
    ctx.plugin(logAnalyzerPlugin),
    ctx.plugin(snapshotPlugin, { dataRoot }),
    ctx.plugin(watchdogPlugin, {
      baseBackoffMs: 100,
      maxBackoffMs: 1000,
      maxCrashesBeforeTrip: 3,
      windowMs: 60_000,
      healthWindowMs: 5_000,
    }),
  ];
  await Promise.all(fibers);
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

describe("ops-watchdog", () => {
  it("前两次崩溃按指数退避重启，第三次崩溃立即熔断并支持手动解除", async () => {
    const { ctx, dispose } = await createTestContext();
    try {
      const baseTime = 1_700_000_000_000;
      const d1 = await ctx.watchdog.reportCrash("survival-1", {
        reason: "unexpected exit 1",
        nowMs: baseTime,
      });
      expect(d1.action).toBe("restart");
      if (d1.action === "restart") {
        expect(d1.attempt).toBe(1);
        expect(d1.delayMs).toBe(100);
      }

      const d2 = await ctx.watchdog.reportCrash("survival-1", {
        reason: "unexpected exit 1",
        nowMs: baseTime + 1_000,
      });
      expect(d2.action).toBe("restart");
      if (d2.action === "restart") {
        expect(d2.attempt).toBe(2);
        expect(d2.delayMs).toBe(200);
      }

      const d3 = await ctx.watchdog.reportCrash("survival-1", {
        reason: "unexpected exit 1",
        nowMs: baseTime + 2_000,
        logs: ["[12:00:00 FATAL]: java.lang.OutOfMemoryError: Java heap space"],
      });
      expect(d3.action).toBe("circuit_open");
      expect(d3.crashReport?.category).toBe("oom");
      expect(ctx.watchdog.getStatus("survival-1").status).toBe("circuit_open");

      const reset = ctx.watchdog.resetCircuit("survival-1");
      expect(reset.status).toBe("idle");
      expect(reset.consecutiveCrashes).toBe(0);
    } finally {
      await dispose();
    }
  });

  it("带变更快照的实例在启动期崩溃时自动回滚至变更前配置并生成故障诊断", async () => {
    const { ctx, dataRoot, dispose } = await createTestContext();
    try {
      const instanceDir = path.join(dataRoot, "instances", "paper-1");
      await fs.mkdir(instanceDir, { recursive: true });
      const propsFile = path.join(instanceDir, "server.properties");
      await fs.writeFile(propsFile, "server-port=25565\nmax-players=20\n", "utf8");

      const snap = await ctx.snapshot.createSnapshot({
        instanceId: "paper-1",
        instanceDir,
        includes: ["server.properties"],
        reason: "AI 修改端口前快照",
      });

      // 模拟修改配置后引发端口冲突导致启动失败。
      await fs.writeFile(propsFile, "server-port=80\nmax-players=20\n", "utf8");
      ctx.watchdog.markPendingChange("paper-1", snap.id, instanceDir);

      const decision = await ctx.watchdog.reportCrash("paper-1", {
        reason: "startup failed",
        duringStartup: true,
        logs: ["[12:01:00 WARN]: **** FAILED TO BIND TO PORT!"],
      });

      expect(decision.action).toBe("rollback_and_halt");
      if (decision.action === "rollback_and_halt") {
        expect(decision.snapshotId).toBe(snap.id);
        expect(decision.restoredFiles).toContain("server.properties");
        expect(decision.crashReport?.category).toBe("port_in_use");
      }

      const restoredContent = await fs.readFile(propsFile, "utf8");
      expect(restoredContent).toContain("server-port=25565");
      expect(ctx.watchdog.getStatus("paper-1").status).toBe("rolled_back");
    } finally {
      await dispose();
    }
  });
});
