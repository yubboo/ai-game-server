import { useEffect } from "react";
import type { FormEvent } from "react";
import type { MinecraftCoreInfo, NodeRecord } from "@ai-game-server/core-contracts";
import type { McpConfigReply, ThemeMode } from "../types/control-center.ts";
import { AiModelSettingsSection } from "./AiModelSettingsSection.tsx";
import { CloseIcon } from "./Icons.tsx";
import { ThemeQuickSwitch } from "./ThemeQuickSwitch.tsx";
import styles from "./SettingsDialog.module.css";

export type SettingsTab = "appearance" | "models" | "defaults" | "nodes" | "mcp" | "security";

interface SettingsDialogProps {
  open: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  onClose: () => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onResetLayout: () => void;
  cores: MinecraftCoreInfo[];
  defaultCore: string;
  onChangeDefaultCore: (value: string) => void;
  defaultVersion: string;
  onChangeDefaultVersion: (value: string) => void;
  defaultPort: number;
  onChangeDefaultPort: (value: number) => void;
  defaultRamMb: number;
  onChangeDefaultRamMb: (value: number) => void;
  nodes: NodeRecord[];
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  mcpConfig: McpConfigReply | null;
  tokenInput: string;
  onChangeTokenInput: (value: string) => void;
  onSaveToken: (event: FormEvent) => void;
  onDisconnect: () => void;
  onCopyText: (text: string, label: string) => void;
  onAiConfigUpdated?: () => void;
}

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "appearance", label: "外观与布局" },
  { id: "models", label: "AI 模型配置" },
  { id: "defaults", label: "建服默认项" },
  { id: "nodes", label: "节点与工具" },
  { id: "mcp", label: "MCP 接入与令牌" },
  { id: "security", label: "安全与快捷键" },
];

export function SettingsDialog({
  open,
  activeTab,
  onChangeTab,
  onClose,
  themeMode,
  onChangeThemeMode,
  onResetLayout,
  cores,
  defaultCore,
  onChangeDefaultCore,
  defaultVersion,
  onChangeDefaultVersion,
  defaultPort,
  onChangeDefaultPort,
  defaultRamMb,
  onChangeDefaultRamMb,
  nodes,
  selectedNodeId,
  onSelectNode,
  mcpConfig,
  tokenInput,
  onChangeTokenInput,
  onSaveToken,
  onDisconnect,
  onCopyText,
  onAiConfigUpdated,
}: SettingsDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const activeTabLabel = TABS.find((t) => t.id === activeTab)?.label ?? "设置";
  const activeNode = nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null;

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label="设置中心"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.dialog}>
        <nav className={styles.nav} aria-label="设置分类">
          <div className={styles.navTitle}>设置</div>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`${styles.navItem} ${activeTab === tab.id ? styles.navItemActive : ""}`}
              onClick={() => onChangeTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <section className={styles.content}>
          <header className={styles.head}>
            <h2 className={styles.headTitle}>{activeTabLabel}</h2>
            <button type="button" className={styles.closeBtn} aria-label="关闭设置" onClick={onClose}>
              <CloseIcon />
            </button>
          </header>

          <div key={activeTab} className={styles.body}>
            {activeTab === "appearance" && (
              <>
                <div className={styles.row}>
                  <div>
                    <div className={styles.rowTitle}>外观主题</div>
                    <div className={styles.rowDesc}>支持深色、跟随系统与浅色三档即时切换</div>
                  </div>
                  <ThemeQuickSwitch mode={themeMode} onChangeMode={onChangeThemeMode} />
                </div>

                <div className={styles.row}>
                  <div>
                    <div className={styles.rowTitle}>工作台布局重置</div>
                    <div className={styles.rowDesc}>恢复左二栏与右侧栏默认宽度及展开状态</div>
                  </div>
                  <button type="button" className={styles.btnGhost} onClick={onResetLayout}>
                    恢复默认布局
                  </button>
                </div>
              </>
            )}

            {activeTab === "models" && <AiModelSettingsSection onConfigUpdated={onAiConfigUpdated} />}

            {activeTab === "defaults" && (
              <div className={styles.formGrid}>
                <label className={styles.field}>
                  <span>默认服务端核心</span>
                  <select className={styles.input} value={defaultCore} onChange={(e) => onChangeDefaultCore(e.target.value)}>
                    {cores.filter((c) => c.implemented).length === 0 && <option value="paper">Paper</option>}
                    {cores
                      .filter((c) => c.implemented)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>

                <label className={styles.field}>
                  <span>默认 Minecraft 版本</span>
                  <input
                    className={`${styles.input} mono`}
                    value={defaultVersion}
                    onChange={(e) => onChangeDefaultVersion(e.target.value)}
                  />
                </label>

                <label className={styles.field}>
                  <span>默认服务端口</span>
                  <input
                    className={`${styles.input} mono`}
                    type="number"
                    min={1024}
                    max={65535}
                    value={defaultPort}
                    onChange={(e) => onChangeDefaultPort(Number(e.target.value) || 25565)}
                  />
                </label>

                <label className={styles.field}>
                  <span>默认最大内存 (MB)</span>
                  <input
                    className={`${styles.input} mono`}
                    type="number"
                    min={1024}
                    step={512}
                    value={defaultRamMb}
                    onChange={(e) => onChangeDefaultRamMb(Number(e.target.value) || 4096)}
                  />
                </label>
              </div>
            )}

            {activeTab === "nodes" && (
              <>
                <div className={styles.row}>
                  <div>
                    <div className={styles.rowTitle}>宿主机 Daemon 节点</div>
                    <div className={styles.rowDesc}>已连接的本机或远端游戏进程宿主</div>
                  </div>
                  {nodes.length > 0 && (
                    <select className={styles.input} value={selectedNodeId} onChange={(e) => onSelectNode(e.target.value)}>
                      {nodes.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.name} ({node.online ? "在线" : "离线"})
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {activeNode ? (
                  <div>
                    <div className={styles.rowTitle} style={{ marginBottom: 8 }}>
                      已注册受控工具（{activeNode.tools.length}）
                    </div>
                    <div className={styles.toolList}>
                      {activeNode.tools.map((tool) => (
                        <span key={tool.name} className={`${styles.toolChip} mono`}>
                          {tool.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className={styles.rowDesc}>暂无已注册节点，请确认宿主机 Daemon 已运行。</div>
                )}
              </>
            )}

            {activeTab === "mcp" && (
              <>
                <div className={styles.row}>
                  <div>
                    <div className={styles.rowTitle}>外部 MCP 接入配置</div>
                    <div className={styles.rowDesc}>供外部官方 DSH 或其他 MCP 客户端通过 Streamable HTTP 对接</div>
                  </div>
                  {mcpConfig && (
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      onClick={() => onCopyText(mcpConfig.dshPatchYaml, "cordis.patch.yml")}
                    >
                      复制 Patch
                    </button>
                  )}
                </div>
                {mcpConfig && <pre className={`${styles.codeBlock} mono`}>{mcpConfig.dshPatchYaml}</pre>}

                <form
                  onSubmit={(e) => {
                    onSaveToken(e);
                    onClose();
                  }}
                  style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
                >
                  <input
                    className={`${styles.input} mono`}
                    style={{ flex: 1, minWidth: 200 }}
                    type="password"
                    placeholder="更新 Bearer 令牌"
                    value={tokenInput}
                    onChange={(e) => onChangeTokenInput(e.target.value)}
                  />
                  <button type="submit" className={styles.btnPrimary}>
                    更新连接
                  </button>
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.btnDanger}`}
                    onClick={() => {
                      onDisconnect();
                      onClose();
                    }}
                  >
                    断开并清除令牌
                  </button>
                </form>
              </>
            )}

            {activeTab === "security" && (
              <>
                <div className={styles.row}>
                  <div>
                    <div className={styles.rowTitle}>安全边界锁定</div>
                    <div className={styles.rowDesc}>
                      禁止向 AI 开放通用 Shell、宿主机任意文件与 Docker Socket；Paper/Vanilla 强制哈希校验；创建强制显式勾选 EULA。
                    </div>
                  </div>
                </div>
                <div className={styles.row}>
                  <span className={styles.rowTitle}>打开设置中心</span>
                  <span className={`${styles.kbd} mono`}>Ctrl + ,</span>
                </div>
                <div className={styles.row}>
                  <span className={styles.rowTitle}>展开 / 收起左侧实例栏</span>
                  <span className={`${styles.kbd} mono`}>Ctrl + B</span>
                </div>
                <div className={styles.row}>
                  <span className={styles.rowTitle}>展开 / 收起右侧活动栏</span>
                  <span className={`${styles.kbd} mono`}>Ctrl + J</span>
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
