// Touch screens: pull down from the top of a page to sync with the server and Google Calendar. One
// quiet line follows the finger and says how it went.

import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { refreshAll, type RefreshResult } from "../data/refresh.ts";

/** How far the line has to come down, and the furthest it goes. It moves half as far as the finger. */
const TRIGGER = 64;
const MAX = 88;
const DONE_MS = 1600;
const PROBLEM_MS = 4000;

const WORDS: Record<RefreshResult, string> = {
  done: "Up to date",
  offline: "Offline. Changes are kept here until the server is back.",
  error: "The sync didn’t finish. Hours will try again shortly.",
  google: "Hours is up to date, but Google Calendar couldn’t be read.",
  running: "Google Calendar is still being read. Changes will appear shortly.",
};

/** Ambient leaves on a swipe; setup has nothing to sync yet. */
const OFF = ["/ambient", "/onboarding"];

/** True when the touch belongs to something else: a sheet, a field, a drag handle or a scrolled list. */
function taken(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    if (el.matches("input, textarea, select, .scrim, .panel, .dialog, [role=dialog], [role=slider]")) return true;
    if (el.scrollTop > 0 || getComputedStyle(el).touchAction === "none") return true;
  }
  return false;
}

export function PullToSync() {
  const [loc] = useLocation();
  const off = OFF.some((p) => loc.startsWith(p));
  const [pull, setPull] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (off) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let distance = 0;
    let hide: ReturnType<typeof setTimeout> | undefined;
    let mounted = true;

    const reset = () => {
      start = null;
      pulling = false;
      distance = 0;
      setPull(0);
    };
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || !t) return reset();
      start = busy.current || window.scrollY > 0 || taken(e.target) ? null : { x: t.clientX, y: t.clientY };
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!pulling) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        // Sideways, or up: an ordinary scroll or swipe.
        if (dy <= Math.abs(dx) * 1.5 || window.scrollY > 0) {
          start = null;
          return;
        }
        pulling = true;
        clearTimeout(hide);
        setNote(null);
      }
      if (e.cancelable) e.preventDefault();
      distance = Math.max(0, Math.min(MAX, dy / 2));
      setPull(distance);
    };
    const onEnd = () => {
      const go = pulling && distance >= TRIGGER;
      reset();
      if (!go) return;
      busy.current = true;
      setNote("Syncing…");
      const show = (r: RefreshResult) => {
        busy.current = false;
        if (!mounted) return;
        setNote(WORDS[r]);
        hide = setTimeout(() => setNote(null), r === "done" ? DONE_MS : PROBLEM_MS);
      };
      refreshAll().then(show, () => show("error"));
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", reset);
    return () => {
      mounted = false;
      clearTimeout(hide);
      reset();
      setNote(null);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", reset);
    };
  }, [off]);

  const text = note ?? (pull > 0 ? (pull >= TRIGGER ? "Let go to sync" : "Pull to sync") : "");
  return (
    <div className="pull-sync" role="status">
      {text && (
        <span style={{ transform: `translateY(${note ? 0 : pull / 2 - 20}px)`, opacity: note ? 1 : Math.min(1, pull / TRIGGER) }}>{text}</span>
      )}
    </div>
  );
}
