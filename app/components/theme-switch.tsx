"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const KEY = "poly:dashboard:theme:v1";
type Theme = "light" | "dark";

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta =>
    meta.setAttribute("content", theme === "dark" ? "#101012" : "#f6f6f7"));
}

export function ThemeSwitch({ language }: { language: "zh" | "en" }) {
  const [theme, setTheme] = useState<Theme | null>(null);
  const en = language === "en";
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const getPreference = () => {
      try {
        const stored = localStorage.getItem(KEY);
        if (stored === "light" || stored === "dark") return stored;
      } catch {}
      return media.matches ? "dark" : "light";
    };
    const sync = () => {
      const current = getPreference();
      setTheme(current);
      applyTheme(current);
    };
    sync();
    media.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function choose(next: Theme) {
    applyTheme(next);
    setTheme(next);
    try { localStorage.setItem(KEY, next); } catch {}
  }
  return (
    <div role="group" className="ui-segmented ui-theme-switch" aria-label={en ? "Color theme" : "界面主题"}>
      <button type="button" title={en ? "Light theme" : "浅色主题"} aria-label={en ? "Light theme" : "浅色主题"} aria-pressed={theme === "light"} onClick={() => choose("light")} className="px-2.5 py-2">
        <Sun className="h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" title={en ? "Dark theme" : "深色主题"} aria-label={en ? "Dark theme" : "深色主题"} aria-pressed={theme === "dark"} onClick={() => choose("dark")} className="px-2.5 py-2">
        <Moon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
