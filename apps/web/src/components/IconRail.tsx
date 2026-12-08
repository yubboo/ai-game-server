import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NodeRecord } from "@ai-game-server/core-contracts";
import { resolveUserMenuGeometry, type UserMenuGeometry } from "../layout/popover-geometry.ts";
import type { RailView, ThemeMode } from "../types/control-center.ts";
import {
  GridIcon,
  LogOutIcon,
  PaletteIcon,
  PlugIcon,
  ServerIcon,
  SettingsIcon,
  ShieldIcon,
  SparklesIcon,
  TerminalIcon,
} from "./Icons.tsx";
import type { SettingsTab } from "./SettingsDialog.tsx";
import { ThemeQuickSwitch } from "./ThemeQuickSwitch.tsx";
import styles from "./IconRail.module.css";

interface IconRailProps {
  activeView: RailView;
  onSelectView: (view: RailView) => void;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  nodes: NodeRecord[];
  selectedNodeId: string;
  onOpenSettings: (tab: SettingsTab) => void;
  onDisconnect: () => void;
  pendingApprovalCount: number;
}

export function IconRail({
  activeView,
  onSelectView,
  themeMode,
  onChangeThemeMode,
  nodes,
  selectedNodeId,
  onOpenSettings,
  onDisconnect,
  pendingApprovalCount,
}: IconRailProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [geometry, setGeometry] = useState<UserMenuGeometry | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const measureGeometry = useCallback(() => {
    const triggerEl = btnRef.current;
    if (!triggerEl) return;
    const triggerRect = triggerEl.getBoundingClientRect();
    const leftPaneEl = document.querySelector<HTMLElement>('[data-region="left-pane"]');
    const colRect = leftPaneEl ? leftPaneEl.getBoundingClientRect() : null;
    setGeometry(
      resolveUserMenuGeometry({
        trigger: triggerRect,
        column: colRect && colRect.width > 0 ? colRect : null,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
      }),
    );
  }, []);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    measureGeometry();
  }, [menuOpen, measureGeometry]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        btnRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", measureGeometry);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", measureGeometry);
    };
  }, [menuOpen, measureGeometry]);

  const activeNode = nodes.find((n) => n.id === selectedNodeId);
  const online = Boolean(activeNode?.online);

  const navItems: Array<{ id: RailView; title: string; icon: React.ReactNode; badge?: number }> = [
    { id: "overview", title: "实例管理", icon: <GridIcon size={17} /> },
    { id: "console", title: "实时终端", icon: <TerminalIcon size={17} /> },
    {
      id: "approvals",
      title: "审批与审计",
      icon: <ShieldIcon size={17} />,
      ...(pendingApprovalCount > 0 ? { badge: pendingApprovalCount } : {}),
    },
    { id: "mcp", title: "MCP 接入", icon: <PlugIcon size={17} /> },
    { id: "assistant", title: "AI 运维助手", icon: <SparklesIcon size={17} /> },
  ];

  const openTab = (tab: SettingsTab) => {
    setMenuOpen(false);
    onOpenSettings(tab);
  };

  return (
    <nav className={styles.rail} data-region="icon-rail" aria-label="主导航">
      <div className={styles.group}>
        <div className={styles.brand} title="AI Game Server">
          <ServerIcon size={16} />
        </div>
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.title}
            aria-label={item.title}
            className={`${styles.navBtn} ${activeView === item.id ? styles.navBtnActive : ""}`}
            onClick={() => onSelectView(item.id)}
          >
            {item.icon}
            {item.badge !== undefined && <span className={`${styles.badge} mono`}>{item.badge}</span>}
          </button>
        ))}
      </div>

      <div className={styles.group}>
        <button
          ref={btnRef}
          type="button"
          className={`${styles.avatarBtn} mono`}
          title="本地用户与设置"
          aria-label="本地用户与设置"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          GS
          <span className={`${styles.onlineDot} ${online ? styles.onlineDotReady : ""}`} />
        </button>
      </div>

      {menuOpen &&
        geometry &&
        createPortal(
          <>
            <div className={styles.scrim} onClick={() => setMenuOpen(false)} />
            <div
              className={styles.popover}
              role="menu"
              aria-label="用户与设置菜单"
              style={{
                left: `${geometry.left}px`,
                bottom: `${geometry.bottom}px`,
                width: `${geometry.width}px`,
              }}
            >
              <div className={styles.popHead}>
                <div className={styles.popTitleBlock}>
                  <div className={styles.popTitle}>本地用户</div>
                  <div className={styles.popSub}>{activeNode ? activeNode.name : "本地工作区"}</div>
                </div>
                <ThemeQuickSwitch mode={themeMode} onChangeMode={onChangeThemeMode} />
              </div>

              <div className={styles.divider} />

              <button type="button" role="menuitem" className={styles.menuRow} onClick={() => openTab("appearance")}>
                <span className={styles.menuRowMain}>
                  <PaletteIcon size={14} />
                  <span className={styles.menuRowText}>个性化</span>
                </span>
              </button>

              <button type="button" role="menuitem" className={styles.menuRow} onClick={() => openTab("defaults")}>
                <span className={styles.menuRowMain}>
                  <SettingsIcon size={14} />
                  <span className={styles.menuRowText}>设置</span>
                </span>
                <span className={`${styles.kbdBadge} mono`}>Ctrl+,</span>
              </button>

              <button type="button" role="menuitem" className={styles.menuRow} onClick={() => openTab("nodes")}>
                <span className={styles.menuRowMain}>
                  <span className={`${styles.dot} ${online ? `${styles.dotOnline} pulse-live` : ""}`} />
                  <span className={styles.menuRowText}>节点与工具</span>
                </span>
                <span className={`${styles.menuRowMeta} mono`}>{nodes.length}</span>
              </button>

              <div className={styles.divider} />

              <button type="button" role="menuitem" className={styles.menuRow} onClick={() => openTab("mcp")}>
                <span className={styles.menuRowMain}>
                  <PlugIcon size={14} />
                  <span className={styles.menuRowText}>MCP 接入与令牌</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                className={`${styles.menuRow} ${styles.menuRowDanger}`}
                onClick={() => {
                  setMenuOpen(false);
                  onDisconnect();
                }}
              >
                <span className={styles.menuRowMain}>
                  <LogOutIcon size={14} />
                  <span className={styles.menuRowText}>退出连接</span>
                </span>
              </button>
            </div>
          </>,
          document.body,
        )}
    </nav>
  );
}
