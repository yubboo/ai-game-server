/**
 * 设置中心：AI 模型配置独立子面板（apps/web/src/components/AiModelSettingsSection.tsx）
 * 职责：专门负责管理 OpenAI 兼容模型（厂商预设、Base URL、Model、脱敏 API Key 与连通性测试），
 *       与前端聊天对话区彻底解耦。
 */

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import styles from "./SettingsDialog.module.css";

export interface PublicAiConfig {
  configured: boolean;
  providerPreset: string;
  baseUrl: string;
  model: string;
  apiKeyMasked: string;
  temperature: number;
  maxToolSteps: number;
}

interface AiModelSettingsSectionProps {
  onConfigUpdated?: (config: PublicAiConfig) => void;
}

const PROVIDER_PRESETS = [
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    id: "dashscope",
    label: "阿里云百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  { id: "siliconflow", label: "硅基流动", baseUrl: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3" },
  { id: "ollama", label: "本地 Ollama", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b" },
  { id: "custom", label: "自定义", baseUrl: "", model: "" },
] as const;

export function AiModelSettingsSection({ onConfigUpdated }: AiModelSettingsSectionProps) {
  const [config, setConfig] = useState<PublicAiConfig | null>(null);
  const [providerPreset, setProviderPreset] = useState("deepseek");
  const [baseUrl, setBaseUrl] = useState("https://api.deepseek.com/v1");
  const [model, setModel] = useState("deepseek-chat");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [temperature, setTemperature] = useState(0.2);
  const [maxToolSteps, setMaxToolSteps] = useState(6);
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/config");
      if (!res.ok) return;
      const data = (await res.json()) as { config?: PublicAiConfig };
      if (!data.config) return;
      setConfig(data.config);
      setProviderPreset(data.config.providerPreset);
      setBaseUrl(data.config.baseUrl);
      setModel(data.config.model);
      setTemperature(data.config.temperature);
      setMaxToolSteps(data.config.maxToolSteps);
    } catch {
      setFeedback("读取模型配置失败，请确认本地服务正常运行。");
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const applyPreset = (presetId: string) => {
    setProviderPreset(presetId);
    const preset = PROVIDER_PRESETS.find((item) => item.id === presetId);
    if (preset && preset.id !== "custom") {
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    }
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFeedback("");
    try {
      const res = await fetch("/api/ai/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerPreset,
          baseUrl: baseUrl.trim(),
          model: model.trim(),
          temperature,
          maxToolSteps,
          ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        }),
      });
      const data = (await res.json()) as { config?: PublicAiConfig; message?: string };
      if (!res.ok || !data.config) {
        throw new Error(data.message ?? "保存失败");
      }
      setConfig(data.config);
      setApiKeyInput("");
      setFeedback("模型配置已保存至本机 data/ai-config.json。");
      onConfigUpdated?.(data.config);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback("");
    try {
      const res = await fetch("/api/ai/test", { method: "POST" });
      const data = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(data.message ?? "连通性测试失败");
      setFeedback(data.message ?? "连通性测试通过。");
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleClearKey = async () => {
    setSaving(true);
    setFeedback("");
    try {
      const res = await fetch("/api/ai/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearApiKey: true }),
      });
      const data = (await res.json()) as { config?: PublicAiConfig; message?: string };
      if (!res.ok || !data.config) throw new Error(data.message ?? "清除失败");
      setConfig(data.config);
      setApiKeyInput("");
      setFeedback("已清除本地保存的 API Key。");
      onConfigUpdated?.(data.config);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className={styles.row}>
        <div>
          <div className={styles.rowTitle}>OpenAI 兼容模型服务商</div>
          <div className={styles.rowDesc}>
            {config?.configured
              ? `当前生效：${config.model}（${config.apiKeyMasked || "免密钥"}）`
              : "配置后即可在「AI 运维助手」中直接对话开服与诊断崩溃"}
          </div>
        </div>
        <button
          type="button"
          className={styles.btnGhost}
          disabled={testing || saving}
          onClick={() => void handleTest()}
        >
          {testing ? "测试中..." : "测试连通性"}
        </button>
      </div>

      <div className={styles.toolList}>
        {PROVIDER_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={providerPreset === preset.id ? styles.btnPrimary : styles.btnGhost}
            onClick={() => applyPreset(preset.id)}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className={styles.formGrid}>
        <label className={styles.field}>
          <span>Base URL</span>
          <input
            className={`${styles.input} mono`}
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.deepseek.com/v1"
            required
          />
        </label>

        <label className={styles.field}>
          <span>Model 名称</span>
          <input
            className={`${styles.input} mono`}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="deepseek-chat"
            required
          />
        </label>

        <label className={styles.field}>
          <span>API Key（仅保存在本机服务端）</span>
          <input
            type="password"
            className={`${styles.input} mono`}
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={config?.apiKeyMasked ? `已保存：${config.apiKeyMasked}（留空保持不变）` : "sk-..."}
          />
        </label>

        <label className={styles.field}>
          <span>单轮最大工具步数（1-12）</span>
          <input
            type="number"
            min={1}
            max={12}
            className={`${styles.input} mono`}
            value={maxToolSteps}
            onChange={(e) => setMaxToolSteps(Math.max(1, Math.min(12, Number(e.target.value) || 6)))}
          />
        </label>
      </div>

      <div className={styles.row}>
        <div className={styles.rowDesc}>
          {feedback || "API Key 仅落盘于本机 data/ai-config.json，绝不明文回传前端。"}
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
          {config?.apiKeyMasked && (
            <button
              type="button"
              className={styles.btnGhost}
              disabled={saving}
              onClick={() => void handleClearKey()}
            >
              清除密钥
            </button>
          )}
          <button type="submit" className={styles.btnPrimary} disabled={saving}>
            {saving ? "保存中..." : "保存配置"}
          </button>
        </div>
      </div>
    </form>
  );
}
