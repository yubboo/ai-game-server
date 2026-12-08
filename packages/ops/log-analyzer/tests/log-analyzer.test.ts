/**
 * @ai-game-server/ops-log-analyzer 单元测试（packages/ops/log-analyzer/tests/log-analyzer.test.ts）
 * 职责：验证日志脱敏（ANSI / 口令 / 非回环 IP / 路径）、重复报错聚合、堆栈提取与常见崩溃根因诊断。
 */

import { Context } from "@deepseek-ai/cordis";
import { describe, expect, it } from "vitest";
import logAnalyzerPlugin, { sanitizeLogLine } from "../src/index.js";

describe("ops-log-analyzer", () => {
  it("清洗 ANSI 转义符并脱敏口令、外网 IP 与本机用户路径", () => {
    const raw =
      "\u001b[31m[12:00:01 ERROR]:\u001b[0m rcon.password=mySuperSecret123 Bearer abcdef123456 from 203.0.113.42 local 127.0.0.1 at C:\\Users\\Alice\\server";
    const cleaned = sanitizeLogLine(raw);

    expect(cleaned).not.toContain("\u001b[");
    expect(cleaned).not.toContain("mySuperSecret123");
    expect(cleaned).not.toContain("abcdef123456");
    expect(cleaned).not.toContain("203.0.113.42");
    expect(cleaned).not.toContain("Alice");
    expect(cleaned).toContain("127.0.0.1");
    expect(cleaned).toContain("<REDACTED_SECRET>");
    expect(cleaned).toContain("<REDACTED_IP>");
    expect(cleaned).toContain("C:\\Users\\<USER>\\server");
  });

  it("对重复报错进行去重聚合，并正确提取 Java 异常堆栈", async () => {
    const ctx = new Context();
    const fiber = ctx.plugin(logAnalyzerPlugin);
    await fiber;

    try {
      const summary = ctx.logAnalyzer.summarizeLogs([
        "[10:00:01 INFO]: Starting minecraft server version 1.21.4",
        "[10:00:02 WARN]: Can't keep up! Is the server overloaded?",
        "[10:00:03 WARN]: Can't keep up! Is the server overloaded?",
        "[10:00:04 ERROR]: java.lang.NullPointerException: tick failed",
        "\tat com.example.DemoPlugin.onTick(DemoPlugin.java:42)",
        "\tat net.minecraft.server.MinecraftServer.tick(MinecraftServer.java:100)",
        "[10:00:05 ERROR]: java.lang.NullPointerException: tick failed",
      ]);

      expect(summary.counts.warn).toBe(2);
      expect(summary.counts.error).toBe(2);
      expect(summary.topWarnings[0]?.count).toBe(2);
      expect(summary.topErrors[0]?.count).toBe(2);
      expect(summary.stackTraces).toHaveLength(1);
      expect(summary.stackTraces[0]?.[0]).toContain("NullPointerException");
      expect(summary.digest).toContain("高频错误:");
    } finally {
      await fiber.dispose();
    }
  });

  it("精准诊断 OOM、端口占用与插件加载异常并提取可疑插件名", async () => {
    const ctx = new Context();
    const fiber = ctx.plugin(logAnalyzerPlugin);
    await fiber;

    try {
      const oom = ctx.logAnalyzer.analyzeCrash([
        "[11:00:01 FATAL]: Exception in thread \"Server thread\" java.lang.OutOfMemoryError: Java heap space",
      ]);
      expect(oom.category).toBe("oom");
      expect(oom.severity).toBe("critical");

      const port = ctx.logAnalyzer.analyzeCrash([
        "[11:01:00 WARN]: **** FAILED TO BIND TO PORT!",
        "[11:01:00 WARN]: The exception was: java.net.BindException: Address already in use",
      ]);
      expect(port.category).toBe("port_in_use");

      const pluginErr = ctx.logAnalyzer.analyzeCrash([
        "[11:02:00 ERROR]: Error occurred while enabling BadEconomy v1.2.3 (Is it up to date?)",
        "java.lang.NoSuchMethodError: broken api",
        "\tat com.bad.BadEconomy.onEnable(BadEconomy.java:18)",
      ]);
      expect(pluginErr.category).toBe("plugin_or_mod_error");
      expect(pluginErr.suspectedComponents).toContain("BadEconomy");
    } finally {
      await fiber.dispose();
    }
  });
});
