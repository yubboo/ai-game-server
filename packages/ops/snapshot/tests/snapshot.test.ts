/**
 * @ai-game-server/ops-snapshot 单元测试（packages/ops/snapshot/tests/snapshot.test.ts）
 * 职责：验证变更前快照创建、列表排序及修改配置后一键回滚的完整闭环。
 * 运行环境：Vitest / Node.js 22+。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context, type Fiber } from "@deepseek-ai/cordis";
import sandboxPlugin from "@ai-game-server/core-sandbox";
import { afterEach, describe, expect, it } from "vitest";
import snapshotPlugin from "../src/index.ts";

describe("ops-snapshot (变更前快照与回滚)", () => {
  const fibers: Fiber[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (fibers.length > 0) {
      await fibers.pop()!.dispose();
    }
    while (tempDirs.length > 0) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  // 端到端闭环：写入初始配置 -> 打快照 -> 改坏配置 -> 回滚快照 -> 确认原配置完整恢复。
  it("能够在修改配置前打快照并在回滚后完整恢复原文件", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ags-snap-test-"));
    tempDirs.push(tempRoot);

    const instanceDir = path.join(tempRoot, "instances", "mc-01");
    await fs.mkdir(path.join(instanceDir, "config"), { recursive: true });
    await fs.writeFile(path.join(instanceDir, "server.properties"), "server-port=25565\n", "utf8");
    await fs.writeFile(path.join(instanceDir, "config", "paper.yml"), "version: 1\n", "utf8");

    const ctx = new Context();
    const f1 = ctx.plugin(sandboxPlugin);
    const f2 = ctx.plugin(snapshotPlugin, { dataRoot: tempRoot });
    fibers.push(f1, f2);
    await f1;
    await f2;

    const snapService = ctx.get("snapshot")!;
    const created = await snapService.createSnapshot({
      instanceId: "mc-01",
      instanceDir,
      includes: ["server.properties", "config", "non-existent.yml"],
      reason: "修改端口前自动快照",
    });

    expect(created.files).toEqual(["server.properties", "config"]);

    // 模拟改坏配置。
    await fs.writeFile(path.join(instanceDir, "server.properties"), "server-port=99999\n", "utf8");

    // 回滚快照并验证文件内容已还原。
    const restored = await snapService.restoreSnapshot({
      instanceId: "mc-01",
      instanceDir,
      snapshotId: created.id,
    });
    expect(restored.restoredFiles).toEqual(["server.properties", "config"]);

    const afterText = await fs.readFile(path.join(instanceDir, "server.properties"), "utf8");
    expect(afterText).toBe("server-port=25565\n");

    const list = await snapService.listSnapshots("mc-01");
    expect(list.length).toBe(1);
    expect(list[0]?.id).toBe(created.id);
  });
});
