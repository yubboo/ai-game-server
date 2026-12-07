import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, RefObject } from "react";
import {
  computeKeyResizeWidth,
  computeResizeOutcome,
  hasExceededDragThreshold,
  type ResizeSide,
} from "./sidebar-resize.ts";

export type { ResizeSide } from "./sidebar-resize.ts";

const LEFT_WIDTH_KEY = "dsh-game-left-width";
const RIGHT_WIDTH_KEY = "dsh-game-right-width";

function readWidth(key: string, fallback: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    return Number.isFinite(raw) && raw >= 180 && raw <= 640 ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeWidth(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // ignore storage errors
  }
}

export interface ActiveDragState {
  side: ResizeSide;
  snappedCollapsed: boolean;
  width: number;
}

export function useSidebarResize({
  shellRef,
  leftOpen,
  rightOpen,
  onCollapseSide,
}: {
  shellRef: RefObject<HTMLDivElement | null>;
  leftOpen: boolean;
  rightOpen: boolean;
  onCollapseSide: (side: ResizeSide) => void;
}) {
  const [leftWidth, setLeftWidth] = useState<number>(() => readWidth(LEFT_WIDTH_KEY, 232));
  const [rightWidth, setRightWidth] = useState<number>(() => readWidth(RIGHT_WIDTH_KEY, 268));
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const dragStateRef = useRef<ActiveDragState | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const commitDrag = (next: ActiveDragState | null) => {
    dragStateRef.current = next;
    setDragState(next);
  };

  const saveWidth = useCallback((side: ResizeSide, width: number) => {
    const rounded = Math.round(width);
    if (side === "left") {
      setLeftWidth(rounded);
      writeWidth(LEFT_WIDTH_KEY, rounded);
    } else {
      setRightWidth(rounded);
      writeWidth(RIGHT_WIDTH_KEY, rounded);
    }
  }, []);

  useEffect(() => () => {
    cleanupRef.current?.();
  }, []);

  useLayoutEffect(() => {
    if (dragState !== null) return;
    const shell = shellRef.current;
    if (!shell) return;
    shell.style.removeProperty("--left-drag-width");
    shell.style.removeProperty("--right-drag-width");
  }, [dragState, leftWidth, rightWidth, shellRef]);

  const startResize = useCallback(
    (side: ResizeSide, event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const shell = shellRef.current;
      if (!shell) return;
      event.preventDefault();
      cleanupRef.current?.();

      const shellRect = shell.getBoundingClientRect();
      const railEl = shell.querySelector<HTMLElement>('[data-region="icon-rail"]');
      const leftEl = shell.querySelector<HTMLElement>('[data-region="left-pane"]');
      const rightEl = shell.querySelector<HTMLElement>('[data-region="right-pane"]');
      const railWidth = railEl ? railEl.getBoundingClientRect().width : 52;
      const currentLeftWidth = leftEl ? leftEl.getBoundingClientRect().width : leftWidth;
      const currentRightWidth = rightEl ? rightEl.getBoundingClientRect().width : rightWidth;
      const oppositeWidth = side === "left" ? (rightOpen ? currentRightWidth : 0) : (leftOpen ? currentLeftWidth : 0);
      const initialWidth = side === "left" ? currentLeftWidth : currentRightWidth;
      const dragWidthVar = side === "left" ? "--left-drag-width" : "--right-drag-width";
      const startX = event.clientX;
      const handleEl = event.currentTarget;
      const pointerId = event.pointerId;

      let rafId: number | null = null;
      let snapTimer: number | null = null;
      let latestX = startX;
      let dragActivated = false;
      let prevCursor = "";
      let prevUserSelect = "";

      const triggerSnapAnim = () => {
        shell.dataset.resizeSnapAnim = "true";
        if (snapTimer !== null) window.clearTimeout(snapTimer);
        snapTimer = window.setTimeout(() => {
          snapTimer = null;
          delete shell.dataset.resizeSnapAnim;
        }, 220);
      };

      const activate = () => {
        dragActivated = true;
        shell.dataset.resizing = "true";
        shell.dataset.resizingSide = side;
        shell.style.setProperty("--resize-tension", "0");
        shell.style.setProperty(dragWidthVar, `${initialWidth}px`);
        prevCursor = document.body.style.cursor;
        prevUserSelect = document.body.style.userSelect;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        try {
          handleEl.setPointerCapture(pointerId);
        } catch {
          // ignore
        }
        commitDrag({ side, snappedCollapsed: false, width: initialWidth });
      };

      const applyFrame = () => {
        rafId = null;
        const delta = side === "left" ? latestX - startX : startX - latestX;
        const rawWidth = initialWidth + delta;
        const wasCollapsed = dragStateRef.current?.snappedCollapsed ?? false;
        const outcome = computeResizeOutcome({
          side,
          rawWidth,
          shellWidth: shellRect.width,
          railWidth,
          oppositeWidth,
          wasCollapsed,
        });

        if (outcome.snappedCollapsed !== wasCollapsed) {
          triggerSnapAnim();
        }
        if (outcome.snappedCollapsed) {
          shell.dataset[side === "left" ? "leftDragCollapsed" : "rightDragCollapsed"] = "true";
        } else {
          delete shell.dataset[side === "left" ? "leftDragCollapsed" : "rightDragCollapsed"];
        }
        shell.style.setProperty("--resize-tension", String(outcome.tension));
        shell.style.setProperty(dragWidthVar, `${outcome.visualWidth}px`);
        commitDrag({ side, snappedCollapsed: outcome.snappedCollapsed, width: outcome.width });
      };

      const onMove = (e: globalThis.PointerEvent) => {
        latestX = e.clientX;
        if (!dragActivated) {
          if (!hasExceededDragThreshold(startX, latestX)) return;
          activate();
        }
        if (rafId === null) {
          rafId = window.requestAnimationFrame(applyFrame);
        }
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        if (snapTimer !== null) window.clearTimeout(snapTimer);
        if (dragActivated) {
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevUserSelect;
          delete shell.dataset.resizing;
          delete shell.dataset.resizingSide;
          delete shell.dataset.resizeSnapAnim;
          delete shell.dataset.leftDragCollapsed;
          delete shell.dataset.rightDragCollapsed;
          shell.style.removeProperty("--resize-tension");
          try {
            handleEl.releasePointerCapture(pointerId);
          } catch {
            // ignore
          }
        }
        cleanupRef.current = null;
      };

      const onUp = () => {
        const finalDrag = dragStateRef.current;
        cleanup();
        if (dragActivated && finalDrag) {
          if (finalDrag.snappedCollapsed) {
            onCollapseSide(side);
          } else {
            saveWidth(side, finalDrag.width);
          }
        }
        commitDrag(null);
      };

      cleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [leftOpen, leftWidth, onCollapseSide, rightOpen, rightWidth, saveWidth, shellRef],
  );

  const handleKeyDown = useCallback(
    (side: ResizeSide, event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const shell = shellRef.current;
      if (!shell) return;
      event.preventDefault();
      const shellRect = shell.getBoundingClientRect();
      const railEl = shell.querySelector<HTMLElement>('[data-region="icon-rail"]');
      const railWidth = railEl ? railEl.getBoundingClientRect().width : 52;
      const currentWidth = side === "left" ? leftWidth : rightWidth;
      const oppositeWidth = side === "left" ? (rightOpen ? rightWidth : 0) : (leftOpen ? leftWidth : 0);
      const nextWidth = computeKeyResizeWidth({
        side,
        key: event.key,
        shiftKey: event.shiftKey,
        currentWidth,
        shellWidth: shellRect.width,
        railWidth,
        oppositeWidth,
      });
      saveWidth(side, nextWidth);
    },
    [leftOpen, leftWidth, rightOpen, rightWidth, saveWidth, shellRef],
  );

  return {
    leftWidth,
    rightWidth,
    dragState,
    startResize,
    handleKeyDown,
  };
}
