/**
 * @ai-game-server/host-web-server 单元测试（packages/host/web-server/tests/web-server.test.ts）
 * 职责：验证公网监听安全门禁、Cordis 装配启动、/api/health 与 /api/system 真实 HTTP 响应及优雅关闭。
 * 运行环境：Vitest / Node.js 22+。
 */

import { afterEach, describe, expect, it } from "vitest";
import {
  assertNetworkSecurityGate,
  startWeb,
  type RunningWebServer,
} from "../src/index.ts";

describe("host-web-server (Web 宿主服务与安全门禁)", () => {
  let running: RunningWebServer | null = null;

  afterEach(async () => {
    if (running) {
      await running.stop();
      running = null;
    }
  });

  // 安全门禁校验：无凭据绑定 0.0.0.0 必须拒绝；补齐密码与 Token 后允许放行。
  it("能够拦截无凭据的公网 0.0.0.0 监听请求", () => {
    expect(() => assertNetworkSecurityGate({ host: "0.0.0.0" })).toThrow(/安全门禁拦截/);
    expect(() =>
      assertNetworkSecurityGate({
        host: "0.0.0.0",
        adminPassword: "strong-password-123",
        mcpToken: "0123456789abcdef0123456789abcdef",
      }),
    ).not.toThrow();
  });

  // 真实 HTTP 冒烟测试：在随机空闲端口启动宿主，验证健康检查与系统信息接口正常返回。
  it("能够在 127.0.0.1 启动并响应 /api/health 与 /api/system", async () => {
    running = await startWeb({ host: "127.0.0.1", port: 0 });

    const healthRes = await fetch(`${running.url}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      ok: boolean;
      service: string;
      cordis: { sandboxReady: boolean };
    };
    expect(health.ok).toBe(true);
    expect(health.service).toBe("ai-game-server");
    expect(health.cordis.sandboxReady).toBe(true);

    const sysRes = await fetch(`${running.url}/api/system`);
    expect(sysRes.status).toBe(200);
    const sys = (await sysRes.json()) as { platform: string; listen: { host: string; port: number } };
    expect(sys.platform).toBe(process.platform);
    expect(sys.listen.host).toBe("127.0.0.1");
    expect(sys.listen.port).toBe(running.port);
  });
});
