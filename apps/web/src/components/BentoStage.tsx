import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import type {
  AuditEvent,
  ControlTask,
  LogEntry,
  MinecraftCoreInfo,
  MinecraftInstanceSummary,
  NodeRecord,
  ToolExecutionResponse,
} from "@ai-game-server/core-contracts";
import { stripAnsi } from "../layout/ansi.ts";
import {
  CATEGORY_LABELS,
  INSTANCE_STATE_LABELS,
  TASK_STATUS_LABELS,
  type ApprovalsSection,
  type CategoryFilter,
  type LogLevelFilter,
  type McpConfigReply,
  type McpSection,
  type RailView,
} from "../types/control-center.ts";
import { AiAssistantPanel } from "./AiAssistantPanel.tsx";
import { PanelLeftIcon, PanelRightIcon, PlusIcon, RefreshIcon } from "./Icons.tsx";
import { InstanceDetailPanel } from "./InstanceDetailPanel.tsx";
import styles from "./BentoStage.module.css";

interface BentoStageProps {
  activeView: RailView;
  onSelectView: (view: RailView) => void;
  leftOpen: boolean;
  onToggleLeft: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  instances: MinecraftInstanceSummary[];
  selectedInstanceId: string;
  onSelectInstance: (instanceId: string) => void;
  consoleLogLevel: LogLevelFilter;
  onChangeConsoleLogLevel: (level: LogLevelFilter) => void;
  approvalsSection: ApprovalsSection;
  mcpSection: McpSection;
  nodes: NodeRecord[];
  cores: MinecraftCoreInfo[];
  logs: LogEntry[];
  tasks: ControlTask[];
  events: AuditEvent[];
  mcpConfig: McpConfigReply | null;
  selectedNodeId: string;
  busy: boolean;
  tokenInput: string;
  onChangeTokenInput: (val: string) => void;
  onSaveToken: (event: FormEvent) => void;
  onExecuteTool: (
    toolName: string,
    input?: Record<string, unknown>,
    silent?: boolean,
  ) => Promise<ToolExecutionResponse | null>;
  onRefresh: () => Promise<void>;
  onOpenCreate: () => void;
  onTaskAction: (taskId: string, action: "approve" | "reject" | "cancel") => void;
  onCopyText: (text: string, label: string) => void;
  aiConfigRevision: number;
  onOpenModelSettings: () => void;
}

function formatInput(input: unknown): string {
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input);
  }
}

function logBadgeClass(level: LogEntry["level"]): string {
  if (level === "error") return styles.logError ?? "";
  if (level === "warn") return styles.logWarn ?? "";
  return styles.logInfo ?? "";
}

const APPROVALS_TITLES: Record<ApprovalsSection, string> = {
  pending: "待审批变更",
  tasks: "任务执行历史",
  audit: "审计时间线",
};

const MCP_TITLES: Record<McpSection, string> = {
  patch: "DSH / MCP 配置",
  token: "访问令牌管理",
  nodes: "宿主机节点与工具",
  cores: "核心支持矩阵",
};

export function BentoStage({
  activeView,
  onSelectView,
  leftOpen,
  onToggleLeft,
  rightOpen,
  onToggleRight,
  instances,
  selectedInstanceId,
  onSelectInstance,
  consoleLogLevel,
  onChangeConsoleLogLevel,
  approvalsSection,
  mcpSection,
  nodes,
  cores,
  logs,
  tasks,
  events,
  mcpConfig,
  selectedNodeId,
  busy,
  tokenInput,
  onChangeTokenInput,
  onSaveToken,
  onExecuteTool,
  onRefresh,
  onOpenCreate,
  onTaskAction,
  onCopyText,
  aiConfigRevision,
  onOpenModelSettings,
}: BentoStageProps) {
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");

  const filteredInstances = useMemo(
    () => (categoryFilter === "all" ? instances : instances.filter((item) => item.category === categoryFilter)),
    [categoryFilter, instances],
  );

  const filteredLogs = useMemo(() => {
    return logs
      .filter((entry) => (consoleLogLevel === "all" ? true : entry.level === consoleLogLevel))
      .filter((entry) => (!selectedInstanceId ? true : entry.instanceId === selectedInstanceId))
      .slice(-200);
  }, [consoleLogLevel, logs, selectedInstanceId]);

  const pendingApprovals = useMemo(
    () => tasks.filter((task) => task.status === "pending-approval"),
    [tasks],
  );

  const selectedInstance = useMemo(
    () => instances.find((item) => item.instanceId === selectedInstanceId) ?? null,
    [instances, selectedInstanceId],
  );

  const viewTitle =
    activeView === "overview"
      ? selectedInstance
        ? `实例管理 / ${selectedInstance.instanceId}`
        : "实例管理 / 全部实例"
      : activeView === "console"
        ? `实时终端 / ${selectedInstanceId || "全部聚合流"}`
        : activeView === "approvals"
          ? `风控与审计 / ${APPROVALS_TITLES[approvalsSection]}`
          : activeView === "assistant"
            ? "AI 运维助手"
            : `接入与生态 / ${MCP_TITLES[mcpSection]}`;

  const renderWorkspaceBar = () => (
    <header className={styles.workspaceBar}>
      <div className={styles.barCapsule}>
        <div className={styles.barGroup}>
          <button
            type="button"
            className={styles.panelToggleBtn}
            title={leftOpen ? "收起左侧栏" : "展开左侧栏"}
            aria-label={leftOpen ? "收起左侧栏" : "展开左侧栏"}
            aria-pressed={leftOpen}
            onClick={onToggleLeft}
          >
            <PanelLeftIcon size={15} />
          </button>
          <span className={styles.barTitle}>{viewTitle}</span>
        </div>

        <div className={styles.barGroup}>
          {!rightOpen && (
            <button
              type="button"
              className={styles.panelToggleBtn}
              title="展开右侧活动栏"
              aria-label="展开右侧活动栏"
              aria-pressed={false}
              onClick={onToggleRight}
            >
              <PanelRightIcon size={15} />
            </button>
          )}
        </div>
      </div>
    </header>
  );

  /* ========== 域 5：内置 AI 运维助手 ========== */
  if (activeView === "assistant") {
    return (
      <main className={styles.stage}>
        {renderWorkspaceBar()}
        <div className={styles.scrollBody}>
          <div key="assistant-stage" className={styles.inner} style={{ height: "100%" }}>
            <AiAssistantPanel
              selectedInstanceId={selectedInstanceId}
              configRevision={aiConfigRevision}
              onOpenModelSettings={onOpenModelSettings}
              onRefreshDashboard={onRefresh}
            />
          </div>
        </div>
      </main>
    );
  }

  /* ========== 域 1：实例管理（总览网格 / 单实例详情工作台） ========== */
  if (activeView === "overview") {
    if (selectedInstance) {
      return (
        <main className={styles.stage}>
          {renderWorkspaceBar()}
          <div className={styles.scrollBody}>
            <div key={`detail-${selectedInstance.instanceId}`} className={styles.inner}>
              <InstanceDetailPanel
                instance={selectedInstance}
                logs={logs}
                selectedNodeId={selectedNodeId}
                busy={busy}
                onBack={() => onSelectInstance("")}
                onExecuteTool={onExecuteTool}
              />
            </div>
          </div>
        </main>
      );
    }

    return (
      <main className={styles.stage}>
        {renderWorkspaceBar()}
        <div className={styles.scrollBody}>
          <div key="overview-grid" className={styles.inner}>
            <header className={styles.pageHead}>
              <div>
                <h1 className={styles.pageTitle}>全部实例</h1>
                <p className={styles.pageSub}>创建、启停和监控宿主机上的 Minecraft 服务端实例</p>
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.btnGhost} disabled={!selectedNodeId || busy} onClick={() => void onRefresh()}>
                  <RefreshIcon size={14} />
                  刷新
                </button>
                <button type="button" className={styles.btnPrimary} disabled={!selectedNodeId || busy} onClick={onOpenCreate}>
                  <PlusIcon size={14} />
                  新建实例
                </button>
              </div>
            </header>

            {instances.length > 0 && (
              <div className={styles.toolbar}>
                <div className={styles.pills}>
                  {(["all", "plugin", "vanilla", "modded", "hybrid", "proxy"] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`${styles.pill} ${categoryFilter === cat ? styles.pillActive : ""}`}
                      onClick={() => setCategoryFilter(cat)}
                    >
                      {cat === "all" ? "全部" : CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
                <span className={`${styles.metaText} mono`}>{filteredInstances.length} 个实例</span>
              </div>
            )}

            {filteredInstances.length === 0 ? (
              <section className={styles.emptyHero}>
                <h2 className={styles.emptyTitle}>
                  {instances.length === 0 ? "还没有游戏服务器实例" : "当前分类下暂无实例"}
                </h2>
                <p className={styles.emptyDesc}>
                  支持 Paper、Vanilla 等多核心服务端。下载前强制 SHA-256 校验，创建前需显式确认 Mojang EULA。
                </p>
                <div className={styles.actions} style={{ marginTop: 6 }}>
                  <button type="button" className={styles.btnPrimary} disabled={!selectedNodeId || busy} onClick={onOpenCreate}>
                    <PlusIcon size={14} />
                    创建第一个服务端
                  </button>
                </div>
              </section>
            ) : (
              <section className={styles.grid}>
                {filteredInstances.map((inst) => {
                  const running = inst.state === "running";
                  return (
                    <article
                      key={inst.instanceId}
                      className={styles.card}
                      style={{ cursor: "pointer" }}
                      onClick={() => onSelectInstance(inst.instanceId)}
                    >
                      <div className={styles.cardTop}>
                        <div style={{ minWidth: 0 }}>
                          <div className={`${styles.instTitle} mono`}>{inst.instanceId}</div>
                          <div className={`${styles.instMeta} mono`}>
                            {inst.core} {inst.minecraftVersion} · 端口 :{inst.port} · {inst.maxRamMb} MB
                          </div>
                        </div>
                        <span className={`${styles.statePill} ${running ? styles.stateRunning : ""}`}>
                          <span className={`${styles.dot} ${running ? `${styles.dotRunning} pulse-live` : ""}`} />
                          {INSTANCE_STATE_LABELS[inst.state] ?? inst.state}
                        </span>
                      </div>

                      <div className={styles.cardFooter}>
                        <span className={`${styles.metaText} mono`}>Java {inst.minimumJava}+</span>
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={`${styles.btnGhost} ${styles.btnSmall}`}
                            disabled={!selectedNodeId || busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectInstance(inst.instanceId);
                              onSelectView("console");
                              void onExecuteTool("minecraft.logs.tail", { instanceId: inst.instanceId, lines: 80 });
                            }}
                          >
                            控制台
                          </button>
                          <button
                            type="button"
                            className={`${running ? styles.btnGhost : styles.btnPrimary} ${styles.btnSmall}`}
                            disabled={!selectedNodeId || busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              void onExecuteTool(running ? "minecraft.instance.stop" : "minecraft.instance.start", {
                                instanceId: inst.instanceId,
                              });
                            }}
                          >
                            {running ? "停止" : "启动"}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}
          </div>
        </div>
      </main>
    );
  }

  /* ========== 域 2：实时终端（与左二栏通道/级别联动） ========== */
  if (activeView === "console") {
    return (
      <main className={styles.stage}>
        {renderWorkspaceBar()}
        <div className={styles.scrollBody}>
          <div key={`console-${selectedInstanceId}-${consoleLogLevel}`} className={styles.innerFull}>
            <header className={styles.pageHead}>
              <div>
                <h1 className={styles.pageTitle}>{selectedInstanceId || "全部聚合流"}</h1>
                <p className={styles.pageSub}>
                  当前过滤：{consoleLogLevel.toUpperCase()} · 在左侧终端通道可切换实例与日志级别
                </p>
              </div>
              <div className={styles.actions}>
                <div className={styles.pills}>
                  {(["all", "info", "warn", "error"] as const).map((lv) => (
                    <button
                      key={lv}
                      type="button"
                      className={`${styles.pill} ${consoleLogLevel === lv ? styles.pillActive : ""} mono`}
                      onClick={() => onChangeConsoleLogLevel(lv)}
                    >
                      {lv.toUpperCase()}
                    </button>
                  ))}
                </div>
                {selectedInstanceId && (
                  <button
                    type="button"
                    className={styles.btnPrimary}
                    disabled={!selectedNodeId || busy}
                    onClick={() => void onExecuteTool("minecraft.logs.tail", { instanceId: selectedInstanceId, lines: 120 })}
                  >
                    拉取 120 行
                  </button>
                )}
              </div>
            </header>

            <section className={`${styles.terminalWrap} mono`}>
              {filteredLogs.length === 0 ? (
                <div className={styles.metaText}>暂无匹配日志输出。启动实例或在左侧切换通道后拉取最近日志。</div>
              ) : (
                filteredLogs.map((entry) => (
                  <div key={entry.id} className={styles.logLine}>
                    <span className={styles.logTime}>{entry.at.slice(11, 19)}</span>
                    <span className={`${styles.logTag} ${logBadgeClass(entry.level)}`}>{entry.level.toUpperCase()}</span>
                    <span className={styles.logSource}>[{entry.instanceId ?? entry.source}]</span>
                    <span>{stripAnsi(entry.line)}</span>
                  </div>
                ))
              )}
            </section>
          </div>
        </div>
      </main>
    );
  }

  /* ========== 域 3：风控与审计（按左二目录切换子视图） ========== */
  if (activeView === "approvals") {
    return (
      <main className={styles.stage}>
        {renderWorkspaceBar()}
        <div className={styles.scrollBody}>
          <div key={`approvals-${approvalsSection}`} className={styles.inner}>
            <header className={styles.pageHead}>
              <div>
                <h1 className={styles.pageTitle}>{APPROVALS_TITLES[approvalsSection]}</h1>
                <p className={styles.pageSub}>手动操作与外部 AI（MCP）调用共享同一条审批与本地 SQLite 审计链路</p>
              </div>
              <button type="button" className={styles.btnGhost} disabled={!selectedNodeId || busy} onClick={() => void onRefresh()}>
                <RefreshIcon size={14} />
                刷新
              </button>
            </header>

            {approvalsSection === "pending" && (
              pendingApprovals.length === 0 ? (
                <section className={styles.emptyHero}>
                  <h2 className={styles.emptyTitle}>当前没有待审批变更</h2>
                  <p className={styles.emptyDesc}>所有新建、启动、停服等变更类操作都会先进入此队列等待人工确认。</p>
                </section>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {pendingApprovals.map((task) => (
                    <div key={task.id} className={styles.approvalCard}>
                      <div className={styles.listTop}>
                        <strong className="mono" style={{ color: "var(--cc-ink-1)" }}>
                          {task.toolName}
                        </strong>
                        <span className="mono">
                          {task.source.toUpperCase()} · {task.riskLevel} · {task.createdAt.slice(11, 19)}
                        </span>
                      </div>
                      <pre className={`${styles.payload} mono`}>{formatInput(task.input)}</pre>
                      <div className={styles.actions}>
                        <button type="button" className={`${styles.btnPrimary} ${styles.btnSmall}`} onClick={() => onTaskAction(task.id, "approve")}>
                          批准执行
                        </button>
                        <button type="button" className={`${styles.btnGhost} ${styles.btnSmall}`} onClick={() => onTaskAction(task.id, "reject")}>
                          驳回
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}

            {approvalsSection === "tasks" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {tasks.length === 0 ? (
                  <div className={styles.listRow}>
                    <span className={styles.metaText}>暂无任务记录</span>
                  </div>
                ) : (
                  tasks.slice(0, 30).map((task) => (
                    <div key={task.id} className={styles.listRow}>
                      <div className={styles.listTop}>
                        <strong className="mono" style={{ color: "var(--cc-ink-1)" }}>
                          {task.toolName}
                        </strong>
                        <span className="mono">
                          {TASK_STATUS_LABELS[task.status] ?? task.status} · {task.source} · {task.createdAt.slice(11, 19)}
                        </span>
                      </div>
                      {task.error && <div style={{ color: "var(--cc-danger)", fontSize: 12 }}>{task.error}</div>}
                    </div>
                  ))
                )}
              </div>
            )}

            {approvalsSection === "audit" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {events.length === 0 ? (
                  <div className={styles.listRow}>
                    <span className={styles.metaText}>等待审计事件流入...</span>
                  </div>
                ) : (
                  events.slice(0, 50).map((evt) => (
                    <div key={evt.id} className={styles.listRow}>
                      <div className={`${styles.listTop} mono`}>
                        <span>{evt.kind}</span>
                        <span>{evt.at.slice(11, 19)}</span>
                      </div>
                      <div style={{ fontSize: 12.5 }}>{evt.message}</div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    );
  }

  /* ========== 域 4：接入与生态（按左二目录切换子视图） ========== */
  return (
    <main className={styles.stage}>
      {renderWorkspaceBar()}
      <div className={styles.scrollBody}>
        <div key={`mcp-${mcpSection}`} className={styles.inner}>
          <header className={styles.pageHead}>
            <div>
              <h1 className={styles.pageTitle}>{MCP_TITLES[mcpSection]}</h1>
              <p className={styles.pageSub}>
                {mcpSection === "patch"
                  ? "通过标准 MCP（Streamable HTTP）对接外部官方 DSH 或其他 MCP 客户端"
                  : mcpSection === "token"
                    ? "管理本地控制中心 Bearer 访问令牌"
                    : mcpSection === "nodes"
                      ? "查看宿主机 Cordis Daemon 节点与自动注册的受控工具清单"
                      : "Minecraft 五大类多核心抽象与当前接入状态"}
              </p>
            </div>
            {mcpSection === "patch" && mcpConfig && (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => onCopyText(mcpConfig.dshPatchYaml, "DSH cordis.patch.yml")}
              >
                复制 cordis.patch.yml
              </button>
            )}
          </header>

          {mcpSection === "patch" && mcpConfig && (
            <section className={styles.card}>
              <div className={styles.infoGrid}>
                <div className={styles.infoCell}>
                  <div className={styles.metaText}>MCP 端点</div>
                  <div className={`${styles.infoValue} mono`} title={mcpConfig.mcpUrl}>
                    {mcpConfig.mcpUrl}
                  </div>
                </div>
                <div className={styles.infoCell}>
                  <div className={styles.metaText}>传输协议</div>
                  <div className={`${styles.infoValue} mono`} title={mcpConfig.transport}>
                    {mcpConfig.transport}
                  </div>
                </div>
                <div className={styles.infoCell}>
                  <div className={styles.metaText}>鉴权头</div>
                  <div className={`${styles.infoValue} mono`} title={mcpConfig.authHeader}>
                    {mcpConfig.authHeader}
                  </div>
                </div>
              </div>
              <pre className={`${styles.codeBlock} mono`}>{mcpConfig.dshPatchYaml}</pre>
            </section>
          )}

          {mcpSection === "token" && (
            <section className={styles.card}>
              <div>
                <div className={styles.sectionLabel}>访问令牌</div>
                <p className={styles.pageSub}>更换或重新连接控制中心 Bearer 令牌（仅保存在本地浏览器）</p>
              </div>
              <form className={styles.tokenRow} onSubmit={onSaveToken}>
                <input
                  className={`${styles.tokenInput} mono`}
                  type="password"
                  placeholder="粘贴控制中心 Bearer 令牌"
                  value={tokenInput}
                  onChange={(e) => onChangeTokenInput(e.target.value)}
                />
                <button type="submit" className={styles.btnPrimary}>
                  更新连接
                </button>
              </form>
            </section>
          )}

          {mcpSection === "nodes" && (
            <section className={styles.grid}>
              {nodes.length === 0 ? (
                <div className={styles.listRow}>
                  <span className={styles.metaText}>暂无已注册宿主机节点</span>
                </div>
              ) : (
                nodes.map((node) => (
                  <article key={node.id} className={styles.card}>
                    <div className={styles.cardTop}>
                      <div>
                        <div className={`${styles.instTitle} mono`}>{node.name}</div>
                        <div className={`${styles.instMeta} mono`}>
                          {node.platform} · v{node.version} · {node.tools.length} 个受控工具
                        </div>
                      </div>
                      <span className={`${styles.statePill} ${node.online ? styles.stateRunning : ""}`}>
                        <span className={`${styles.dot} ${node.online ? `${styles.dotRunning} pulse-live` : ""}`} />
                        {node.online ? "在线" : "离线"}
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {node.tools.map((t) => (
                        <span key={t.name} className={`${styles.statePill} mono`} style={{ fontSize: 11 }}>
                          {t.name}
                        </span>
                      ))}
                    </div>
                  </article>
                ))
              )}
            </section>
          )}

          {mcpSection === "cores" && (
            <section className={styles.grid}>
              {cores.map((core) => (
                <article key={core.id} className={styles.card}>
                  <div className={styles.cardTop}>
                    <div>
                      <div className={styles.instTitle}>{core.name}</div>
                      <div className={styles.instMeta}>{CATEGORY_LABELS[core.category] ?? core.category}</div>
                    </div>
                    <span className={`${styles.statePill} ${core.implemented ? styles.stateRunning : ""}`}>
                      {core.implemented ? "已接入" : "计划中"}
                    </span>
                  </div>
                  <div className={styles.metaText}>{core.description}</div>
                </article>
              ))}
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
