/**
 * @ai-game-server/ops-snapshot 变更前快照与回滚 Cordis 插件（packages/ops/snapshot/src/index.ts）
 * 职责：落实规则 02 的「变更前必快照」铁律，为游戏实例配置与插件目录提供轻量快照创建、
 *       历史列表查询与沙箱安全回滚能力。
 * 运行环境：Host / Node.js 22+（依赖 `ctx.sandbox` 校验所有实例与快照路径边界）。
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { type Context, Service } from "@deepseek-ai/cordis";
import "@ai-game-server/core-sandbox";

declare module "@deepseek-ai/cordis" {
  interface Context {
    snapshot: SnapshotService;
  }
}

/**
 * 快照插件配置：指定持久化数据根目录。
 */
export interface SnapshotPluginConfig {
  /** 软件数据根目录，快照存储在 `<dataRoot>/snapshots/<instanceId>/<snapshotId>/`。 */
  dataRoot?: string;
}

/**
 * 单个快照的持久化元数据清单（写入 `snapshot.json`）。
 */
export interface SnapshotRecord {
  id: string;
  instanceId: string;
  reason: string;
  createdAt: string;
  files: string[];
}

/**
 * 校验实例 ID 与快照 ID 仅包含安全字符（字母、数字、短横线、下划线），彻底封堵目录穿越。
 */
function assertSafeId(value: string, label: string): void {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(value)) {
    throw new Error(`非法 ${label}：${value}`);
  }
}

/**
 * 生成按时间排序且全局唯一的快照编号（例如 `20261208-081530-a1b2`）。
 */
function generateSnapshotId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "-",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

/**
 * 快照与回滚核心 Cordis 服务（挂载于 `ctx.snapshot`）。
 */
export class SnapshotService extends Service {
  static inject = ["sandbox"] as const;

  private readonly snapshotsRoot: string;

  constructor(ctx: Context, config: SnapshotPluginConfig = {}) {
    super(ctx, "snapshot");
    const dataRoot = path.resolve(config.dataRoot ?? path.join(process.cwd(), "data"));
    this.snapshotsRoot = path.join(dataRoot, "snapshots");
  }

  /**
   * 为指定实例创建轻量配置快照：
   * 1. 校验每个待备份相对路径严格位于 `instanceDir` 沙箱内；
   * 2. 将实际存在的文件/目录复制到 `<snapshotsRoot>/<instanceId>/<snapshotId>/files/`；
   * 3. 写入 `snapshot.json` 清单，供后续查询与精准回滚。
   */
  async createSnapshot(options: {
    instanceId: string;
    instanceDir: string;
    includes: readonly string[];
    reason: string;
  }): Promise<SnapshotRecord> {
    assertSafeId(options.instanceId, "instanceId");
    const sandbox = this.ctx.sandbox;
    const snapshotId = generateSnapshotId();
    const snapshotDir = sandbox.resolveInside(this.snapshotsRoot, path.join(options.instanceId, snapshotId));
    const filesDir = path.join(snapshotDir, "files");

    await fs.mkdir(filesDir, { recursive: true });
    const backedUp: string[] = [];

    for (const rel of options.includes) {
      const normalizedRel = rel.replaceAll("\\", "/").replace(/^\/+/, "").replace(/\/+$/, "");
      if (!normalizedRel) continue;

      const sourcePath = sandbox.resolveInside(options.instanceDir, normalizedRel);
      const destPath = sandbox.resolveInside(filesDir, normalizedRel);

      try {
        await fs.access(sourcePath);
      } catch {
        // 尚未生成的配置文件（如首次开服前）跳过即可，不阻塞快照创建。
        continue;
      }

      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.cp(sourcePath, destPath, { recursive: true, force: true });
      backedUp.push(normalizedRel);
    }

    const record: SnapshotRecord = {
      id: snapshotId,
      instanceId: options.instanceId,
      reason: options.reason,
      createdAt: new Date().toISOString(),
      files: backedUp,
    };

    await fs.writeFile(path.join(snapshotDir, "snapshot.json"), JSON.stringify(record, null, 2), "utf8");
    return record;
  }

  /**
   * 列出指定实例的全部快照记录（按创建时间从新到旧排序）。
   */
  async listSnapshots(instanceId: string): Promise<SnapshotRecord[]> {
    assertSafeId(instanceId, "instanceId");
    const instSnapshotsDir = this.ctx.sandbox.resolveInside(this.snapshotsRoot, instanceId);

    let entries: string[];
    try {
      entries = await fs.readdir(instSnapshotsDir);
    } catch {
      return [];
    }

    const records: SnapshotRecord[] = [];
    for (const entry of entries) {
      const manifestPath = path.join(instSnapshotsDir, entry, "snapshot.json");
      try {
        const raw = await fs.readFile(manifestPath, "utf8");
        records.push(JSON.parse(raw) as SnapshotRecord);
      } catch {
        // 忽略残缺快照目录，避免单个损坏清单影响列表展示。
      }
    }

    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * 将指定快照回滚恢复到实例目录：所有目标路径均经 `ctx.sandbox` 二次校验。
   */
  async restoreSnapshot(options: {
    instanceId: string;
    instanceDir: string;
    snapshotId: string;
  }): Promise<{ snapshot: SnapshotRecord; restoredFiles: string[] }> {
    assertSafeId(options.instanceId, "instanceId");
    assertSafeId(options.snapshotId, "snapshotId");

    const sandbox = this.ctx.sandbox;
    const snapshotDir = sandbox.resolveInside(
      this.snapshotsRoot,
      path.join(options.instanceId, options.snapshotId),
    );
    const manifestRaw = await fs.readFile(path.join(snapshotDir, "snapshot.json"), "utf8");
    const snapshot = JSON.parse(manifestRaw) as SnapshotRecord;
    const filesDir = path.join(snapshotDir, "files");

    for (const rel of snapshot.files) {
      const srcPath = sandbox.resolveInside(filesDir, rel);
      const destPath = sandbox.resolveInside(options.instanceDir, rel);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.cp(srcPath, destPath, { recursive: true, force: true });
    }

    return { snapshot, restoredFiles: snapshot.files };
  }
}

/**
 * Cordis 插件函数入口：按 DSH 约定默认导出并声明 `inject`。
 */
export function snapshotPlugin(ctx: Context, config: SnapshotPluginConfig = {}): void {
  new SnapshotService(ctx, config);
}

snapshotPlugin.inject = ["sandbox"] as const;

export default snapshotPlugin;
