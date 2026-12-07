/**
 * 规划中 Minecraft 核心目录清单（packages/game/minecraft/src/cores/catalog.ts）
 * 职责：声明后续逐步接入的插件端、模组端、混合端与群组代理端元信息，供前端核心目录展示。
 * 运行环境：Host / Node.js 22+。
 */

import type { MinecraftCoreInfo } from "@ai-game-server/core-contracts";

export const PLANNED_MINECRAFT_CORES: MinecraftCoreInfo[] = [
  {
    id: "purpur",
    name: "Purpur",
    category: "plugin",
    description: "基于 Paper 的高可配置插件端（计划接入）",
    supportsPlugins: true,
    supportsMods: false,
    isProxy: false,
    implemented: false,
  },
  {
    id: "folia",
    name: "Folia",
    category: "plugin",
    description: "PaperMC 多线程区域化插件端（计划接入）",
    supportsPlugins: true,
    supportsMods: false,
    isProxy: false,
    implemented: false,
  },
  {
    id: "fabric",
    name: "Fabric",
    category: "modded",
    description: "轻量级现代 Minecraft 模组加载器（计划接入）",
    supportsPlugins: false,
    supportsMods: true,
    isProxy: false,
    implemented: false,
  },
  {
    id: "neoforge",
    name: "NeoForge",
    category: "modded",
    description: "现代 Forge 分支模组服务端（计划接入）",
    supportsPlugins: false,
    supportsMods: true,
    isProxy: false,
    implemented: false,
  },
  {
    id: "forge",
    name: "Forge",
    category: "modded",
    description: "经典 Minecraft 模组服务端（计划接入）",
    supportsPlugins: false,
    supportsMods: true,
    isProxy: false,
    implemented: false,
  },
  {
    id: "arclight",
    name: "Arclight",
    category: "hybrid",
    description: "同时支持插件与模组的混合服务端（计划接入）",
    supportsPlugins: true,
    supportsMods: true,
    isProxy: false,
    implemented: false,
  },
  {
    id: "velocity",
    name: "Velocity",
    category: "proxy",
    description: "PaperMC 高性能群组代理端（计划接入）",
    supportsPlugins: true,
    supportsMods: false,
    isProxy: true,
    implemented: false,
  },
];
