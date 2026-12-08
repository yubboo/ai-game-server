/**
 * @ai-game-server/ops-watchdog 0-Token 崩溃守护、熔断与自动回滚插件（packages/ops/watchdog/src/index.ts）
 * 职责：对任意游戏实例提供滑动窗口崩溃计数、指数退避重启、连续崩溃熔断与变更失败自动回滚，
 *       并与 `ctx.snapshot`、`ctx.logAnalyzer` 协同产出结构化故障报告。
 * 运行环境：Host / Node.js 22+（不写死任何单一游戏逻辑）。
 */

import { type Context, Service } from "@deepseek-ai/cordis";
import "@ai-game-server/ops-log-analyzer";
import type { CrashAnalysisReport } from "@ai-game-server/ops-log-analyzer";
import "@ai-game-server/ops-snapshot";

declare module "@deepseek-ai/cordis" {
  interface Context {
    watchdog: WatchdogService;
  }
}

/**
 * 看门狗运行状态枚举。
 */
export type WatchdogStatus =
  | "idle"
  | "monitoring"
  | "restarting"
  | "circuit_open"
  | "rolled_back";

/**
 * 单个实例的看门狗策略参数。
 */
export interface WatchdogPolicy {
  /** 滑动统计窗口长度（毫秒），默认 5 分钟。 */
  windowMs?: number;
  /** 窗口内触发熔断的最大崩溃次数，默认 3 次。 */
  maxCrashesBeforeTrip?: number;
  /** 首次指数退避重启的基础延迟（毫秒），默认 2 秒。 */
  baseBackoffMs?: number;
  /** 指数退避重启延迟上限（毫秒），默认 60 秒。 */
  maxBackoffMs?: number;
  /** 启动后的健康观察窗口（毫秒），窗口内无崩溃则确认稳定，默认 60 秒。 */
  healthWindowMs?: number;
}

/**
 * 向外暴露的只读实例看门狗状态快照。
 */
export interface WatchdogInstanceSnapshot {
  instanceId: string;
  status: WatchdogStatus;
  consecutiveCrashes: number;
  maxCrashesBeforeTrip: number;
  windowMs: number;
  pendingRollbackSnapshotId?: string;
  lastCrashReason?: string;
  lastCrashReport?: CrashAnalysisReport;
  lastRollback?: {
    snapshotId: string;
    restoredFiles: string[];
    rolledBackAt: string;
  };
  lastActionAt?: string;
}

/**
 * 崩溃上报载荷。
 */
export interface CrashReportInput {
  reason: string;
  exitCode?: number | null;
  duringStartup?: boolean;
  logs?: readonly string[];
  nowMs?: number;
}

/**
 * 崩溃响应钩子（用于由上层运行时执行实际重启，避免 watchdog 反向耦合具体游戏包）。
 */
export interface WatchdogActionHooks {
  onRestart?: () => Promise<void> | void;
}

/**
 * 看门狗对单次崩溃的确定性决策结果。
 */
export type WatchdogDecision =
  | {
      action: "restart";
      attempt: number;
      delayMs: number;
      crashReport?: CrashAnalysisReport;
    }
  | {
      action: "circuit_open";
      consecutiveCrashes: number;
      crashReport?: CrashAnalysisReport;
    }
  | {
      action: "rollback_and_halt";
      snapshotId: string;
      restoredFiles: string[];
      crashReport?: CrashAnalysisReport;
    };

interface InternalEntry {
  instanceId: string;
  status: WatchdogStatus;
  policy: Required<WatchdogPolicy>;
  crashTimestamps: number[];
  consecutiveCrashes: number;
  pendingRollbackSnapshotId?: string;
  pendingInstanceDir?: string;
  lastCrashReason?: string;
  lastCrashReport?: CrashAnalysisReport;
  lastRollback?: {
    snapshotId: string;
    restoredFiles: string[];
    rolledBackAt: string;
  };
  lastActionAt?: string;
  restartTimer?: ReturnType<typeof setTimeout>;
  healthTimer?: ReturnType<typeof setTimeout>;
}

const DEFAULT_POLICY: Required<WatchdogPolicy> = {
  windowMs: 5 * 60 * 1000,
  maxCrashesBeforeTrip: 3,
  baseBackoffMs: 2_000,
  maxBackoffMs: 60_000,
  healthWindowMs: 60_000,
};

/**
 * 0-Token 确定性看门狗 Cordis 服务（挂载于 `ctx.watchdog`）。
 */
export class WatchdogService extends Service {
  static inject = ["snapshot", "logAnalyzer"] as const;

  private readonly entries = new Map<string, InternalEntry>();
  private readonly defaultPolicy: Required<WatchdogPolicy>;

  constructor(ctx: Context, config: WatchdogPolicy = {}) {
    super(ctx, "watchdog");
    this.defaultPolicy = { ...DEFAULT_POLICY, ...config };

    // 插件卸载时清理所有退避重启与健康观察定时器，防止进程残留句柄。
    ctx.effect(() => () => {
      for (const entry of this.entries.values()) {
        this.clearTimers(entry);
      }
      this.entries.clear();
    });
  }

  /** 注册或更新实例的看门狗策略。 */
  registerInstance(instanceId: string, policy: WatchdogPolicy = {}): WatchdogInstanceSnapshot {
    const existing = this.entries.get(instanceId);
    if (existing) {
      existing.policy = { ...existing.policy, ...policy };
      return this.toSnapshot(existing);
    }

    const entry: InternalEntry = {
      instanceId,
      status: "idle",
      policy: { ...this.defaultPolicy, ...policy },
      crashTimestamps: [],
      consecutiveCrashes: 0,
    };
    this.entries.set(instanceId, entry);
    return this.toSnapshot(entry);
  }

  /** 注销实例看门狗并清理其关联定时器。 */
  unregisterInstance(instanceId: string): void {
    const entry = this.entries.get(instanceId);
    if (!entry) return;
    this.clearTimers(entry);
    this.entries.delete(instanceId);
  }

  /**
   * 登记「变更前快照」：若后续在健康观察窗口内启动失败或触发熔断，将自动回滚至该快照。
   */
  markPendingChange(instanceId: string, snapshotId: string, instanceDir: string): WatchdogInstanceSnapshot {
    const entry = this.ensureEntry(instanceId);
    entry.pendingRollbackSnapshotId = snapshotId;
    entry.pendingInstanceDir = instanceDir;
    entry.lastActionAt = new Date().toISOString();
    return this.toSnapshot(entry);
  }

  /**
   * 通知看门狗实例已启动，开始健康观察窗口；窗口内无崩溃则确认稳定并清空待回滚标记。
   */
  notifyStarted(instanceId: string): WatchdogInstanceSnapshot {
    const entry = this.ensureEntry(instanceId);
    this.clearTimers(entry);
    entry.status = "monitoring";
    entry.lastActionAt = new Date().toISOString();

    entry.healthTimer = setTimeout(() => {
      entry.healthTimer = undefined;
      if (entry.status !== "monitoring") return;
      entry.consecutiveCrashes = 0;
      entry.crashTimestamps = [];
      entry.pendingRollbackSnapshotId = undefined;
      entry.pendingInstanceDir = undefined;
      entry.lastActionAt = new Date().toISOString();
    }, entry.policy.healthWindowMs);
    entry.healthTimer.unref?.();

    return this.toSnapshot(entry);
  }

  /**
   * 通知看门狗实例由人工/主动指令正常停服，取消待执行重启并回到空闲状态。
   */
  notifyStoppedManually(instanceId: string): WatchdogInstanceSnapshot {
    const entry = this.ensureEntry(instanceId);
    this.clearTimers(entry);
    entry.status = "idle";
    entry.lastActionAt = new Date().toISOString();
    return this.toSnapshot(entry);
  }

  /**
   * 人工或 AI 排查修复后手动解除熔断，允许重新监控与自动拉起。
   */
  resetCircuit(instanceId: string): WatchdogInstanceSnapshot {
    const entry = this.ensureEntry(instanceId);
    this.clearTimers(entry);
    entry.crashTimestamps = [];
    entry.consecutiveCrashes = 0;
    entry.status = "idle";
    entry.lastActionAt = new Date().toISOString();
    return this.toSnapshot(entry);
  }

  /**
   * 上报实例异常崩溃事件：
   * 1. 若附带日志则由 `ctx.logAnalyzer` 做 0-Token 根因诊断；
   * 2. 在滑动窗口内计数：若触发熔断阈值或在带变更快照的启动期直接失败，立即熔断并自动回滚快照；
   * 3. 否则按指数退避延迟调度重启。
   */
  async reportCrash(
    instanceId: string,
    input: CrashReportInput,
    hooks: WatchdogActionHooks = {},
  ): Promise<WatchdogDecision> {
    const entry = this.ensureEntry(instanceId);
    this.clearTimers(entry);

    const now = input.nowMs ?? Date.now();
    const cutoff = now - entry.policy.windowMs;
    entry.crashTimestamps = entry.crashTimestamps.filter((ts) => ts >= cutoff);
    entry.crashTimestamps.push(now);
    entry.consecutiveCrashes = entry.crashTimestamps.length;
    entry.lastCrashReason = input.reason;
    entry.lastActionAt = new Date(now).toISOString();

    const crashReport =
      input.logs && input.logs.length > 0 ? this.ctx.logAnalyzer.analyzeCrash(input.logs) : undefined;
    entry.lastCrashReport = crashReport;

    const shouldTrip =
      entry.consecutiveCrashes >= entry.policy.maxCrashesBeforeTrip ||
      (input.duringStartup === true && Boolean(entry.pendingRollbackSnapshotId));

    if (shouldTrip) {
      if (entry.pendingRollbackSnapshotId && entry.pendingInstanceDir) {
        const snapshotId = entry.pendingRollbackSnapshotId;
        const instanceDir = entry.pendingInstanceDir;
        const restored = await this.ctx.snapshot.restoreSnapshot({
          instanceId,
          instanceDir,
          snapshotId,
        });

        entry.status = "rolled_back";
        entry.pendingRollbackSnapshotId = undefined;
        entry.pendingInstanceDir = undefined;
        entry.lastRollback = {
          snapshotId,
          restoredFiles: restored.restoredFiles,
          rolledBackAt: new Date().toISOString(),
        };
        entry.lastActionAt = entry.lastRollback.rolledBackAt;

        return {
          action: "rollback_and_halt",
          snapshotId,
          restoredFiles: restored.restoredFiles,
          crashReport,
        };
      }

      entry.status = "circuit_open";
      return {
        action: "circuit_open",
        consecutiveCrashes: entry.consecutiveCrashes,
        crashReport,
      };
    }

    // 未达熔断阈值：按指数退避计算延迟并调度自动重启。
    const delayMs = Math.min(
      entry.policy.maxBackoffMs,
      entry.policy.baseBackoffMs * 2 ** (entry.consecutiveCrashes - 1),
    );
    entry.status = "restarting";

    if (hooks.onRestart) {
      entry.restartTimer = setTimeout(() => {
        entry.restartTimer = undefined;
        void Promise.resolve(hooks.onRestart?.()).catch(() => {
          // 回调异常由外层运行时通过下一次 reportCrash 闭环接管，避免未处理拒绝。
        });
      }, delayMs);
      entry.restartTimer.unref?.();
    }

    return {
      action: "restart",
      attempt: entry.consecutiveCrashes,
      delayMs,
      crashReport,
    };
  }

  /** 查询单个实例的看门狗状态快照。 */
  getStatus(instanceId: string): WatchdogInstanceSnapshot {
    return this.toSnapshot(this.ensureEntry(instanceId));
  }

  /** 列出全部已注册实例的看门狗状态。 */
  listStatuses(): WatchdogInstanceSnapshot[] {
    return [...this.entries.values()].map((entry) => this.toSnapshot(entry));
  }

  private ensureEntry(instanceId: string): InternalEntry {
    let entry = this.entries.get(instanceId);
    if (!entry) {
      entry = {
        instanceId,
        status: "idle",
        policy: { ...this.defaultPolicy },
        crashTimestamps: [],
        consecutiveCrashes: 0,
      };
      this.entries.set(instanceId, entry);
    }
    return entry;
  }

  private clearTimers(entry: InternalEntry): void {
    if (entry.restartTimer) {
      clearTimeout(entry.restartTimer);
      entry.restartTimer = undefined;
    }
    if (entry.healthTimer) {
      clearTimeout(entry.healthTimer);
      entry.healthTimer = undefined;
    }
  }

  private toSnapshot(entry: InternalEntry): WatchdogInstanceSnapshot {
    return {
      instanceId: entry.instanceId,
      status: entry.status,
      consecutiveCrashes: entry.consecutiveCrashes,
      maxCrashesBeforeTrip: entry.policy.maxCrashesBeforeTrip,
      windowMs: entry.policy.windowMs,
      pendingRollbackSnapshotId: entry.pendingRollbackSnapshotId,
      lastCrashReason: entry.lastCrashReason,
      lastCrashReport: entry.lastCrashReport,
      lastRollback: entry.lastRollback,
      lastActionAt: entry.lastActionAt,
    };
  }
}

/**
 * Cordis 插件入口函数：默认导出并声明依赖 `snapshot` 与 `logAnalyzer`。
 */
export function watchdogPlugin(ctx: Context, config: WatchdogPolicy = {}): void {
  new WatchdogService(ctx, config);
}

watchdogPlugin.inject = ["snapshot", "logAnalyzer"] as const;

export default watchdogPlugin;
