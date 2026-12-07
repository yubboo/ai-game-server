import type { KeyboardEvent, PointerEvent } from "react";
import type { ActiveDragState, ResizeSide } from "../layout/use-sidebar-resize.ts";
import styles from "./ResizeHandle.module.css";

interface ResizeHandleProps {
  side: ResizeSide;
  dragState: ActiveDragState | null;
  onStartResize: (side: ResizeSide, event: PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (side: ResizeSide, event: KeyboardEvent<HTMLDivElement>) => void;
}

export function ResizeHandle({ side, dragState, onStartResize, onKeyDown }: ResizeHandleProps) {
  const isDragging = dragState?.side === side;
  const isSnapped = isDragging && Boolean(dragState?.snappedCollapsed);

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={side === "left" ? "拖拽调整左侧实例栏宽度（拖窄至 50% 自动吸附收起）" : "拖拽调整右侧活动栏宽度（拖窄至 50% 自动吸附收起）"}
      data-resize-side={side}
      data-dragging={isDragging ? "true" : undefined}
      data-snapped={isSnapped ? "true" : undefined}
      className={`${styles.handle} ${side === "left" ? styles.handleLeft : styles.handleRight}`}
      onPointerDown={(e) => onStartResize(side, e)}
      onKeyDown={(e) => onKeyDown(side, e)}
    />
  );
}
