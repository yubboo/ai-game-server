import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import type {
  LogEntry,
  MinecraftInstanceSummary,
  ToolExecutionResponse,
} from "@ai-game-server/core-contracts";
import { stripAnsi } from "../layout/ansi.ts";
import { CATEGORY_LABELS, INSTANCE_STATE_LABELS } from "../types/control-center.ts";
import styles from "./InstanceDetailPanel.module.css";

type DetailTab = "overview" | "files" | "logs";

const QUICK_FILES = ["server.properties", "bukkit.yml", "paper-global.yml", "eula.txt"];
const QUICK_COMMANDS = ["list", "save-all", "tps"];
const READ_ONLY_FILES = new Set(["eula.txt", "instance.json"]);

interface InstanceDetailPanelProps {
  instance: MinecraftInstanceSummary;
  logs: LogEntry[];
  selectedNodeId: string;
  busy: boolean;
  onBack: () => void;
  onExecuteTool: (
    toolName: string,
    input?: Record<string, unknown>,
    silent?: boolean,
  ) => Promise<ToolExecutionResponse | null>;
}

function formatResult(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function InstanceDetailPanel({
  instance,
  logs,
  selectedNodeId,
  busy,
  onBack,
  onExecuteTool,
}: InstanceDetailPanelProps) {
  const [tab, setTab] = useState<DetailTab>("overview");
  const [diagnosticLabel, setDiagnosticLabel] = useState("");
  const [diagnosticResult, setDiagnosticResult] = useState<string | null>(null);

  const [relativePath, setRelativePath] = useState("server.properties");
  const [loadedPath, setLoadedPath] = useState("");
  const [fileContent, setFileContent] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState("");

  const [logKeyword, setLogKeyword] = useState("");
  const [tailedLogs, setTailedLogs] = useState<string[] | null>(null);
  const [commandInput, setCommandInput] = useState("");

  const running = instance.state === "running";
  const loadedBaseName = loadedPath.split("/").pop()?.toLowerCase() ?? "";
  const isReadOnlyFile = READ_ONLY_FILES.has(loadedBaseName);
  const isDirty = fileContent !== null && draftContent !== fileContent;

  const liveLogs = useMemo(() => {
    const key = logKeyword.trim().toLowerCase();
    return logs
      .filter((entry) => entry.instanceId === instance.instanceId)
      .filter((entry) => (!key ? true : entry.line.toLowerCase().includes(key)))
      .slice(-150);
  }, [instance.instanceId, logKeyword, logs]);

  const runHealthCheck = async () => {
    const res = await onExecuteTool("minecraft.instance.health", { instanceId: instance.instanceId });
    if (res?.task.status === "succeeded") {
      setDiagnosticLabel("健康检查结果");
      setDiagnosticResult(formatResult(res.task.result));
      setTab("overview");
    }
  };

  const runEnvCheck = async () => {
    const res = await onExecuteTool("minecraft.environment.check", {
      core: instance.core,
      minecraftVersion: instance.minecraftVersion,
    });
    if (res?.task.status === "succeeded") {
      setDiagnosticLabel("Java 环境检测结果");
      setDiagnosticResult(formatResult(res.task.result));
      setTab("overview");
    }
  };

  const readFile = async (path: string) => {
    const clean = path.trim();
    if (!clean) return;
    setRelativePath(clean);
    const res = await onExecuteTool("minecraft.files.read", {
      instanceId: instance.instanceId,
      relativePath: clean,
    });
    if (res?.task.status === "succeeded") {
      const payload = res.task.result as { content?: string; relativePath?: string } | string | undefined;
      const text =
        typeof payload === "string"
          ? payload
          : payload && typeof payload.content === "string"
            ? payload.content
            : formatResult(payload);
      const resolvedPath =
        typeof payload === "object" && payload && typeof payload.relativePath === "string"
          ? payload.relativePath
          : clean;
      setLoadedPath(resolvedPath);
      setFileContent(text);
      setDraftContent(text);
    }
  };

  const handleReadFileSubmit = (event: FormEvent) => {
    event.preventDefault();
    void readFile(relativePath);
  };

  const handleSaveFile = async () => {
    if (!loadedPath || isReadOnlyFile || !isDirty) return;
    const res = await onExecuteTool("minecraft.files.write", {
      instanceId: instance.instanceId,
      relativePath: loadedPath,
      content: draftContent,
    });
    if (res && !res.approvalRequired && res.task.status === "succeeded") {
      setFileContent(draftContent);
    }
  };

  const handleTailLogs = async () => {
    const keyword = logKeyword.trim();
    const res = await onExecuteTool("minecraft.logs.tail", {
      instanceId: instance.instanceId,
      lines: 120,
      ...(keyword ? { keyword } : {}),
    });
    if (res?.task.status === "succeeded") {
      const payload = res.task.result as { lines?: string[] } | string[] | undefined;
      if (Array.isArray(payload)) {
        setTailedLogs(payload);
      } else if (payload && Array.isArray(payload.lines)) {
        setTailedLogs(payload.lines);
      }
    }
  };

  const handleSendCommand = async (cmdText: string) => {
    const cleaned = cmdText.trim();
    if (!cleaned) return;
    const res = await onExecuteTool("minecraft.command.send", {
      instanceId: instance.instanceId,
      command: cleaned,
    });
    if (res) {
      setCommandInput("");
    }
  };

  const handleCommandSubmit = (event: FormEvent) => {
    event.preventDefault();
    void handleSendCommand(commandInput);
  };

  return (
    <div className={styles.wrap}>
      <button type="button" className={styles.backBtn} onClick={onBack}>
        ← 返回全部实例
      </button>

      <header className={styles.head}>
        <div>
          <div className={styles.titleRow}>
            <h1 className={`${styles.title} mono`}>{instance.instanceId}</h1>
            <span className={`${styles.statePill} ${running ? styles.stateRunning : ""}`}>
              <span className={`${styles.dot} ${running ? `${styles.dotRunning} pulse-live` : ""}`} />
              {INSTANCE_STATE_LABELS[instance.state] ?? instance.state}
            </span>
          </div>
          <div className={`${styles.sub} mono`}>
            {instance.core} {instance.minecraftVersion} ({CATEGORY_LABELS[instance.category] ?? instance.category}) · 端口 :{instance.port}
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={!selectedNodeId || busy}
            onClick={() => void runEnvCheck()}
          >
            检测 Java
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            disabled={!selectedNodeId || busy}
            onClick={() => void runHealthCheck()}
          >
            健康检查
          </button>
          <button
            type="button"
            className={running ? styles.btnGhost : styles.btnPrimary}
            disabled={!selectedNodeId || busy}
            onClick={() =>
              void onExecuteTool(running ? "minecraft.instance.stop" : "minecraft.instance.start", {
                instanceId: instance.instanceId,
              })
            }
          >
            {running ? "优雅停服" : "启动实例"}
          </button>
        </div>
      </header>

      <div className={styles.tabs} role="tablist" aria-label="实例详情标签">
        {(
          [
            ["overview", "概览"],
            ["files", "沙箱配置"],
            ["logs", "实时日志与指令"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <section className={styles.infoGrid}>
            <div className={styles.infoCard}>
              <div className={styles.infoLabel}>核心与构建</div>
              <div className={`${styles.infoValue} mono`}>
                {instance.core} #{instance.build}
              </div>
            </div>
            <div className={styles.infoCard}>
              <div className={styles.infoLabel}>监听端口</div>
              <div className={`${styles.infoValue} mono`}>:{instance.port}</div>
            </div>
            <div className={styles.infoCard}>
              <div className={styles.infoLabel}>内存配额</div>
              <div className={`${styles.infoValue} mono`}>
                {instance.minRamMb}–{instance.maxRamMb} MB
              </div>
            </div>
            <div className={styles.infoCard}>
              <div className={styles.infoLabel}>最低 Java</div>
              <div className={`${styles.infoValue} mono`}>Java {instance.minimumJava}+</div>
            </div>
          </section>

          {diagnosticResult !== null ? (
            <section className={styles.resultBox}>
              <div className={styles.resultTitle}>{diagnosticLabel}</div>
              <pre className={`${styles.codeBlock} mono`}>{diagnosticResult}</pre>
            </section>
          ) : (
            <div className={styles.hint}>
              点击上方「健康检查」或「检测 Java」获取该实例的实时诊断结果；所有启停、配置写入与控制台指令变更均走右侧审批队列并落库审计。
            </div>
          )}
        </>
      )}

      {tab === "files" && (
        <>
          <div className={styles.toolbar}>
            <div className={styles.quickFiles}>
              {QUICK_FILES.map((file) => (
                <button
                  key={file}
                  type="button"
                  className={`${styles.chip} ${relativePath === file ? styles.chipActive : ""} mono`}
                  disabled={!selectedNodeId || busy}
                  onClick={() => void readFile(file)}
                >
                  {file}
                </button>
              ))}
            </div>
            <form className={styles.pathForm} onSubmit={handleReadFileSubmit}>
              <input
                className={`${styles.input} mono`}
                value={relativePath}
                onChange={(e) => setRelativePath(e.target.value)}
                placeholder="相对路径（如 server.properties）"
              />
              <button type="submit" className={styles.btnGhost} disabled={!selectedNodeId || busy}>
                读取
              </button>
            </form>
          </div>

          {fileContent === null ? (
            <pre className={`${styles.codeBlock} mono`}>
              点击上方快捷文件或输入实例沙箱内的相对路径进行读取与受控编辑（写入前自动备份至 .backups/，需人工审批）。
            </pre>
          ) : (
            <>
              <div className={styles.editorBar}>
                <div className={styles.actions}>
                  <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                    {loadedPath}
                  </span>
                  {isReadOnlyFile ? (
                    <span className={styles.readOnlyTag}>受保护只读文件</span>
                  ) : isDirty ? (
                    <span className={styles.dirtyTag}>有未提交修改</span>
                  ) : (
                    <span className={styles.hint}>写入前自动备份</span>
                  )}
                </div>

                {!isReadOnlyFile && (
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.btnGhost}
                      disabled={!isDirty || busy}
                      onClick={() => setDraftContent(fileContent)}
                    >
                      放弃修改
                    </button>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={!isDirty || !selectedNodeId || busy}
                      onClick={() => void handleSaveFile()}
                    >
                      保存变更（需审批）
                    </button>
                  </div>
                )}
              </div>

              <textarea
                className={`${styles.editorArea} mono`}
                aria-label="沙箱配置文件编辑器"
                value={draftContent}
                readOnly={isReadOnlyFile}
                onChange={(e) => setDraftContent(e.target.value)}
                spellCheck={false}
              />
            </>
          )}
        </>
      )}

      {tab === "logs" && (
        <>
          <div className={styles.toolbar}>
            <input
              className={`${styles.input} mono`}
              style={{ maxWidth: 260 }}
              value={logKeyword}
              onChange={(e) => setLogKeyword(e.target.value)}
              placeholder="按关键字过滤日志（如 WARN / ERROR）"
            />
            <div className={styles.actions}>
              {tailedLogs !== null && (
                <button type="button" className={styles.btnGhost} onClick={() => setTailedLogs(null)}>
                  切回 SSE 实时流
                </button>
              )}
              <button
                type="button"
                className={styles.btnGhost}
                disabled={!selectedNodeId || busy}
                onClick={() => void handleTailLogs()}
              >
                拉取最近 120 行
              </button>
            </div>
          </div>

          <pre className={`${styles.codeBlock} mono`}>
            {tailedLogs !== null
              ? tailedLogs.length > 0
                ? tailedLogs.map(stripAnsi).join("\n")
                : "未找到匹配的日志行。"
              : liveLogs.length > 0
                ? liveLogs.map((l) => `[${l.at.slice(11, 19)}] [${l.level.toUpperCase()}] ${stripAnsi(l.line)}`).join("\n")
                : "暂无该实例的实时日志输出，可点击「拉取最近 120 行」读取 logs/latest.log。"}
          </pre>

          <form className={styles.commandBar} onSubmit={handleCommandSubmit}>
            <div className={styles.quickFiles}>
              {QUICK_COMMANDS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  className={`${styles.chip} mono`}
                  disabled={!running || !selectedNodeId || busy}
                  onClick={() => void handleSendCommand(cmd)}
                >
                  {cmd}
                </button>
              ))}
            </div>
            <input
              className={`${styles.input} mono`}
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              disabled={!running}
              placeholder={running ? "输入受控服务端指令（如 list / say Hello）..." : "实例未运行，启动后可发送控制台指令"}
            />
            <button
              type="submit"
              className={styles.btnPrimary}
              disabled={!running || !commandInput.trim() || !selectedNodeId || busy}
            >
              发送指令（需审批）
            </button>
          </form>
        </>
      )}
    </div>
  );
}
