/**
 * Minecraft 进程与下载校验辅助模块（packages/game/minecraft/src/process-utils.ts）
 * 职责：封装 Java 版本检测、TCP 端口探活、核心 Jar 流式哈希下载校验与优雅停服信号控制，
 *       保持 runtime.ts 聚焦于实例生命周期编排。
 * 运行环境：Host / Node.js 22+。
 */

import { createHash } from "node:crypto";
import type { ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { createConnection } from "node:net";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Fetcher, MinecraftCoreRelease, SpawnProcess } from "./types.js";

const SERVER_DOWNLOAD_USER_AGENT = "ai-game-server/0.1.0 (Minecraft server manager)";

/** 从 `java -version` 输出中解析主版本号（兼容旧版 `1.8` 与现代 `17`/`21`）。 */
export function parseJavaMajor(text: string): number | null {
  const match = text.match(/(?:openjdk|java) version "([^"]+)"|(?:openjdk|java) ([0-9][^\s]*)/i);
  const version = match?.[1] ?? match?.[2];
  if (!version) return null;
  const legacy = version.match(/^1\.(\d+)/);
  if (legacy) return Number(legacy[1]);
  const major = version.match(/^(\d+)/);
  return major ? Number(major[1]) : null;
}

/** 校验实例 ID 合法性（仅允许字母、数字、连字符与下划线，防路径注入）。 */
export function isSafeInstanceId(value: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(value);
}

/** 按关键字对服务端标准输出行进行日志级别分类。 */
export function classifyLogLevel(line: string): "info" | "warn" | "error" {
  if (/\b(ERROR|FATAL|Exception|Caused by:)\b/i.test(line)) return "error";
  if (/\bWARN(ING)?\b/i.test(line)) return "warn";
  return "info";
}

/** 执行 `java -version` 并收集标准输出/错误输出文本。 */
export async function readJavaVersion(spawnProcess: SpawnProcess): Promise<{ code: number; text: string }> {
  return new Promise((resolveJava) => {
    let text = "";
    const child = spawnProcess("java", ["-version"], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      child.kill();
      resolveJava({ code: -1, text: "Java version check timed out" });
    }, 8_000);
    const collect = (chunk: Buffer) => {
      text += chunk.toString("utf8");
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.once("error", (error) => {
      clearTimeout(timer);
      resolveJava({ code: -1, text: error.message });
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveJava({ code: code ?? -1, text });
    });
  });
}

/** 探测本机 TCP 端口是否已处于监听可达状态。 */
export async function probeLocalPort(port: number): Promise<boolean> {
  return new Promise((resolveProbe) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const finish = (reachable: boolean) => {
      socket.destroy();
      resolveProbe(reachable);
    };
    socket.setTimeout(1_000);
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.once("timeout", () => finish(false));
  });
}

/** 流式下载服务端核心并强制校验文件体积与 SHA-256 / SHA-1 摘要。 */
export async function downloadVerifiedJar(
  fetcher: Fetcher,
  release: MinecraftCoreRelease,
  targetPath: string,
): Promise<void> {
  const response = await fetcher(release.url, {
    headers: { "User-Agent": SERVER_DOWNLOAD_USER_AGENT },
  });
  if (!response.ok || !response.body) {
    throw new Error(`服务端核心下载失败，HTTP ${response.status}`);
  }

  const hash = createHash(release.checksumAlgorithm);
  let downloadedBytes = 0;
  const hashTap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      downloadedBytes += chunk.length;
      callback(null, chunk);
    },
  });

  await pipeline(
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
    hashTap,
    createWriteStream(targetPath, { flags: "wx" }),
  );

  const digest = hash.digest("hex");
  if (release.fileSize !== undefined && downloadedBytes !== release.fileSize) {
    throw new Error(`下载文件大小校验失败（预期 ${release.fileSize} 字节，实际 ${downloadedBytes} 字节）`);
  }
  if (digest !== release.checksum) {
    const checksumName = release.checksumAlgorithm === "sha256" ? "SHA-256" : "SHA-1";
    throw new Error(`下载文件 ${checksumName} 校验失败，已中止安装`);
  }
}

/** 优雅关闭子进程：优先通过 stdin 发送停服指令，超时后依次降级为 SIGTERM / SIGKILL。 */
export async function terminateChildProcess(
  child: ChildProcess,
  stopCommand: string,
  stopTimeoutMs: number,
): Promise<void> {
  if (child.exitCode !== null) return;
  await new Promise<void>((resolveExit) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(gracefulTimer);
      clearTimeout(forceTimer);
      resolveExit();
    };
    child.once("exit", finish);
    try {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) {
        child.stdin.write(`${stopCommand}\n`);
      }
    } catch {
      // 回退至超时信号终止。
    }
    const gracefulTimer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGTERM");
    }, stopTimeoutMs);
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      finish();
    }, stopTimeoutMs + 5_000);
  });
}
