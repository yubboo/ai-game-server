import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import type {
  AuditEvent,
  ControlTask,
  LogEntry,
  MinecraftCoreInfo,
  MinecraftInstanceSummary,
  NodeRecord,
  ToolExecutionResponse,
} from "@ai-game-server/core-contracts";
import { BentoStage } from "./components/BentoStage.tsx";
import { CreateInstanceModal } from "./components/CreateInstanceModal.tsx";
import { IconRail } from "./components/IconRail.tsx";
import { ResizeHandle } from "./components/ResizeHandle.tsx";
import { RightInspector } from "./components/RightInspector.tsx";
import { SecondarySidebar } from "./components/SecondarySidebar.tsx";
import { SettingsDialog, type SettingsTab } from "./components/SettingsDialog.tsx";
import { useSidebarResize, type ResizeSide } from "./layout/use-sidebar-resize.ts";
import { useThemeMode } from "./layout/use-theme-mode.ts";
import type { ApprovalsSection, LogLevelFilter, McpConfigReply, McpSection, RailView } from "./types/control-center.ts";
import styles from "./App.module.css";

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // ignore
  }
  return fallback;
}

export function App() {
  const { mode: themeMode, setMode: setThemeMode } = useThemeMode();
  const [activeView, setActiveView] = useState<RailView>("overview");
  const [consoleLogLevel, setConsoleLogLevel] = useState<LogLevelFilter>("all");
  const [approvalsSection, setApprovalsSection] = useState<ApprovalsSection>("pending");
  const [mcpSection, setMcpSection] = useState<McpSection>("patch");
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");

  const [leftOpen, setLeftOpen] = useState(() => readBoolPref("dsh-game-left-open", true));
  const [rightOpen, setRightOpen] = useState(() => readBoolPref("dsh-game-right-open", true));
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem("dsh-game-left-open", String(leftOpen));
      localStorage.setItem("dsh-game-right-open", String(rightOpen));
    } catch {
      // ignore
    }
  }, [leftOpen, rightOpen]);

  const handleCollapseSide = useCallback((side: ResizeSide) => {
    if (side === "left") setLeftOpen(false);
    else setRightOpen(false);
  }, []);

  const { leftWidth, rightWidth, dragState, startResize, handleKeyDown } = useSidebarResize({
    shellRef,
    leftOpen,
    rightOpen,
    onCollapseSide: handleCollapseSide,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (e.key.toLowerCase() === "b") {
        e.preventDefault();
        setLeftOpen((prev) => !prev);
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        setRightOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [disconnectedManually, setDisconnectedManually] = useState(false);

  const handleDisconnect = () => {
    localStorage.removeItem("dsh-game-token");
    setDisconnectedManually(true);
    setToken("");
    setTokenInput("");
    autoLoadedNodeRef.current = "";
  };

  const handleResetLayout = () => {
    localStorage.removeItem("dsh-game-left-width");
    localStorage.removeItem("dsh-game-right-width");
    setLeftOpen(true);
    setRightOpen(true);
    setNotice("已恢复默认四栏布局。");
  };

  const [token, setToken] = useState(() => localStorage.getItem("dsh-game-token") ?? "");
  const [tokenInput, setTokenInput] = useState(token);

  useEffect(() => {
    if (token || disconnectedManually) return;
    let active = true;
    void fetch("/api/auth/bootstrap")
      .then((res) => (res.ok ? (res.json() as Promise<{ token?: string }>) : null))
      .then((data) => {
        if (!active || !data?.token) return;
        localStorage.setItem("dsh-game-token", data.token);
        setToken(data.token);
        setTokenInput(data.token);
      })
      .catch(() => {
        // 非本机回环或引导关闭时保持手动令牌连接页。
      });
    return () => {
      active = false;
    };
  }, [token, disconnectedManually]);
  const [nodes, setNodes] = useState<NodeRecord[]>([]);
  const [tasks, setTasks] = useState<ControlTask[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [cores, setCores] = useState<MinecraftCoreInfo[]>([]);
  const [instances, setInstances] = useState<MinecraftInstanceSummary[]>([]);
  const [mcpConfig, setMcpConfig] = useState<McpConfigReply | null>(null);

  const [selectedNode, setSelectedNode] = useState("");
  const [selectedInstanceId, setSelectedInstanceId] = useState("");
  const [selectedCore, setSelectedCore] = useState("paper");
  const [version, setVersion] = useState("1.21.4");
  const [instanceId, setInstanceId] = useState("survival-main");
  const [port, setPort] = useState(25565);
  const [ramMb, setRamMb] = useState(4096);
  const [eulaAccepted, setEulaAccepted] = useState(false);

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const autoLoadedNodeRef = useRef("");
  const refreshInstancesRef = useRef<(() => void) | null>(null);

  const api = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = await fetch(path, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          ...init?.headers,
        },
      });
      const data = (await response.json()) as T & { error?: string };
      if (response.status === 401 && !disconnectedManually) {
        const boot = await fetch("/api/auth/bootstrap").catch(() => null);
        if (boot?.ok) {
          const bootData = (await boot.json()) as { token?: string };
          if (bootData.token && bootData.token !== token) {
            localStorage.setItem("dsh-game-token", bootData.token);
            setToken(bootData.token);
            setTokenInput(bootData.token);
            autoLoadedNodeRef.current = "";
          }
        }
      }
      if (!response.ok) throw new Error(data.error ?? `请求失败（HTTP ${response.status}）`);
      return data;
    },
    [token, disconnectedManually],
  );

  const refreshAll = useCallback(async () => {
    if (!token) return;
    try {
      const [nodeData, taskData, eventData, logData, mcpData] = await Promise.all([
        api<{ nodes: NodeRecord[] }>("/api/nodes"),
        api<{ tasks: ControlTask[] }>("/api/tasks"),
        api<{ events: AuditEvent[] }>("/api/events"),
        api<{ logs: LogEntry[] }>("/api/logs?limit=160"),
        api<McpConfigReply>("/api/mcp/config"),
      ]);
      setNodes(nodeData.nodes);
      setTasks(taskData.tasks);
      setEvents(eventData.events);
      setLogs(logData.logs);
      setMcpConfig(mcpData);
      setError("");
      if (!selectedNode && nodeData.nodes.length > 0) {
        const online = nodeData.nodes.find((n) => n.online) ?? nodeData.nodes[0];
        if (online) setSelectedNode(online.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [api, selectedNode, token]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!token) return;
    const stream = new EventSource(`/api/events/stream?token=${encodeURIComponent(token)}`);
    stream.addEventListener("node.updated", (e) => {
      const node = JSON.parse((e as MessageEvent).data) as NodeRecord;
      setNodes((prev) => {
        const idx = prev.findIndex((n) => n.id === node.id);
        if (idx < 0) return [...prev, node];
        const next = prev.slice();
        next[idx] = node;
        return next;
      });
    });
    stream.addEventListener("task.updated", (e) => {
      const task = JSON.parse((e as MessageEvent).data) as ControlTask;
      setTasks((prev) => {
        const idx = prev.findIndex((t) => t.id === task.id);
        if (idx < 0) return [task, ...prev];
        const next = prev.slice();
        next[idx] = task;
        return next;
      });
      if (
        task.status === "succeeded" &&
        (task.toolName === "minecraft.instance.create" ||
          task.toolName === "minecraft.instance.start" ||
          task.toolName === "minecraft.instance.stop")
      ) {
        refreshInstancesRef.current?.();
      }
    });
    stream.addEventListener("audit.created", (e) => {
      const evt = JSON.parse((e as MessageEvent).data) as AuditEvent;
      setEvents((prev) => [evt, ...prev].slice(0, 300));
    });
    stream.addEventListener("log.appended", (e) => {
      const log = JSON.parse((e as MessageEvent).data) as LogEntry;
      setLogs((prev) => [...prev, log].slice(-300));
    });
    return () => {
      stream.close();
    };
  }, [token]);

  const executeTool = useCallback(
    async (toolName: string, input: Record<string, unknown> = {}, silent = false) => {
      if (!selectedNode) {
        setError("请先等待或选择一个在线 Daemon 节点");
        return null;
      }
      setBusy(true);
      setError("");
      if (!silent) setNotice("");
      try {
        const res = await api<ToolExecutionResponse>("/api/tools/execute", {
          method: "POST",
          body: JSON.stringify({ nodeId: selectedNode, toolName, input }),
        });
        if (res.approvalRequired) {
          setNotice(`变更任务 ${toolName} 已进入审批队列。`);
        } else if (res.task.status === "succeeded" && !silent) {
          setNotice(`${toolName} 执行完成。`);
        } else if (res.task.error) {
          setError(res.task.error);
        }
        return res;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [api, selectedNode],
  );

  const loadMinecraftState = useCallback(
    async (silent = false) => {
      if (!selectedNode) return;
      const [coreRes, instRes] = await Promise.all([
        executeTool("minecraft.cores.list", { includePlanned: true }, silent),
        executeTool("minecraft.instances.list", {}, silent),
      ]);
      if (coreRes?.task.status === "succeeded" && Array.isArray(coreRes.task.result)) {
        setCores(coreRes.task.result as MinecraftCoreInfo[]);
      }
      if (instRes?.task.status === "succeeded" && Array.isArray(instRes.task.result)) {
        setInstances(instRes.task.result as MinecraftInstanceSummary[]);
      }
    },
    [executeTool, selectedNode],
  );

  useEffect(() => {
    refreshInstancesRef.current = () => {
      void loadMinecraftState(true);
    };
  }, [loadMinecraftState]);

  useEffect(() => {
    if (selectedNode && autoLoadedNodeRef.current !== selectedNode) {
      autoLoadedNodeRef.current = selectedNode;
      void loadMinecraftState(true);
    }
  }, [loadMinecraftState, selectedNode]);

  const pendingApprovals = useMemo(
    () => tasks.filter((task) => task.status === "pending-approval"),
    [tasks],
  );

  const handleSaveToken = (event: FormEvent) => {
    event.preventDefault();
    const cleaned = tokenInput.trim();
    localStorage.setItem("dsh-game-token", cleaned);
    setToken(cleaned);
    autoLoadedNodeRef.current = "";
  };

  const handleCreateInstance = async (event: FormEvent) => {
    event.preventDefault();
    if (!eulaAccepted) {
      setError("创建 Minecraft 实例前必须先明确勾选同意 Mojang EULA");
      return;
    }
    const res = await executeTool("minecraft.instance.create", {
      instanceId: instanceId.trim(),
      core: selectedCore,
      minecraftVersion: version.trim(),
      port,
      minRamMb: Math.min(1024, ramMb),
      maxRamMb: ramMb,
      eulaAccepted: true,
    });
    if (res) {
      setCreateOpen(false);
    }
  };

  const handleTaskAction = async (taskId: string, action: "approve" | "reject" | "cancel") => {
    try {
      await api(`/api/tasks/${taskId}/${action}`, { method: "POST" });
      setNotice(`任务已执行 ${action}。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`已复制 ${label}`);
    } catch {
      setError("浏览器拒绝访问剪贴板，请手动复制");
    }
  };

  if (!token) {
    return (
      <div className={styles.connectWrap}>
        <section className={styles.connectCard}>
          <div>
            <h1 className={styles.connectTitle}>AI Game Server</h1>
            <p className={styles.connectDesc}>输入控制中心启动时生成的本地 Bearer 令牌以连接。</p>
          </div>
          <form className={styles.connectForm} onSubmit={handleSaveToken}>
            <input
              className={`${styles.connectInput} mono`}
              type="password"
              placeholder="粘贴 Bearer 令牌"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              required
            />
            <button type="submit" className={styles.connectBtn}>
              连接控制中心
            </button>
          </form>
        </section>
      </div>
    );
  }

  const shellVars = {
    "--left-base-width": `${leftWidth}px`,
    "--right-base-width": `${rightWidth}px`,
  } as CSSProperties;

  return (
    <div
      ref={shellRef}
      className={styles.shell}
      style={shellVars}
      data-left-open={String(leftOpen)}
      data-right-open={String(rightOpen)}
    >
      <div className={styles.railPane}>
        <IconRail
          activeView={activeView}
          onSelectView={setActiveView}
          themeMode={themeMode}
          onChangeThemeMode={setThemeMode}
          nodes={nodes}
          selectedNodeId={selectedNode}
          onOpenSettings={(tab) => {
            setSettingsTab(tab);
            setSettingsOpen(true);
          }}
          onDisconnect={handleDisconnect}
          pendingApprovalCount={pendingApprovals.length}
        />
      </div>

      <div className={styles.leftPane} data-region="left-pane">
        <SecondarySidebar
          activeView={activeView}
          instances={instances}
          selectedInstanceId={selectedInstanceId}
          onSelectInstance={setSelectedInstanceId}
          consoleLogLevel={consoleLogLevel}
          onChangeConsoleLogLevel={setConsoleLogLevel}
          approvalsSection={approvalsSection}
          onChangeApprovalsSection={setApprovalsSection}
          pendingCount={pendingApprovals.length}
          tasksCount={tasks.length}
          eventsCount={events.length}
          mcpSection={mcpSection}
          onChangeMcpSection={setMcpSection}
          nodesCount={nodes.length}
          coresCount={cores.length}
          selectedNodeId={selectedNode}
          onRefresh={() => {
            void refreshAll();
            void loadMinecraftState(false);
          }}
          onOpenCreate={() => setCreateOpen(true)}
          busy={busy}
        />
      </div>

      {leftOpen && (
        <ResizeHandle
          side="left"
          dragState={dragState}
          onStartResize={startResize}
          onKeyDown={handleKeyDown}
        />
      )}

      <div className={styles.centerPane}>
        <BentoStage
          activeView={activeView}
          onSelectView={setActiveView}
          leftOpen={leftOpen}
          onToggleLeft={() => setLeftOpen((prev) => !prev)}
          rightOpen={rightOpen}
          onToggleRight={() => setRightOpen((prev) => !prev)}
          instances={instances}
          selectedInstanceId={selectedInstanceId}
          onSelectInstance={setSelectedInstanceId}
          consoleLogLevel={consoleLogLevel}
          onChangeConsoleLogLevel={setConsoleLogLevel}
          approvalsSection={approvalsSection}
          mcpSection={mcpSection}
          nodes={nodes}
          cores={cores}
          logs={logs}
          tasks={tasks}
          events={events}
          mcpConfig={mcpConfig}
          selectedNodeId={selectedNode}
          busy={busy}
          tokenInput={tokenInput}
          onChangeTokenInput={setTokenInput}
          onSaveToken={handleSaveToken}
          onExecuteTool={executeTool}
          onRefresh={async () => {
            await refreshAll();
            await loadMinecraftState(false);
          }}
          onOpenCreate={() => setCreateOpen(true)}
          onTaskAction={(taskId, action) => void handleTaskAction(taskId, action)}
          onCopyText={(text, label) => void copyText(text, label)}
        />
      </div>

      {rightOpen && (
        <ResizeHandle
          side="right"
          dragState={dragState}
          onStartResize={startResize}
          onKeyDown={handleKeyDown}
        />
      )}

      <div className={styles.rightPane} data-region="right-pane">
        <RightInspector
          pendingApprovals={pendingApprovals}
          events={events}
          onCloseRight={() => setRightOpen(false)}
          onTaskAction={(taskId, action) => void handleTaskAction(taskId, action)}
        />
      </div>

      <CreateInstanceModal
        open={createOpen}
        cores={cores}
        selectedCore={selectedCore}
        onChangeCore={setSelectedCore}
        instanceId={instanceId}
        onChangeInstanceId={setInstanceId}
        version={version}
        onChangeVersion={setVersion}
        port={port}
        onChangePort={setPort}
        ramMb={ramMb}
        onChangeRamMb={setRamMb}
        eulaAccepted={eulaAccepted}
        onChangeEulaAccepted={setEulaAccepted}
        busy={busy}
        onClose={() => setCreateOpen(false)}
        onCheckEnv={() => void executeTool("minecraft.environment.check", { core: selectedCore, minecraftVersion: version })}
        onSubmit={handleCreateInstance}
      />

      <SettingsDialog
        open={settingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        themeMode={themeMode}
        onChangeThemeMode={setThemeMode}
        onResetLayout={handleResetLayout}
        cores={cores}
        defaultCore={selectedCore}
        onChangeDefaultCore={setSelectedCore}
        defaultVersion={version}
        onChangeDefaultVersion={setVersion}
        defaultPort={port}
        onChangeDefaultPort={setPort}
        defaultRamMb={ramMb}
        onChangeDefaultRamMb={setRamMb}
        nodes={nodes}
        selectedNodeId={selectedNode}
        onSelectNode={setSelectedNode}
        mcpConfig={mcpConfig}
        tokenInput={tokenInput}
        onChangeTokenInput={setTokenInput}
        onSaveToken={handleSaveToken}
        onDisconnect={handleDisconnect}
        onCopyText={(text, label) => void copyText(text, label)}
      />

      {(error || notice) && (
        <div className={`${styles.toast} ${error ? styles.toastError : ""}`} role={error ? "alert" : "status"}>
          <span>{error || notice}</span>
          <button
            type="button"
            className={styles.toastClose}
            onClick={() => {
              setError("");
              setNotice("");
            }}
          >
            关闭
          </button>
        </div>
      )}
    </div>
  );
}
