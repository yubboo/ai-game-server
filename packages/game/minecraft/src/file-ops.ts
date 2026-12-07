/**
 * 实例沙箱配置文件读写辅助模块（packages/game/minecraft/src/file-ops.ts）
 * 职责：在路径沙箱内提供配置文件只读与安全写入能力，强制白名单扩展名、禁止修改 `eula.txt` 与 `instance.json`，
 *       并在覆盖已有配置文件前自动向 `.backups/` 生成时间戳快照备份。
 * 运行环境：Host / Node.js 22+。
 */

import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, normalize } from "node:path";
import type { MinecraftFileReadResult, MinecraftFileWriteResult } from "./types.js";

const MAX_SANDBOX_READ_BYTES = 256 * 1024;
const MAX_SANDBOX_WRITE_BYTES = 512 * 1024;
const ALLOWED_WRITE_EXTENSIONS = new Set([".properties", ".yml", ".yaml", ".json", ".toml", ".txt"]);
const FORBIDDEN_WRITE_FILES = new Set(["eula.txt", "instance.json"]);

/** 路径解析函数签名：由外层运行时结合 SandboxService 绑定实例根目录。 */
export type ResolveInstancePath = (relativePath: string) => string;

/**
 * 读取实例沙箱内的普通文本文件（超大文件自动截断至 256 KB，避免撑爆响应与上下文）。
 */
export async function readSandboxedConfig(
  instanceId: string,
  relativePath: string,
  resolvePath: ResolveInstancePath,
): Promise<MinecraftFileReadResult> {
  const fullPath = resolvePath(relativePath);
  const info = await stat(fullPath);
  if (!info.isFile()) {
    throw new Error("目标路径不是普通文件");
  }
  const raw = await readFile(fullPath);
  const truncated = raw.byteLength > MAX_SANDBOX_READ_BYTES;
  const slice = truncated ? raw.subarray(0, MAX_SANDBOX_READ_BYTES) : raw;
  return {
    instanceId,
    relativePath: normalize(relativePath).replace(/\\/g, "/"),
    content: slice.toString("utf8"),
    truncated,
  };
}

/**
 * 安全写入实例沙箱内配置文件：
 * 1. 仅放行白名单扩展名（.properties / .yml / .yaml / .json / .toml / .txt）；
 * 2. 强制拦截受保护文件（eula.txt、instance.json）；
 * 3. 若目标文件已存在，覆盖前先备份至 `.backups/<name>.<timestamp>.bak`。
 */
export async function writeSandboxedConfig(
  instanceId: string,
  relativePath: string,
  content: string,
  resolvePath: ResolveInstancePath,
): Promise<MinecraftFileWriteResult> {
  const normalizedRel = normalize(relativePath.trim()).replace(/\\/g, "/");
  const lowerRel = normalizedRel.toLowerCase();
  const extIdx = lowerRel.lastIndexOf(".");
  const ext = extIdx >= 0 ? lowerRel.slice(extIdx) : "";
  if (!ALLOWED_WRITE_EXTENSIONS.has(ext)) {
    throw new Error(`不允许写入该类型文件（仅允许 ${[...ALLOWED_WRITE_EXTENSIONS].join(" / ")} 配置文件）`);
  }

  const baseName = lowerRel.split("/").pop() ?? "";
  if (FORBIDDEN_WRITE_FILES.has(baseName)) {
    throw new Error(`禁止通过通用配置写入工具修改受保护文件 ${baseName}`);
  }

  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_SANDBOX_WRITE_BYTES) {
    throw new Error(`配置文件超出写入大小上限（最大 ${Math.round(MAX_SANDBOX_WRITE_BYTES / 1024)} KB）`);
  }

  const fullPath = resolvePath(normalizedRel);
  let backupPath: string | undefined;
  try {
    const info = await stat(fullPath);
    if (info.isFile()) {
      const backupsDir = resolvePath(".backups");
      await mkdir(backupsDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const safeName = normalizedRel.replace(/[^a-zA-Z0-9._-]/g, "_");
      const backupRel = `.backups/${safeName}.${stamp}.bak`;
      const backupFull = resolvePath(backupRel);
      const existing = await readFile(fullPath);
      await writeFile(backupFull, existing);
      backupPath = backupRel;
    }
  } catch {
    // 首次新建配置文件时无需生成旧备份。
  }

  await mkdir(dirname(fullPath), { recursive: true });
  await writeFile(fullPath, content, "utf8");
  return {
    instanceId,
    relativePath: normalizedRel,
    bytes,
    ...(backupPath ? { backupPath } : {}),
  };
}
