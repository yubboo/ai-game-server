/**
 * @ai-game-server/game-minecraft Cordis 插件入口（packages/game/minecraft/src/index.ts）
 * 职责：将 MinecraftRuntime 包装为 Cordis Service（挂载至 `ctx.minecraft`），
 *       自动对接 `ctx.controlStore` 日志总线并在插件卸载时优雅关闭所有运行中实例。
 * 运行环境：Host / Node.js 22+。
 */

import path from "node:path";
import { type Context, type Plugin, Service } from "@deepseek-ai/cordis";
import "@ai-game-server/core-control-store";
import { MinecraftRuntime } from "./runtime.js";

export * from "./types.js";
export * from "./runtime.js";
export * from "./cores/paper.js";
export * from "./cores/vanilla.js";
export * from "./cores/catalog.js";

// 向 Cordis 全局 Context 注册 `ctx.minecraft` 服务类型。
declare module "@deepseek-ai/cordis" {
  interface Context {
    minecraft: MinecraftService;
  }
}

/** Minecraft 插件配置项。 */
export interface MinecraftPluginConfig {
  /** 实例数据根目录（默认 `<dataRoot>/instances`）。 */
  instancesRoot: string;
}

/**
 * Cordis Minecraft 服务包装器：负责运行时实例的挂载与优雅销毁。
 */
export class MinecraftService extends Service {
  readonly runtime: MinecraftRuntime;

  constructor(ctx: Context, config: MinecraftPluginConfig) {
    super(ctx, "minecraft");
    this.runtime = new MinecraftRuntime(path.resolve(config.instancesRoot), {
      onLog: (instanceId, line, level) => {
        ctx.get("controlStore")?.appendLog({
          instanceId,
          source: "minecraft",
          level,
          line,
        });
      },
    });

    // 插件卸载时优雅停止所有运行中的游戏服务端进程。
    ctx.effect(() => () => {
      void this.runtime.dispose();
    });
  }
}

/**
 * Cordis 插件默认导出入口。
 */
const minecraftPlugin: Plugin.Object<MinecraftPluginConfig> = {
  name: "game-minecraft",
  inject: ["sandbox", "controlStore"],
  apply(ctx: Context, config: MinecraftPluginConfig) {
    new MinecraftService(ctx, config);
  },
};

export default minecraftPlugin;
