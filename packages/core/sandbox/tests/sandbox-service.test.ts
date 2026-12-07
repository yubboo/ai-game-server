/**
 * @ai-game-server/core-sandbox 单元测试（packages/core/sandbox/tests/sandbox-service.test.ts）
 * 职责：验证 Cordis 4.1 插件注册、服务获取（ctx.get 与下游 inject 注入）、卸载清理，
 *       以及路径沙箱在正常路径、目录穿越、前缀欺骗、空字节注入等边界场景下的拦截准确性。
 * 运行环境：Vitest / Node.js 22+。
 */

import path from "node:path";
import { Context, type Fiber } from "@deepseek-ai/cordis";
import { afterEach, describe, expect, it } from "vitest";
import sandboxPlugin, { PathTraversalError } from "../src/index.ts";

describe("SandboxService (Cordis 核心路径沙箱插件)", () => {
  let activeFiber: Fiber | null = null;

  // 每条用例结束后通过 Cordis Fiber 卸载插件，验证清理流程不会报错或残留服务引用。
  afterEach(async () => {
    if (activeFiber) {
      await activeFiber.dispose();
      activeFiber = null;
    }
  });

  // 正常路径与依赖注入校验：验证 ctx.get("sandbox") 与下游声明 inject:["sandbox"] 均可正常调用。
  it("能够通过 Cordis 挂载、被下游插件 inject 注入并放行沙箱内合法路径", async () => {
    const ctx = new Context();
    activeFiber = ctx.plugin(sandboxPlugin);
    await activeFiber;

    const rootDir = path.resolve("data", "instances", "mc-survival");
    const sandbox = ctx.get("sandbox");
    expect(sandbox).toBeDefined();

    const resolved = sandbox!.resolveInside(rootDir, "config/paper-global.yml");
    expect(resolved).toBe(path.join(rootDir, "config", "paper-global.yml"));
    expect(sandbox!.isInside(rootDir, ".")).toBe(true);

    // 验证下游插件通过 inject:["sandbox"] 可直接访问强类型 ctx.sandbox。
    let injectedOk = false;
    await ctx.inject(["sandbox"], (injectedCtx) => {
      injectedOk = injectedCtx.sandbox.isInside(rootDir, "server.properties");
    });
    expect(injectedOk).toBe(true);
  });

  // 经典 ../ 穿越与同前缀目录欺骗（如 mc-survival-evil）必须全部被拦截。
  it("能够拦截 ../ 路径穿越与同前缀兄弟目录欺骗", async () => {
    const ctx = new Context();
    activeFiber = ctx.plugin(sandboxPlugin);
    await activeFiber;

    const rootDir = path.resolve("data", "instances", "mc-survival");
    const sandbox = ctx.get("sandbox")!;

    expect(() => sandbox.resolveInside(rootDir, "../secret.json")).toThrow(PathTraversalError);
    expect(() => sandbox.resolveInside(rootDir, "../mc-survival-evil/a.txt")).toThrow(
      PathTraversalError,
    );
    expect(sandbox.isInside(rootDir, "../../etc/passwd")).toBe(false);
  });

  // 空字节注入防护：防止恶意文件名绕过路径前缀检查。
  it("能够拦截包含空字节的非法路径", async () => {
    const ctx = new Context();
    activeFiber = ctx.plugin(sandboxPlugin);
    await activeFiber;

    const rootDir = path.resolve("data", "instances", "mc-survival");
    const sandbox = ctx.get("sandbox")!;

    expect(() => sandbox.resolveInside(rootDir, "server.properties\0.txt")).toThrow(
      PathTraversalError,
    );
  });
});
