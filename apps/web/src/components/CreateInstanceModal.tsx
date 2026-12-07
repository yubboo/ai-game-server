import type { FormEvent } from "react";
import type { MinecraftCoreInfo } from "@ai-game-server/core-contracts";
import { CATEGORY_LABELS } from "../types/control-center.ts";
import styles from "./CreateInstanceModal.module.css";

interface CreateInstanceModalProps {
  open: boolean;
  cores: MinecraftCoreInfo[];
  selectedCore: string;
  onChangeCore: (value: string) => void;
  instanceId: string;
  onChangeInstanceId: (value: string) => void;
  version: string;
  onChangeVersion: (value: string) => void;
  port: number;
  onChangePort: (value: number) => void;
  ramMb: number;
  onChangeRamMb: (value: number) => void;
  eulaAccepted: boolean;
  onChangeEulaAccepted: (value: boolean) => void;
  busy: boolean;
  onClose: () => void;
  onCheckEnv: () => void;
  onSubmit: (event: FormEvent) => void;
}

export function CreateInstanceModal({
  open,
  cores,
  selectedCore,
  onChangeCore,
  instanceId,
  onChangeInstanceId,
  version,
  onChangeVersion,
  port,
  onChangePort,
  ramMb,
  onChangeRamMb,
  eulaAccepted,
  onChangeEulaAccepted,
  busy,
  onClose,
  onCheckEnv,
  onSubmit,
}: CreateInstanceModalProps) {
  if (!open) return null;

  const implementedCores = cores.filter((core) => core.implemented);

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label="创建 Minecraft 实例"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className={styles.dialog} onSubmit={onSubmit}>
        <div className={styles.head}>
          <div>
            <h3 className={styles.title}>创建 Minecraft 服务端实例</h3>
            <p className={styles.sub}>Paper / Vanilla 下载强制验证 SHA-256；提交后进入审批队列执行</p>
          </div>
          <button type="button" className={styles.btnGhost} onClick={onClose}>
            关闭
          </button>
        </div>

        <div className={styles.grid}>
          <label className={styles.field}>
            <span>实例 ID</span>
            <input className="mono" value={instanceId} onChange={(e) => onChangeInstanceId(e.target.value)} required />
          </label>
          <label className={styles.field}>
            <span>服务端核心</span>
            <select value={selectedCore} onChange={(e) => onChangeCore(e.target.value)}>
              {implementedCores.length === 0 && <option value="paper">Paper（插件端 · 已接入，待实测）</option>}
              {implementedCores.map((core) => (
                <option key={core.id} value={core.id}>
                  {core.name}（{CATEGORY_LABELS[core.category] ?? core.category} · 已接入，待实测）
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>Minecraft 版本</span>
            <input className="mono" value={version} onChange={(e) => onChangeVersion(e.target.value)} required />
          </label>
          <label className={styles.field}>
            <span>服务端口</span>
            <input
              className="mono"
              type="number"
              min={1024}
              max={65535}
              value={port}
              onChange={(e) => onChangePort(Number(e.target.value))}
            />
          </label>
          <label className={`${styles.field} ${styles.fieldFull}`}>
            <span>最大内存配额 (MB)</span>
            <input
              className="mono"
              type="number"
              min={1024}
              step={512}
              value={ramMb}
              onChange={(e) => onChangeRamMb(Number(e.target.value))}
            />
          </label>
        </div>

        <label className={styles.eulaBox}>
          <input
            type="checkbox"
            checked={eulaAccepted}
            onChange={(e) => onChangeEulaAccepted(e.target.checked)}
          />
          <span>
            我已阅读并明确同意{" "}
            <a href="https://aka.ms/MinecraftEULA" target="_blank" rel="noreferrer">
              Minecraft EULA
            </a>
            （不会默认勾选，未勾选禁止创建实例）
          </span>
        </label>

        <div className={styles.footer}>
          <button type="button" className={styles.btnGhost} disabled={busy} onClick={onCheckEnv}>
            检测 Java 环境
          </button>
          <div className={styles.actions}>
            <button type="button" className={styles.btnGhost} onClick={onClose}>
              取消
            </button>
            <button type="submit" className={styles.btnPrimary} disabled={busy}>
              提交创建任务（需审批）
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
