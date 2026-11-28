// App-wide UI state: category filter, task detail panel, command bar, current time.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

interface UICtx {
  /** "all" or a category id. */
  filter: string;
  setFilter: (f: string) => void;
  taskId: string | null;
  openTask: (id: string | null) => void;
  /** Meeting sheet for correcting a past meeting (attended / didn't / different time). */
  meeting: { id: string; date: string } | null;
  openMeeting: (m: { id: string; date: string } | null) => void;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  /** Local time, ticking every 30 s. */
  now: Date;
}

const Ctx = createContext<UICtx | null>(null);

export function UIProvider({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState("all");
  const [taskId, openTask] = useState<string | null>(null);
  const [meeting, openMeeting] = useState<{ id: string; date: string } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Global Ctrl/Cmd K.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((o) => !o);
      } else if (e.key === "Escape") {
        setCommandOpen(false);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const value = useMemo(
    () => ({ filter, setFilter, taskId, openTask, meeting, openMeeting, commandOpen, setCommandOpen, now }),
    [filter, taskId, meeting, commandOpen, now],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUI(): UICtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useUI outside UIProvider");
  return v;
}

export const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? "⌘ K" : "Ctrl K";

export function useIsPhone(): boolean {
  const q = "(max-width: 720px)";
  const [m, setM] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setM(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}
