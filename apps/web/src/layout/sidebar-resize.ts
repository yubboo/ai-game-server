// 移植自 E:\lfaa：左右栏拖拽调宽、弹性阻尼压缩、中心区保护与 50% 阈值磁吸折叠纯函数
export const LEFT_MIN_PANEL_WIDTH = 220;
export const RIGHT_MIN_PANEL_WIDTH = 220;
export const MIN_CENTER_WIDTH = 360;
export const SNAP_THRESHOLD_RATIO = 0.5;
export const DRAG_THRESHOLD_PX = 3;

const PANEL_MAX_SHARE: Record<ResizeSide, number> = {
  left: 0.3,
  right: 0.42,
};
const CENTER_MIN_SHARE = 0.22;
const SNAP_REOPEN_BUFFER = 14;

export type ResizeSide = "left" | "right";

export interface ResizeOutcome {
  snappedCollapsed: boolean;
  width: number;
  visualWidth: number;
  tension: number;
}

export function hasExceededDragThreshold(startX: number, currentX: number, threshold = DRAG_THRESHOLD_PX): boolean {
  return Math.abs(currentX - startX) >= threshold;
}

export function computeMaxPanelWidth({
  side,
  shellWidth,
  railWidth,
  oppositeWidth,
}: {
  side: ResizeSide;
  shellWidth: number;
  railWidth: number;
  oppositeWidth: number;
}): number {
  const available = Math.max(0, shellWidth - railWidth);
  const centerMin = Math.max(MIN_CENTER_WIDTH, available * CENTER_MIN_SHARE);
  const oppositeReserve = side === "left" ? Math.min(oppositeWidth, RIGHT_MIN_PANEL_WIDTH) : oppositeWidth;
  const panelMax = Math.min(available * PANEL_MAX_SHARE[side], available - centerMin - oppositeReserve);
  return Math.max(0, panelMax);
}

function computeMinPanelWidth(side: ResizeSide, maxWidth: number): number {
  const baseMin = side === "left" ? LEFT_MIN_PANEL_WIDTH : RIGHT_MIN_PANEL_WIDTH;
  return Math.min(baseMin, maxWidth);
}

export function computeResizeOutcome({
  side,
  rawWidth,
  shellWidth,
  railWidth,
  oppositeWidth,
  wasCollapsed = false,
}: {
  side: ResizeSide;
  rawWidth: number;
  shellWidth: number;
  railWidth: number;
  oppositeWidth: number;
  wasCollapsed?: boolean;
}): ResizeOutcome {
  const maxWidth = computeMaxPanelWidth({ side, shellWidth, railWidth, oppositeWidth });
  const minWidth = computeMinPanelWidth(side, maxWidth);
  const snapWidth = minWidth * SNAP_THRESHOLD_RATIO;
  const threshold = wasCollapsed ? Math.min(minWidth, snapWidth + SNAP_REOPEN_BUFFER) : snapWidth;

  if (rawWidth < threshold) {
    return { snappedCollapsed: true, width: Math.ceil(minWidth), visualWidth: 0, tension: 1 };
  }
  if (rawWidth < minWidth) {
    const progress = (minWidth - rawWidth) / Math.max(1, minWidth - snapWidth);
    const clampedProgress = Math.max(0, Math.min(1, progress));
    const visualWidth = minWidth - (minWidth - rawWidth) * 0.3;
    return {
      snappedCollapsed: false,
      width: Math.ceil(minWidth),
      visualWidth,
      tension: Number(clampedProgress.toFixed(3)),
    };
  }
  const visualWidth = Math.min(rawWidth, maxWidth);
  const width = visualWidth === maxWidth ? Math.ceil(maxWidth) : Math.round(visualWidth);
  return { snappedCollapsed: false, width, visualWidth, tension: 0 };
}

export function computeKeyResizeWidth({
  side,
  key,
  shiftKey,
  currentWidth,
  shellWidth,
  railWidth,
  oppositeWidth,
}: {
  side: ResizeSide;
  key: "ArrowLeft" | "ArrowRight";
  shiftKey: boolean;
  currentWidth: number;
  shellWidth: number;
  railWidth: number;
  oppositeWidth: number;
}): number {
  const step = shiftKey ? 48 : 16;
  const signedDelta = side === "left"
    ? (key === "ArrowRight" ? step : -step)
    : (key === "ArrowLeft" ? step : -step);
  const maxWidth = computeMaxPanelWidth({ side, shellWidth, railWidth, oppositeWidth });
  const minWidth = computeMinPanelWidth(side, maxWidth);
  return Math.max(minWidth, Math.min(currentWidth + signedDelta, maxWidth));
}
