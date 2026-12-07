import type { KeyboardEvent } from "react";
import type { ThemeMode } from "../types/control-center.ts";
import { MonitorIcon, MoonIcon, SunIcon } from "./Icons.tsx";
import styles from "./ThemeQuickSwitch.module.css";

interface ThemeQuickSwitchProps {
  mode: ThemeMode;
  onChangeMode: (mode: ThemeMode) => void;
}

const STOPS: Array<{ mode: ThemeMode; label: string }> = [
  { mode: "dark", label: "深色模式" },
  { mode: "system", label: "跟随系统" },
  { mode: "light", label: "浅色模式" },
];

export function ThemeQuickSwitch({ mode, onChangeMode }: ThemeQuickSwitchProps) {
  const activeIndex = Math.max(0, STOPS.findIndex((s) => s.mode === mode));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = STOPS[(activeIndex + step + STOPS.length) % STOPS.length];
    if (next) onChangeMode(next.mode);
  };

  const glyph =
    mode === "dark" ? (
      <MoonIcon size={12} />
    ) : mode === "light" ? (
      <SunIcon size={12} />
    ) : (
      <MonitorIcon size={12} />
    );

  return (
    <div
      className={styles.switch}
      role="radiogroup"
      aria-label="外观模式切换（深色 / 跟随系统 / 浅色）"
      data-stop={activeIndex}
      onKeyDown={onKeyDown}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.thumb}>{glyph}</span>
      </span>
      {STOPS.map((stop, idx) => (
        <button
          key={stop.mode}
          type="button"
          role="radio"
          aria-checked={mode === stop.mode}
          aria-label={stop.label}
          title={stop.label}
          tabIndex={idx === activeIndex ? 0 : -1}
          className={styles.stop}
          onClick={() => onChangeMode(stop.mode)}
        />
      ))}
    </div>
  );
}
