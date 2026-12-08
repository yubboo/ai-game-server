/**
 * @ai-game-server/bundle-local-web 本地 Web 形态装配插件（packages/bundle/local-web/src/index.ts）
 * 职责：把本地 Windows / Linux 运行形态所需的全部 Cordis 插件按顺序组合装配，
 *       使上层 apps/cli 或探针脚本只需挂载这一个 Bundle 即可拉起完整服务。
 * 运行环境：Host / Node.js 22+。
 */

import path from "node:path";
import { type Context, type Plugin } from "@deepseek-ai/cordis";
import aiAssistantPlugin from "@ai-game-server/api-ai-assistant";
import mcpPlugin from "@ai-game-server/api-mcp";
import controlStorePlugin from "@ai-game-server/core-control-store";
import sandboxPlugin from "@ai-game-server/core-sandbox";
import minecraftPlugin from "@ai-game-server/game-minecraft";
import logAnalyzerPlugin from "@ai-game-server/ops-log-analyzer";
import snapshotPlugin from "@ai-game-server/ops-snapshot";
import watchdogPlugin from "@ai-game-server/ops-watchdog";
import javaManagerPlugin from "@ai-game-server/runtime-java-manager";

/**
 * local-web 装配配置：声明数据持久化根目录等运行期基础参数。
 */
export interface LocalWebBundleConfig {
  /** 软件数据根目录（存放实例、快照与运行期配置），默认为当前工作目录下的 data/。 */
  dataRoot: string;
}

/**
 * local-web Cordis 装配插件本体。
 * 实现逻辑：
 * 1. 按依赖层级依次挂载安全底座（core-sandbox）、控制状态存储（core-control-store）与 Minecraft 游戏包（game-minecraft）；
 * 2. 所有子插件随当前 Context 生命周期自动卸载并优雅关闭运行中的游戏服进程。
 */
const localWebBundle: Plugin.Object<LocalWebBundleConfig> = {
  name: "bundle-local-web",
  apply(ctx: Context, config: LocalWebBundleConfig) {
    ctx.plugin(sandboxPlugin);
    ctx.plugin(controlStorePlugin);
    ctx.plugin(javaManagerPlugin, { dataRoot: config.dataRoot });
    ctx.plugin(snapshotPlugin, { dataRoot: config.dataRoot });
    ctx.plugin(logAnalyzerPlugin);
    ctx.plugin(watchdogPlugin);
    ctx.plugin(minecraftPlugin, {
      instancesRoot: path.join(config.dataRoot, "instances"),
    });
    ctx.plugin(mcpPlugin, { dataRoot: config.dataRoot });
    ctx.plugin(aiAssistantPlugin, { dataRoot: config.dataRoot });
  },
};

export default localWebBundle;
