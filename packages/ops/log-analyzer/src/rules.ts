/**
 * 确定性崩溃规则库与组件提取器（packages/ops/log-analyzer/src/rules.ts）
 * 职责：维护跨游戏通用的崩溃模式规则（优先覆盖 Minecraft / JVM 与常见服务端故障），
 *       在 0-Token 条件下识别根因分类、提取可疑插件/Mod 名称并给出确定性修复建议。
 * 运行环境：Host / Node.js 22+（纯逻辑模块，无外部 I/O）。
 */

/**
 * 崩溃根因分类枚举：覆盖高频服务端故障，便于 MCP 工具与 Web 面板做结构化展示。
 */
export type CrashCategory =
  | "oom"
  | "port_in_use"
  | "eula_not_accepted"
  | "java_version_mismatch"
  | "plugin_or_mod_error"
  | "corrupted_world_or_config"
  | "unknown";

/**
 * 崩溃严重等级。
 */
export type CrashSeverity = "critical" | "high" | "medium" | "low";

/**
 * 单条确定性崩溃识别规则定义。
 */
export interface CrashRule {
  category: Exclude<CrashCategory, "unknown">;
  severity: CrashSeverity;
  confidence: number;
  title: string;
  rootCause: string;
  patterns: readonly RegExp[];
  suggestedActions: readonly string[];
}

/**
 * 内置确定性崩溃规则表（按优先级从高到低匹配）。
 */
export const CRASH_RULES: readonly CrashRule[] = [
  {
    category: "oom",
    severity: "critical",
    confidence: 0.96,
    title: "内存不足（OutOfMemoryError）",
    rootCause: "服务端进程触发堆内存、元空间或操作系统内存耗尽，JVM 被迫异常退出。",
    patterns: [
      /java\.lang\.OutOfMemoryError/i,
      /Java heap space/i,
      /GC overhead limit exceeded/i,
      /Metaspace/i,
      /Cannot allocate memory/i,
    ],
    suggestedActions: [
      "检查宿主机可用物理内存，适当提高实例的 maxRamMb 配置（留足系统余量）。",
      "若刚新增插件或 Mod 后出现内存暴涨，优先回滚最近快照并排查内存泄漏组件。",
      "检查是否存在异常刷怪塔或大范围区块加载导致实体数量激增。",
    ],
  },
  {
    category: "port_in_use",
    severity: "high",
    confidence: 0.95,
    title: "监听端口已被占用（Port Bind Failed）",
    rootCause: "服务端尝试绑定的网络端口已被本机其他进程或未彻底退出的旧实例占用。",
    patterns: [
      /FAILED TO BIND TO PORT/i,
      /Address already in use/i,
      /java\.net\.BindException/i,
      /Perhaps a server is already running on that port/i,
    ],
    suggestedActions: [
      "确认是否已有同端口的游戏服进程在后台残留，必要时先停止旧实例。",
      "修改 server.properties 中的 server-port 为未占用的端口，修改前保留快照。",
    ],
  },
  {
    category: "java_version_mismatch",
    severity: "high",
    confidence: 0.94,
    title: "Java 运行时版本不兼容",
    rootCause: "当前使用的 Java 主版本低于服务端核心或插件编译所需的字节码版本。",
    patterns: [
      /UnsupportedClassVersionError/i,
      /has been compiled by a more recent version of the Java Runtime/i,
      /requires Java \d+/i,
    ],
    suggestedActions: [
      "调用 Java 管理服务检测目标游戏版本所需的最低 JDK 版本（如 MC 1.21+ 需 Java 21）。",
      "安装或切换到匹配的 Adoptium Temurin JDK 后重新启动实例。",
    ],
  },
  {
    category: "eula_not_accepted",
    severity: "medium",
    confidence: 0.98,
    title: "尚未同意 Minecraft EULA",
    rootCause: "实例目录中 eula.txt 未设置为 eula=true，服务端按官方策略主动中止启动。",
    patterns: [
      /You need to agree to the EULA/i,
      /Go to eula\.txt for more info/i,
    ],
    suggestedActions: [
      "在用户明确确认同意 Minecraft EULA 后，将 eula.txt 中的 eula=false 更新为 eula=true。",
    ],
  },
  {
    category: "plugin_or_mod_error",
    severity: "high",
    confidence: 0.88,
    title: "插件或 Mod 加载/启用失败",
    rootCause: "某个插件或 Mod 缺少前置依赖、版本与核心不匹配，或在启用阶段抛出未捕获异常。",
    patterns: [
      /Error occurred while enabling/i,
      /Could not load 'plugins\//i,
      /ModLoadingException/i,
      /Missing or unsupported mandatory dependencies/i,
      /UnknownDependencyException/i,
      /InvalidPluginException/i,
    ],
    suggestedActions: [
      "优先查看提取出的可疑插件/Mod 名称，核对其是否支持当前服务端核心与游戏版本。",
      "若在最近安装或升级插件后触发，建议直接回滚变更前快照恢复稳定运行。",
    ],
  },
  {
    category: "corrupted_world_or_config",
    severity: "high",
    confidence: 0.85,
    title: "配置文件语法错误或存档读取失败",
    rootCause: "YAML/JSON 配置文件格式损坏，或世界存档关键文件读取失败导致启动中断。",
    patterns: [
      /InvalidConfigurationException/i,
      /YAMLException/i,
      /MalformedJsonException/i,
      /Failed to load level/i,
      /Corrupted chunk/i,
    ],
    suggestedActions: [
      "使用快照服务回滚至最近一次正常的配置快照。",
      "检查报错行对应的配置文件缩进与语法，或核对世界存档完整性。",
    ],
  },
];

/**
 * 从日志行中尝试提取可疑插件或 Mod 名称，帮助定位具体故障源。
 */
export function extractSuspectedComponents(lines: readonly string[]): string[] {
  const found = new Set<string>();
  const extractors: readonly RegExp[] = [
    /Error occurred while enabling ([A-Za-z0-9_.-]+)/i,
    /Could not load 'plugins\/([^']+\.jar)'/i,
    /Mod File:\s*([^\s]+)/i,
    /Plugin\s+([A-Za-z0-9_.-]+)\s+v?[0-9.]+/i,
  ];

  for (const line of lines) {
    for (const pattern of extractors) {
      const match = pattern.exec(line);
      if (match?.[1]) {
        found.add(match[1].trim());
      }
    }
  }

  return [...found];
}
