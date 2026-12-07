import { useEffect, useState } from "react";
import type { ResolvedTheme, ThemeMode } from "../types/control-center.ts";

const THEME_STORAGE_KEY = "dsh-game-theme-mode";

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light" || saved === "system") return saved;
  } catch {
    // ignore
  }
  return "dark";
}

function getSystemScheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function useThemeMode() {
  const [mode, setMode] = useState<ThemeMode>(readInitialTheme);
  const [systemScheme, setSystemScheme] = useState<ResolvedTheme>(getSystemScheme);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemScheme(mq.matches ? "dark" : "light");
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const resolvedTheme: ResolvedTheme = mode === "system" ? systemScheme : mode;

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.resolvedTheme = resolvedTheme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // ignore
    }
  }, [mode, resolvedTheme]);

  return { mode, setMode, resolvedTheme };
}
