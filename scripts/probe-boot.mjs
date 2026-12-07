/**
 * Cordis 宿主启动探针（scripts/probe-boot.mjs）
 * 职责：在隔离临时目录中装配完整的 local-web Bundle，真实验证 Cordis 4.1 插件加载、
 *       服务注入（inject）与卸载清理（dispose）链路，专门在早期捕获启动期装配错误。
 * 运行环境：Node.js 22+（通过 `pnpm probe:boot` 执行）。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import localWebBundle from "../packages/bundle/local-web/src/index.ts";

/**
 * 启动探针主流程：创建隔离数据根 -> 挂载 Bundle -> 验证核心服务 -> 卸载清理并删除临时目录。
 */
async function runBootProbe() {
  // 在系统临时目录下创建隔离数据目录，避免污染仓库或真实用户目录。
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ai-game-server-probe-"));
  const ctx = new Context();
  let bundleFiber = null;

  try {
    // 挂载 local-web 装配包并等待 Fiber 进入 ACTIVE 就绪态，触发全部子插件初始化。
    bundleFiber = ctx.plugin(localWebBundle, { dataRoot: tempRoot });
    await bundleFiber;

    // 验证核心路径沙箱服务已成功提供，且能正确解析合法路径并拦截路径穿越。
    const sandbox = ctx.get("sandbox");
    if (!sandbox) {
      throw new Error("核心服务 sandbox 未能随 local-web Bundle 正常挂载");
    }

    const resolved = sandbox.resolveInside(tempRoot, "instances/mc-01/server.properties");
    if (!resolved.startsWith(tempRoot)) {
      throw new Error(`路径解析结果异常：${resolved}`);
    }

    let blocked = false;
    try {
      sandbox.resolveInside(tempRoot, "../escape.txt");
    } catch {
      blocked = true;
    }

    if (!blocked) {
      throw new Error("安全校验失败：路径穿越未被沙箱拦截");
    }

    console.log(`[probe:boot] 启动探针通过：Cordis 4.1 与 local-web Bundle 装配正常（数据根：${tempRoot}）。`);
  } finally {
    // 无论成功或失败，必须触发 Cordis Fiber 卸载清理并删除临时目录，确保零残留。
    if (bundleFiber) {
      await bundleFiber.dispose();
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

await runBootProbe();
