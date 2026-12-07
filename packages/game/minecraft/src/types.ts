/**
 * Minecraft 游戏插件内部类型定义（packages/game/minecraft/src/types.ts）
 * 职责：定义核心下载发布结构、核心提供器接口、环境检测、健康检查与沙箱文件/指令返回结构。
 * 运行环境：Host / Node.js 22+。
 */

import type { spawn as nodeSpawn } from "node:child_process";
import type {
  MinecraftCoreCategory,
  MinecraftCoreInfo,
  MinecraftInstanceSummary,
} from "@ai-game-server/core-contracts";

export type Fetcher = (input: string | URL, init?: RequestInit) => Promise<Response>;
export type SpawnProcess = typeof nodeSpawn;

/** 某个 Minecraft 核心版本的官方构建发布信息（附强制哈希校验信息）。 */
export interface MinecraftCoreRelease {
  core: string;
  category: MinecraftCoreCategory;
  minecraftVersion: string;
  minimumJava: number;
  build: string | number;
  channel: string;
  fileName: string;
  url: string;
  checksum: string;
  checksumAlgorithm: "sha1" | "sha256";
  fileSize?: number;
  supportStatus?: string;
}

/** 服务端核心提供器抽象（Paper / Vanilla 及后续扩展）。 */
export interface MinecraftCoreProvider {
  readonly info: MinecraftCoreInfo;
  readonly readyLogMarker: string;
  readonly stopCommand: string;
  listVersions(): Promise<string[]>;
  getRelease(minecraftVersion: string): Promise<MinecraftCoreRelease>;
  buildLaunchArgs(instance: MinecraftInstanceSummary): string[];
}

/** 本机 Java 运行环境检查结果。 */
export interface MinecraftEnvironment {
  core: string;
  minecraftVersion: string;
  javaAvailable: boolean;
  javaMajor: number | null;
  javaVersionText: string;
  requiredJava: number;
  compatible: boolean;
}

/** 单个实例的进程与端口健康检查结果。 */
export interface MinecraftHealth {
  instanceId: string;
  core: string;
  category: MinecraftCoreCategory;
  processRunning: boolean;
  tcpReachable: boolean;
  state: "created" | "running" | "stopped" | "failed" | "unknown";
  pid?: number;
  message: string;
}

/** 创建 Minecraft 实例的输入参数（要求用户显式同意 EULA）。 */
export interface MinecraftCreateInput {
  instanceId: string;
  core: string;
  minecraftVersion: string;
  port: number;
  minRamMb: number;
  maxRamMb: number;
  eulaAccepted: true;
}

/** 日志尾部读取结果。 */
export interface MinecraftLogTailResult {
  instanceId: string;
  source: "memory" | "latest.log" | "empty";
  lines: string[];
  totalMatched: number;
}

/** 沙箱内配置文件只读结果。 */
export interface MinecraftFileReadResult {
  instanceId: string;
  relativePath: string;
  content: string;
  truncated: boolean;
}

/** 沙箱内配置文件写入结果（覆盖前自动生成 `.backups/` 快照）。 */
export interface MinecraftFileWriteResult {
  instanceId: string;
  relativePath: string;
  bytes: number;
  backupPath?: string;
}

/** 控制台单行指令发送结果。 */
export interface MinecraftCommandResult {
  instanceId: string;
  command: string;
  sentAt: string;
}
