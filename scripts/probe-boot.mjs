/**
 * Cordis 宿主启动探针（scripts/probe-boot.mjs）
 * 职责：在隔离临时目录中装配完整的 local-web Bundle，真实验证 Cordis 4.1 全部核心与运维插件加载、
 *       服务注入（inject）与卸载清理（dispose）链路，专门在早期捕获启动期装配错误。
 * 运行环境：Node.js 22+（通过 `pnpm probe:boot` 执行）。
 */

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Context } from "@deepseek-ai/cordis";
import localWebBundle from "../packages/bundle/local-web/src/index.ts";

// 期望随 local-web Bundle 完整挂载的全部核心服务名称清单。
const EXPECTED_SERVICES = [
  "sandbox",
  "controlStore",
  "javaManager",
  "snapshot",
  "logAnalyzer",
  "watchdog",
  "minecraft",
  "mcp",
  "aiAssistant",
];

/**
 * 启动探针主流程：创建隔离数据根 -> 挂载 Bundle -> 验证全部 5 项服务 -> 卸载清理并删除临时目录。
 */
async function runBootProbe() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "ai-game-server-probe-"));
  const ctx = new Context();
  let bundleFiber = null;

  try {
    bundleFiber = ctx.plugin(localWebBundle, { dataRoot: tempRoot });
    await bundleFiber;

    // 等待多层 inject 依赖链（如 sandbox -> snapshot -> watchdog）全部就绪。
    await new Promise((resolveReady, rejectReady) => {
      const timer = setTimeout(() => {
        const missingNow = EXPECTED_SERVICES.filter((name) => !ctx.get(name));
        rejectReady(new Error(`local-web Bundle 等待服务就绪超时，缺少：${missingNow.join(", ")}`));
      }, 2000);
      ctx.inject(EXPECTED_SERVICES, () => {
        clearTimeout(timer);
        resolveReady();
      });
    });

    const missing = EXPECTED_SERVICES.filter((name) => !ctx.get(name));
    if (missing.length > 0) {
      throw new Error(`local-web Bundle 缺少核心服务：${missing.join(", ")}`);
    }

    // 抽检路径沙箱拦截能力，确认安全底座处于激活状态。
    let blocked = false;
    try {
      ctx.get("sandbox").resolveInside(tempRoot, "../escape.txt");
    } catch {
      blocked = true;
    }
    if (!blocked) {
      throw new Error("安全校验失败：路径穿越未被沙箱拦截");
    }

    console.log(
      `[probe:boot] 启动探针通过：Cordis 4.1 与 local-web Bundle 全部 ${EXPECTED_SERVICES.length} 项服务装配正常（${EXPECTED_SERVICES.join(", ")}）。`,
    );
  } finally {
    if (bundleFiber) {
      await bundleFiber.dispose();
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

await runBootProbe();
