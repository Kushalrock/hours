// Per-device theme. "system" (default) follows the OS: Paper when light, Ink when dark.
// Study (dark academia) is opt-in on any device. The choice is stored locally and never synced.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { THEMES, categoryColour, resolveTheme, type ThemeChoice, type ThemeName, type ThemeTokens } from "@hours/shared";

const KEY = "hours.theme";

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "paper" || v === "ink" || v === "study" || v === "system") return v;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** CSS custom properties for every theme, generated from the shared tokens (single source of truth). */
export function themeCss(): string {
  return (Object.keys(THEMES) as ThemeName[])
    .map((name) => {
      const t = THEMES[name];
      const vars = Object.entries(t)
        .filter(([, v]) => typeof v === "string")
        .map(([k, v]) => `--${kebab(k)}:${v};`)
        .join("");
      return `:root[data-theme="${name}"]{${vars}--font-display:${t.serif ? "'Newsreader',Georgia,'Times New Roman',serif" : "'Inter Tight','Helvetica Neue',Arial,sans-serif"};color-scheme:${name === "paper" ? "light" : "dark"};}`;
    })
    .join("\n");
}

interface ThemeCtx {
  choice: ThemeChoice;
  name: ThemeName;
  tokens: ThemeTokens;
  study: boolean;
  setChoice: (c: ThemeChoice) => void;
  /** Resolve a category's colour (key or hex) for the active theme. */
  colour: (c: string | null | undefined) => string;
}

const Ctx = createContext<ThemeCtx | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ThemeChoice>(readChoice);
  const [dark, setDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const name = resolveTheme(choice, dark);

  useEffect(() => {
    document.documentElement.dataset.theme = name;
    const meta = document.querySelectorAll('meta[name="theme-color"]');
    meta.forEach((m) => m.setAttribute("content", THEMES[name].ground));
  }, [name]);

  const value = useMemo<ThemeCtx>(
    () => ({
      choice,
      name,
      tokens: THEMES[name],
      study: name === "study",
      setChoice: (c) => {
        setChoiceState(c);
        try {
          localStorage.setItem(KEY, c);
        } catch {
          /* storage unavailable */
        }
      },
      colour: (c) => categoryColour(c, name),
    }),
    [choice, name],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme outside ThemeProvider");
  return v;
}
