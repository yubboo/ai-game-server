/**
 * 内置 AI 运维助手纯聊天工作区（apps/web/src/components/AiAssistantPanel.tsx）
 * 职责：专注多轮对话式开服、巡检与崩溃排障；底部采用一体式悬浮输入框，
 *       左下角模型胶囊直达「设置中心 → AI 模型配置」，彻底将聊天与后台模型配置解耦。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { PublicAiConfig } from "./AiModelSettingsSection.tsx";
import { PlusIcon, ShieldIcon, SparklesIcon } from "./Icons.tsx";
import styles from "./AiAssistantPanel.module.css";

interface AiToolTraceItem {
  id: string;
  name: string;
  riskLevel: "L0" | "L1" | "L2";
  arguments: Record<string, unknown>;
  ok: boolean;
  result: unknown;
}

interface ChatItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
  toolTrace?: AiToolTraceItem[];
}

interface AiAssistantPanelProps {
  selectedInstanceId: string;
  configRevision: number;
  onOpenModelSettings: () => void;
  onRefreshDashboard: () => Promise<void>;
}

const QUICK_PROMPTS = [
  "检查本机 Java 环境是否支持 Minecraft 1.21.4",
  "列出当前所有游戏服实例与看门狗状态",
  "分析当前实例最近的崩溃日志并给出修复建议",
  "查看当前支持哪些 Minecraft 服务端核心",
];

function riskPillClass(level: "L0" | "L1" | "L2"): string {
  if (level === "L2") return styles.statusDanger ?? "";
  if (level === "L1") return styles.statusWarn ?? "";
  return styles.statusOk ?? "";
}

export function AiAssistantPanel({
  selectedInstanceId,
  configRevision,
  onOpenModelSettings,
  onRefreshDashboard,
}: AiAssistantPanelProps) {
  const [config, setConfig] = useState<PublicAiConfig | null>(null);
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/config");
      if (!res.ok) return;
      const data = (await res.json()) as { config?: PublicAiConfig };
      if (data.config) setConfig(data.config);
    } catch {
      // 静默忽略网络瞬断，保持当前状态展示。
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig, configRevision]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    if (config && !config.configured) {
      onOpenModelSettings();
      return;
    }

    const userMsg: ChatItem = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput("");
    setSending(true);

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          selectedInstanceId: selectedInstanceId || undefined,
        }),
      });
      const data = (await res.json()) as {
        reply?: string;
        model?: string;
        toolTrace?: AiToolTraceItem[];
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message ?? "AI 响应失败");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: data.reply ?? "已完成处理。",
          model: data.model,
          toolTrace: data.toolTrace ?? [],
        },
      ]);

      if (data.toolTrace?.some((t) => t.riskLevel === "L1" && t.ok)) {
        void onRefreshDashboard();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: `请求失败：${err instanceof Error ? err.message : String(err)}`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(input);
    }
  };

  const modelLabel = config?.configured ? config.model : "配置 AI 模型";

  return (
    <div className={styles.panel}>
      <section className={styles.chatShell}>
        <div className={styles.messageList} ref={listRef}>
          {messages.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyTitle}>直接对话开服、巡检与崩溃排障</div>
              <div className={styles.emptyDesc}>
                内置 18 个受控运维工具：改配置前自动创建快照并登记 Watchdog 护栏，L2 高危删除默认硬拦截。
              </div>
              <div className={styles.quickPrompts}>
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className={styles.quickChip}
                    onClick={() => void sendMessage(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`${styles.msgRow} ${msg.role === "user" ? styles.msgUser : styles.msgAssistant}`}
              >
                {msg.toolTrace && msg.toolTrace.length > 0 && (
                  <div className={styles.traceList}>
                    {msg.toolTrace.map((trace) => (
                      <details key={trace.id} className={styles.traceItem}>
                        <summary className={styles.traceSummary}>
                          <span className="mono">工具调用：{trace.name}</span>
                          <span className={`${styles.statusPill} ${riskPillClass(trace.riskLevel)} mono`}>
                            {trace.riskLevel} · {trace.ok ? "成功" : "已拦截/失败"}
                          </span>
                        </summary>
                        <pre className={`${styles.tracePre} mono`}>
                          {JSON.stringify({ arguments: trace.arguments, result: trace.result }, null, 2)}
                        </pre>
                      </details>
                    ))}
                  </div>
                )}
                <div className={`${styles.bubble} ${msg.role === "user" ? styles.bubbleUser : styles.bubbleAssistant}`}>
                  {msg.content}
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className={`${styles.msgRow} ${styles.msgAssistant}`}>
              <div className={`${styles.bubble} ${styles.bubbleAssistant}`}>正在思考并调用受控运维工具...</div>
            </div>
          )}
        </div>

        <div className={styles.composerBox}>
          <textarea
            className={styles.textarea}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              selectedInstanceId
                ? `输入任何运维问题（当前聚焦实例：${selectedInstanceId}），Enter 发送 / Shift+Enter 换行`
                : "输入任何问题，例如：检查 Java 环境、查看崩溃日志、创建 Paper 1.21.4 服..."
            }
          />

          <div className={styles.composerToolbar}>
            <div className={styles.toolbarGroup}>
              <button
                type="button"
                className={styles.iconActionBtn}
                title="新建对话"
                aria-label="新建对话"
                disabled={sending || messages.length === 0}
                onClick={() => setMessages([])}
              >
                <PlusIcon size={16} />
              </button>

              <button
                type="button"
                className={styles.modelPillBtn}
                title="打开设置中心配置 AI 模型"
                onClick={onOpenModelSettings}
              >
                <SparklesIcon size={13} />
                <span className="mono">{modelLabel}</span>
                <span className={`${styles.modelDot} ${config?.configured ? styles.modelDotReady : ""}`} />
                <span aria-hidden="true">⌄</span>
              </button>
            </div>

            <div className={styles.toolbarGroup}>
              <span className={styles.guardBadge} title="L0 只读放行 / L1 变更前自动快照 / L2 高危硬拦截">
                <ShieldIcon size={14} />
                <span>L0/L1/L2 护栏</span>
              </span>

              <button
                type="button"
                className={styles.sendCircleBtn}
                title="发送消息"
                aria-label="发送消息"
                disabled={sending || !input.trim()}
                onClick={() => void sendMessage(input)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 19V5" />
                  <path d="m5 12 7-7 7 7" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
