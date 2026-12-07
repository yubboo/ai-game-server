// 移植自 E:\lfaa：悬浮卡片几何（贴着左二栏内侧展开，左 +2px、右 -12px 避开滚动条，上限 21.5rem）
export const POPOVER_EDGE = 2;
export const POPOVER_SCROLLBAR_GUTTER = 12;
export const POPOVER_MAX_WIDTH = 344; // 21.5rem
export const POPOVER_VIEWPORT_EDGE = 8;
const RAIL_GAP = 8;

export interface PopoverRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface UserMenuGeometry {
  left: number;
  bottom: number;
  width: number;
}

export function resolveUserMenuGeometry({
  trigger,
  column,
  viewportHeight,
  viewportWidth,
}: {
  trigger: PopoverRect;
  column: PopoverRect | null;
  viewportHeight: number;
  viewportWidth: number;
}): UserMenuGeometry {
  const bottom = Math.max(POPOVER_VIEWPORT_EDGE, viewportHeight - trigger.bottom);
  const anchoredToColumn = column !== null && column.width > POPOVER_EDGE + POPOVER_SCROLLBAR_GUTTER;
  if (anchoredToColumn) {
    const left = Math.round(column.left + POPOVER_EDGE);
    const maxInColumn = Math.max(0, column.width - POPOVER_EDGE - POPOVER_SCROLLBAR_GUTTER);
    const width = Math.round(Math.min(POPOVER_MAX_WIDTH, maxInColumn));
    return { left, bottom: Math.round(bottom), width };
  }
  const left = Math.round(trigger.right + RAIL_GAP);
  const room = Math.max(0, viewportWidth - left - POPOVER_VIEWPORT_EDGE);
  return { left, bottom: Math.round(bottom), width: Math.round(Math.min(240, POPOVER_MAX_WIDTH, room)) };
}
