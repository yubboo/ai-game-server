/**
 * Minecraft 运行时单元测试（packages/game/minecraft/tests/minecraft-runtime.test.ts）
 * 职责：验证沙箱配置读写（含 eula.txt / instance.json 禁写拦截、自动备份）与控制台单行指令安全校验。
 */

import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MinecraftRuntime, parseJavaMajor } from "../src/runtime.js";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function createStubInstance(root: string, id = "survival-test") {
  const dir = path.join(root, id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "instance.json"),
    JSON.stringify({
      instanceId: id,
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
      build: 232,
    }),
  );
  await writeFile(path.join(dir, "server.properties"), "server-port=25565\nmotd=Hello\n");
  await writeFile(path.join(dir, "eula.txt"), "eula=true\n");
  return dir;
}

describe("MinecraftRuntime", () => {
  it("parses Java major versions cleanly", () => {
    expect(parseJavaMajor('openjdk version "21.0.11" 2026-04-21')).toBe(21);
    expect(parseJavaMajor('java version "1.8.0_402"')).toBe(8);
  });

  it("reads and writes allowlisted config with automatic backup while blocking protected files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ags-mc-"));
    tempDirs.push(root);
    const dir = await createStubInstance(root);
    const runtime = new MinecraftRuntime(root);

    const readRes = await runtime.readInstanceFile("survival-test", "server.properties");
    expect(readRes.content).toContain("server-port=25565");

    const writeRes = await runtime.writeInstanceFile(
      "survival-test",
      "server.properties",
      "server-port=25565\nmotd=Updated\n",
    );
    expect(writeRes.backupPath).toMatch(/^\.backups\/server\.properties\..+\.bak$/);
    expect(await readFile(path.join(dir, "server.properties"), "utf8")).toContain("motd=Updated");

    await expect(
      runtime.writeInstanceFile("survival-test", "eula.txt", "eula=false\n"),
    ).rejects.toThrow("受保护文件");

    await expect(
      runtime.writeInstanceFile("survival-test", "server.jar", "bad"),
    ).rejects.toThrow("不允许写入");
  });

  it("rejects multiline commands and commands when instance is stopped", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ags-mc-"));
    tempDirs.push(root);
    await createStubInstance(root);
    const runtime = new MinecraftRuntime(root);

    await expect(runtime.sendCommand("survival-test", "say hi\nstop")).rejects.toThrow("换行符");
    await expect(runtime.sendCommand("survival-test", "list")).rejects.toThrow("当前未运行");
  });
});
