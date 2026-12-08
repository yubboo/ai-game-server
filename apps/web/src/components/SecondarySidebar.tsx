import type { MinecraftInstanceSummary } from "@ai-game-server/core-contracts";
import type {
  ApprovalsSection,
  LogLevelFilter,
  McpSection,
  RailView,
} from "../types/control-center.ts";
import { PlusIcon, RefreshIcon } from "./Icons.tsx";
import styles from "./SecondarySidebar.module.css";

interface SecondarySidebarProps {
  activeView: RailView;
  instances: MinecraftInstanceSummary[];
  selectedInstanceId: string;
  onSelectInstance: (instanceId: string) => void;
  consoleLogLevel: LogLevelFilter;
  onChangeConsoleLogLevel: (level: LogLevelFilter) => void;
  approvalsSection: ApprovalsSection;
  onChangeApprovalsSection: (section: ApprovalsSection) => void;
  pendingCount: number;
  tasksCount: number;
  eventsCount: number;
  mcpSection: McpSection;
  onChangeMcpSection: (section: McpSection) => void;
  nodesCount: number;
  coresCount: number;
  selectedNodeId: string;
  onRefresh: () => void;
  onOpenCreate: () => void;
  busy: boolean;
}

const DOMAIN_TITLES: Record<RailView, string> = {
  overview: "实例",
  console: "终端通道",
  approvals: "风控与审计",
  mcp: "接入与生态",
  assistant: "AI 运维助手",
};

export function SecondarySidebar({
  activeView,
  instances,
  selectedInstanceId,
  onSelectInstance,
  consoleLogLevel,
  onChangeConsoleLogLevel,
  approvalsSection,
  onChangeApprovalsSection,
  pendingCount,
  tasksCount,
  eventsCount,
  mcpSection,
  onChangeMcpSection,
  nodesCount,
  coresCount,
  selectedNodeId,
  onRefresh,
  onOpenCreate,
  busy,
}: SecondarySidebarProps) {
  return (
    <aside className={styles.sidebar} aria-label={DOMAIN_TITLES[activeView]}>
      <div className={styles.topbar}>
        <div className={styles.capsule}>
          <span className={styles.title}>{DOMAIN_TITLES[activeView]}</span>
          <div className={styles.headActions}>
            <button
              type="button"
              className={styles.iconBtn}
              title="刷新状态"
              aria-label="刷新状态"
              disabled={!selectedNodeId || busy}
              onClick={onRefresh}
            >
              <RefreshIcon size={14} />
            </button>
            {activeView === "overview" && (
              <button
                type="button"
                className={styles.iconBtn}
                title="新建实例"
                aria-label="新建实例"
                disabled={!selectedNodeId || busy}
                onClick={onOpenCreate}
              >
                <PlusIcon size={15} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 按左一当前域动态切换左二栏目录，并触发平滑过渡 */}
      <div key={activeView} className={styles.list}>
        {activeView === "overview" && (
          <>
            <button
              type="button"
              className={`${styles.item} ${selectedInstanceId === "" ? styles.itemActive : ""}`}
              onClick={() => onSelectInstance("")}
            >
              <span className={styles.itemName}>全部实例</span>
              <span className={`${styles.itemMeta} mono`}>{instances.length}</span>
            </button>

            <div className={styles.groupLabel}>本地托管</div>
            {instances.length === 0 ? (
              <div className={styles.empty}>暂无实例</div>
            ) : (
              instances.map((inst) => {
                const running = inst.state === "running";
                return (
                  <button
                    key={inst.instanceId}
                    type="button"
                    className={`${styles.item} ${inst.instanceId === selectedInstanceId ? styles.itemActive : ""}`}
                    onClick={() => onSelectInstance(inst.instanceId)}
                  >
                    <span className={styles.itemMain}>
                      <span className={`${styles.dot} ${running ? `${styles.dotOnline} pulse-live` : ""}`} />
                      <span className={`${styles.itemName} mono`}>{inst.instanceId}</span>
                    </span>
                    <span className={`${styles.itemMeta} mono`}>{inst.core}</span>
                  </button>
                );
              })
            )}
          </>
        )}

        {activeView === "console" && (
          <>
            <div className={styles.groupLabel}>日志通道</div>
            <button
              type="button"
              className={`${styles.item} ${selectedInstanceId === "" ? styles.itemActive : ""}`}
              onClick={() => onSelectInstance("")}
            >
              <span className={styles.itemName}>全部聚合流</span>
              <span className={`${styles.itemMeta} mono`}>SSE</span>
            </button>
            {instances.map((inst) => {
              const running = inst.state === "running";
              return (
                <button
                  key={inst.instanceId}
                  type="button"
                  className={`${styles.item} ${inst.instanceId === selectedInstanceId ? styles.itemActive : ""}`}
                  onClick={() => onSelectInstance(inst.instanceId)}
                >
                  <span className={styles.itemMain}>
                    <span className={`${styles.dot} ${running ? `${styles.dotOnline} pulse-live` : ""}`} />
                    <span className={`${styles.itemName} mono`}>{inst.instanceId}</span>
                  </span>
                  <span className={`${styles.itemMeta} mono`}>:{inst.port}</span>
                </button>
              );
            })}

            <div className={styles.groupLabel}>级别过滤</div>
            {(
              [
                ["all", "全部级别", ""],
                ["info", "INFO 正常输出", styles.dotOnline],
                ["warn", "WARN 告警信息", styles.dotWarn],
                ["error", "ERROR 错误异常", styles.dotDanger],
              ] as const
            ).map(([level, label, dotClass]) => (
              <button
                key={level}
                type="button"
                className={`${styles.item} ${consoleLogLevel === level ? styles.itemActive : ""}`}
                onClick={() => onChangeConsoleLogLevel(level)}
              >
                <span className={styles.itemMain}>
                  {dotClass ? <span className={`${styles.dot} ${dotClass}`} /> : null}
                  <span className={styles.itemName}>{label}</span>
                </span>
              </button>
            ))}
          </>
        )}

        {activeView === "approvals" && (
          <>
            <div className={styles.groupLabel}>安全风控</div>
            <button
              type="button"
              className={`${styles.item} ${approvalsSection === "pending" ? styles.itemActive : ""}`}
              onClick={() => onChangeApprovalsSection("pending")}
            >
              <span className={styles.itemName}>待审批变更</span>
              {pendingCount > 0 ? (
                <span className={`${styles.warnBadge} mono`}>{pendingCount}</span>
              ) : (
                <span className={`${styles.itemMeta} mono`}>0</span>
              )}
            </button>
            <button
              type="button"
              className={`${styles.item} ${approvalsSection === "tasks" ? styles.itemActive : ""}`}
              onClick={() => onChangeApprovalsSection("tasks")}
            >
              <span className={styles.itemName}>任务执行历史</span>
              <span className={`${styles.itemMeta} mono`}>{tasksCount}</span>
            </button>
            <button
              type="button"
              className={`${styles.item} ${approvalsSection === "audit" ? styles.itemActive : ""}`}
              onClick={() => onChangeApprovalsSection("audit")}
            >
              <span className={styles.itemName}>审计时间线</span>
              <span className={`${styles.itemMeta} mono`}>{eventsCount}</span>
            </button>
          </>
        )}

        {activeView === "mcp" && (
          <>
            <div className={styles.groupLabel}>平台接入</div>
            <button
              type="button"
              className={`${styles.item} ${mcpSection === "patch" ? styles.itemActive : ""}`}
              onClick={() => onChangeMcpSection("patch")}
            >
              <span className={styles.itemName}>DSH / MCP 配置</span>
            </button>
            <button
              type="button"
              className={`${styles.item} ${mcpSection === "token" ? styles.itemActive : ""}`}
              onClick={() => onChangeMcpSection("token")}
            >
              <span className={styles.itemName}>访问令牌管理</span>
            </button>

            <div className={styles.groupLabel}>底座能力</div>
            <button
              type="button"
              className={`${styles.item} ${mcpSection === "nodes" ? styles.itemActive : ""}`}
              onClick={() => onChangeMcpSection("nodes")}
            >
              <span className={styles.itemName}>宿主机节点与工具</span>
              <span className={`${styles.itemMeta} mono`}>{nodesCount}</span>
            </button>
            <button
              type="button"
              className={`${styles.item} ${mcpSection === "cores" ? styles.itemActive : ""}`}
              onClick={() => onChangeMcpSection("cores")}
            >
              <span className={styles.itemName}>核心支持矩阵</span>
              <span className={`${styles.itemMeta} mono`}>{coresCount}</span>
            </button>
          </>
        )}

        {activeView === "assistant" && (
          <>
            <div className={styles.groupLabel}>聚焦实例上下文</div>
            <button
              type="button"
              className={`${styles.item} ${!selectedInstanceId ? styles.itemActive : ""}`}
              onClick={() => onSelectInstance("")}
            >
              <span className={styles.itemName}>全部实例（全局）</span>
              <span className={`${styles.itemMeta} mono`}>{instances.length}</span>
            </button>
            {instances.map((inst) => (
              <button
                key={inst.instanceId}
                type="button"
                className={`${styles.item} ${selectedInstanceId === inst.instanceId ? styles.itemActive : ""}`}
                onClick={() => onSelectInstance(inst.instanceId)}
              >
                <span className={`${styles.itemName} mono`}>{inst.instanceId}</span>
                <span className={`${styles.itemMeta} mono`}>{inst.core}</span>
              </button>
            ))}

            <div className={styles.groupLabel}>内置护栏策略</div>
            <div className={styles.item} style={{ cursor: "default" }}>
              <span className={styles.itemName}>L0 只读诊断</span>
              <span className={`${styles.itemMeta} mono`}>自动放行</span>
            </div>
            <div className={styles.item} style={{ cursor: "default" }}>
              <span className={styles.itemName}>L1 配置变更</span>
              <span className={`${styles.itemMeta} mono`}>前快照+审计</span>
            </div>
            <div className={styles.item} style={{ cursor: "default" }}>
              <span className={styles.itemName}>L2 删除操作</span>
              <span className={`${styles.itemMeta} mono`}>硬拦截</span>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
