import type { AuditEvent, ControlTask } from "@ai-game-server/core-contracts";
import { PanelRightIcon } from "./Icons.tsx";
import styles from "./RightInspector.module.css";

interface RightInspectorProps {
  pendingApprovals: ControlTask[];
  events: AuditEvent[];
  onCloseRight: () => void;
  onTaskAction: (taskId: string, action: "approve" | "reject" | "cancel") => void;
}

export function RightInspector({ pendingApprovals, events, onCloseRight, onTaskAction }: RightInspectorProps) {
  return (
    <aside className={styles.inspector} aria-label="审批与活动流">
      <div className={styles.topbar}>
        <div className={styles.capsule}>
          <div className={styles.capsuleLeft}>
            <span className={styles.capsuleTitle}>活动与审批</span>
            {pendingApprovals.length > 0 && (
              <span className={`${styles.countWarn} mono`}>{pendingApprovals.length}</span>
            )}
          </div>
          <button
            type="button"
            className={styles.toggleBtn}
            title="收起右侧栏"
            aria-label="收起右侧栏"
            onClick={onCloseRight}
          >
            <PanelRightIcon size={15} />
          </button>
        </div>
      </div>

      {pendingApprovals.length > 0 && (
        <div className={styles.section}>
          <div className={styles.head}>
            <span className={styles.title}>待审批</span>
          </div>
          {pendingApprovals.slice(0, 4).map((task) => (
            <div key={task.id} className={styles.approvalCard}>
              <div className={`${styles.toolName} mono`} title={task.toolName}>
                {task.toolName}
              </div>
              <div className={styles.muted}>
                {task.source.toUpperCase()} · {task.riskLevel} · {task.createdAt.slice(11, 19)}
              </div>
              <div className={styles.actions}>
                <button type="button" className={styles.approveBtn} onClick={() => onTaskAction(task.id, "approve")}>
                  批准
                </button>
                <button type="button" className={styles.rejectBtn} onClick={() => onTaskAction(task.id, "reject")}>
                  拒绝
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={`${styles.section} ${styles.sectionGrow}`}>
        <div className={styles.head}>
          <span className={styles.title}>实时活动</span>
          <span className={`${styles.muted} mono`}>SSE</span>
        </div>

        {events.length === 0 ? (
          <div className={styles.muted}>等待活动记录...</div>
        ) : (
          <div className={styles.feed}>
            {events.slice(0, 18).map((evt) => (
              <div key={evt.id} className={styles.feedRow}>
                <div className={`${styles.feedTop} mono`}>
                  <span>{evt.kind}</span>
                  <span>{evt.at.slice(11, 19)}</span>
                </div>
                <div className={styles.feedMsg}>{evt.message}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
