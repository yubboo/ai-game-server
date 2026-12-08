/**
 * @ai-game-server/ops-log-analyzer 日志清洗脱敏与崩溃诊断插件（packages/ops/log-analyzer/src/index.ts）
 * 职责：在日志交给外部 AI Agent（MCP）或展示到 Web 面板前，完成 ANSI 清洗、凭据/IP/路径脱敏、
 *       重复报错聚合、异常堆栈提取以及 0-Token 确定性崩溃根因分析。
 * 运行环境：Host / Node.js 22+（零外部框架依赖）。
 */

import { type Context, Service } from "@deepseek-ai/cordis";
import {
  CRASH_RULES,
  extractSuspectedComponents,
  type CrashCategory,
  type CrashSeverity,
} from "./rules.js";

export type { CrashCategory, CrashSeverity };

declare module "@deepseek-ai/cordis" {
  interface Context {
    logAnalyzer: LogAnalyzerService;
  }
}

/**
 * 去重聚合后的单条日志条目（将重复刷屏压缩为计数 + 示例）。
 */
export interface AggregatedLogEntry {
  normalized: string;
  sample: string;
  count: number;
}

/**
 * 日志摘要结果：专为省 Token 与 MCP 排障设计的结构化输出。
 */
export interface LogSummaryResult {
  totalLines: number;
  counts: {
    info: number;
    warn: number;
    error: number;
    fatal: number;
  };
  topErrors: AggregatedLogEntry[];
  topWarnings: AggregatedLogEntry[];
  stackTraces: string[][];
  recentTail: string[];
  digest: string;
}

/**
 * 确定性崩溃诊断报告。
 */
export interface CrashAnalysisReport {
  category: CrashCategory;
  severity: CrashSeverity;
  confidence: number;
  title: string;
  rootCause: string;
  suspectedComponents: string[];
  suggestedActions: string[];
  relevantLines: string[];
  stackTraces: string[][];
  sanitizedDigest: string;
}

// 常见 ANSI 颜色/光标控制转义序列。
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

// 常见密钥/口令键值对（如 rcon.password=xxx、Bearer xxx、token=xxx）。
const SECRET_KV_RE =
  /(\b(?:rcon\.password|password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[:=]\s*)([^\s,;'"`]+)/gi;
const BEARER_RE = /(\bBearer\s+)([A-Za-z0-9._~+/=-]{6,})/gi;

// IPv4 地址（脱敏时保留 127.0.0.1 与 0.0.0.0，避免影响本地诊断）。
const IPV4_RE = /\b((?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3})\b/g;

// Windows / Linux / macOS 用户主目录路径中的用户名片段。
const WIN_USER_PATH_RE = /([A-Za-z]:\\Users\\)([^\\/\s]+)/g;
const UNIX_USER_PATH_RE = /(\/(?:home|Users)\/)([^/\s]+)/g;

// 日志行前缀时间戳（用于去重聚合时的归一化）。
const LEADING_TIMESTAMP_RE = /^\[?\d{2,4}[-/:]\d{2}[-/:]\d{2}(?:[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?)?\]?\s*/;
const BRACKET_TIME_RE = /^\[\d{2}:\d{2}:\d{2}(?:\s+[^\]]+)?\]:?\s*/;

/**
 * 清洗并脱敏单行日志：移除 ANSI 控制符并遮蔽敏感口令、公网 IP 与本机用户名路径。
 */
export function sanitizeLogLine(rawLine: string): string {
  let line = rawLine.replace(ANSI_ESCAPE_RE, "").replace(/\r$/, "");
  line = line.replace(BEARER_RE, "$1<REDACTED_SECRET>");
  line = line.replace(SECRET_KV_RE, "$1<REDACTED_SECRET>");
  line = line.replace(IPV4_RE, (ip) => {
    if (ip === "127.0.0.1" || ip === "0.0.0.0") return ip;
    return "<REDACTED_IP>";
  });
  line = line.replace(WIN_USER_PATH_RE, "$1<USER>");
  line = line.replace(UNIX_USER_PATH_RE, "$1<USER>");
  return line;
}

/**
 * 批量清洗脱敏多行日志。
 */
export function sanitizeLogLines(lines: readonly string[]): string[] {
  return lines.map((line) => sanitizeLogLine(line));
}

/**
 * 判定日志行严重等级（fatal / error / warn / info）。
 */
function detectLevel(line: string): "fatal" | "error" | "warn" | "info" {
  if (/\bFATAL\b|OutOfMemoryError|CRITICAL/i.test(line)) return "fatal";
  if (/\b(ERROR|SEVERE|EXCEPTION)\b|Caused by:|FAILED TO BIND/i.test(line)) return "error";
  if (/\bWARN(?:ING)?\b/i.test(line)) return "warn";
  return "info";
}

/**
 * 归一化日志文本以便对重复错误/告警进行去重计数。
 */
function normalizeForDedup(line: string): string {
  return line
    .replace(LEADING_TIMESTAMP_RE, "")
    .replace(BRACKET_TIME_RE, "")
    .replace(/\b\d{4,}\b/g, "<N>")
    .trim();
}

/**
 * 提取日志中的异常堆栈块（识别 Exception/Error 起始行及后续 `at ...` / `Caused by:` / `... N more`）。
 */
function extractStackTraces(lines: readonly string[], maxTraces = 3, maxLinesPerTrace = 14): string[][] {
  const traces: string[][] = [];
  let current: string[] | null = null;

  const isStackHeader = (line: string) =>
    /(?:Exception|Error)(?::|\s|$)|^Caused by:/i.test(line) && !/^\s+at\s+/.test(line);
  const isStackFrame = (line: string) =>
    /^\s+at\s+\S+/.test(line) || /^\s+\.\.\.\s+\d+\s+more/.test(line) || /^Caused by:/.test(line);

  for (const line of lines) {
    if (current) {
      if (isStackFrame(line)) {
        if (current.length < maxLinesPerTrace) current.push(line);
        continue;
      }
      if (current.length >= 2) traces.push(current);
      current = null;
    }

    if (isStackHeader(line)) {
      current = [line];
    }
  }

  if (current && current.length >= 2) {
    traces.push(current);
  }

  // 仅保留最近的若干条堆栈，确保上下文聚焦于最终崩溃现场。
  return traces.slice(-maxTraces);
}

/**
 * 聚合统计重复日志条目，按出现次数降序返回前 N 项。
 */
function aggregateEntries(lines: readonly string[], topN: number): AggregatedLogEntry[] {
  const map = new Map<string, AggregatedLogEntry>();
  for (const line of lines) {
    const normalized = normalizeForDedup(line);
    if (!normalized) continue;
    const existing = map.get(normalized);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(normalized, { normalized, sample: line, count: 1 });
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, topN);
}

/**
 * 日志分析与崩溃诊断 Cordis 服务（挂载于 `ctx.logAnalyzer`）。
 */
export class LogAnalyzerService extends Service {
  constructor(ctx: Context) {
    super(ctx, "logAnalyzer");
  }

  /** 清洗并脱敏单行日志。 */
  sanitizeLine(line: string): string {
    return sanitizeLogLine(line);
  }

  /** 批量清洗并脱敏日志数组。 */
  sanitizeLines(lines: readonly string[]): string[] {
    return sanitizeLogLines(lines);
  }

  /**
   * 对原始日志进行脱敏、分级计数、重复聚合与堆栈提取，输出省 Token 的结构化摘要。
   */
  summarizeLogs(
    rawLines: readonly string[],
    options: { maxEntries?: number; tailLines?: number } = {},
  ): LogSummaryResult {
    const maxEntries = options.maxEntries ?? 6;
    const tailLines = options.tailLines ?? 20;
    const sanitized = sanitizeLogLines(rawLines).filter((line) => line.trim().length > 0);

    const counts = { info: 0, warn: 0, error: 0, fatal: 0 };
    const errorLines: string[] = [];
    const warnLines: string[] = [];

    for (const line of sanitized) {
      const level = detectLevel(line);
      counts[level] += 1;
      if (level === "fatal" || level === "error") errorLines.push(line);
      else if (level === "warn") warnLines.push(line);
    }

    const topErrors = aggregateEntries(errorLines, maxEntries);
    const topWarnings = aggregateEntries(warnLines, maxEntries);
    const stackTraces = extractStackTraces(sanitized);
    const recentTail = sanitized.slice(-tailLines);

    // 拼接紧凑文本摘要，供 MCP 工具直接返回给 AI Agent。
    const digestParts: string[] = [
      `总日志行: ${sanitized.length} | FATAL: ${counts.fatal} | ERROR: ${counts.error} | WARN: ${counts.warn} | INFO: ${counts.info}`,
    ];
    if (topErrors.length > 0) {
      digestParts.push(
        "高频错误:",
        ...topErrors.map((e) => `  - (x${e.count}) ${e.sample}`),
      );
    }
    if (topWarnings.length > 0) {
      digestParts.push(
        "高频告警:",
        ...topWarnings.map((w) => `  - (x${w.count}) ${w.sample}`),
      );
    }
    if (stackTraces.length > 0) {
      digestParts.push("最近异常堆栈:", ...stackTraces[stackTraces.length - 1]!.map((l) => `  ${l}`));
    }

    return {
      totalLines: sanitized.length,
      counts,
      topErrors,
      topWarnings,
      stackTraces,
      recentTail,
      digest: digestParts.join("\n"),
    };
  }

  /**
   * 基于确定性规则库分析崩溃日志，返回根因分类、可疑组件与修复建议（0 Token 消耗）。
   */
  analyzeCrash(rawLines: readonly string[]): CrashAnalysisReport {
    const summary = this.summarizeLogs(rawLines);
    const sanitized = sanitizeLogLines(rawLines).filter((line) => line.trim().length > 0);
    const suspectedComponents = extractSuspectedComponents(sanitized);

    for (const rule of CRASH_RULES) {
      const matchedLines = sanitized.filter((line) =>
        rule.patterns.some((pattern) => pattern.test(line)),
      );
      if (matchedLines.length > 0) {
        return {
          category: rule.category,
          severity: rule.severity,
          confidence: rule.confidence,
          title: rule.title,
          rootCause: rule.rootCause,
          suspectedComponents,
          suggestedActions: [...rule.suggestedActions],
          relevantLines: matchedLines.slice(-8),
          stackTraces: summary.stackTraces,
          sanitizedDigest: summary.digest,
        };
      }
    }

    const fallbackLines = summary.topErrors.map((item) => item.sample);
    return {
      category: "unknown",
      severity: summary.counts.fatal > 0 ? "high" : "medium",
      confidence: 0.4,
      title: "未命中已知规则的异常退出",
      rootCause:
        fallbackLines.length > 0
          ? "日志中存在错误输出，但未命中内置常见崩溃特征，建议结合异常堆栈进一步排查。"
          : "未在日志尾部检测到明确异常堆栈，可能是进程被系统强制终止（如 OOM Killer 或外部信号）。",
      suspectedComponents,
      suggestedActions: [
        "检查最近 20 行脱敏日志与异常堆栈，定位首次报错的模块或插件。",
        "若此前刚做过配置或插件变更，可优先使用快照服务回滚至上一个可用版本。",
      ],
      relevantLines: fallbackLines.length > 0 ? fallbackLines : summary.recentTail.slice(-8),
      stackTraces: summary.stackTraces,
      sanitizedDigest: summary.digest,
    };
  }
}

/**
 * Cordis 插件入口函数：默认导出，挂载 `ctx.logAnalyzer`。
 */
export function logAnalyzerPlugin(ctx: Context): void {
  new LogAnalyzerService(ctx);
}

export default logAnalyzerPlugin;
