// Ambient mode: fullscreen Today for a second monitor or an always-on tablet.
// Design: design/designs/Ambient.html (Ink). The big sentence, the day line, what's next, habits and
// quiet reminder lines. Never a pop-up. Touch: tap a habit to +1, tap the circle to complete the next
// task, add bar for capture, swipe up or tap the top-left corner to leave. Built for being on all
// day: keeps the screen awake, drifts a few pixels every few minutes, dims at night (with its own
// theme, only while this screen is open), and can go almost dark during quiet hours.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import { setBrightness, setImmersive, setKeepAwake, shell } from "../native/bridge.ts";
import { useLocation } from "wouter";
import {
  SETTINGS_ID, THEMES, categoryColour, countOn, daySentence, formatDuration, minutesOn, minutesTarget, formatLongDate, formatLongDateStudy, formatTime,
  habitOn, isScheduledOn, nowMinutes, numberWord, progressLine, roman, slotsLogged, timeFromMinutes, toDateStr,
  type DayItem, type Habit, type HabitLog, type PlannedReminder, type ThemeName,
} from "@hours/shared";
import { AddBar } from "../components/AddBar.tsx";
import { SoftCircle } from "../components/SoftCircle.tsx";
import { IconClose, IconExpand } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { toggleDone } from "../data/actions.ts";
import { nightState, useAmbientPrefs } from "../data/ambient.ts";
import { useDay, markPastEvents, type AgendaItem } from "../data/day.ts";
import { quickLog } from "../data/habits.ts";
import { elapsedMinutes, startHabitTimer, stopHabitTimer, useHabitTimer } from "../data/habitTimer.ts";
import { MinutesRing } from "../components/DurationLog.tsx";
import { useHabitSessionBlocks } from "../components/HabitTimeRows.tsx";
import { ACTION_LABELS, actOnReminder, useDueReminders } from "../data/reminders.ts";
import { store, useAll, useRecord } from "../data/store.ts";
import { asItHappened } from "../data/time.ts";
import { useTheme } from "../theme/theme.tsx";

type Colour = (c: string | null | undefined) => string;

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

/** CSS variables for a theme, set on the ambient root so the override stays inside this screen. */
function themeVars(name: ThemeName): CSSProperties {
  const t = THEMES[name];
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) if (typeof v === "string") vars[`--${kebab(k)}`] = v;
  vars["--font-display"] = t.serif ? "'Newsreader',Georgia,'Times New Roman',serif" : "'Inter Tight','Helvetica Neue',Arial,sans-serif";
  return { ...vars, colorScheme: "dark" } as CSSProperties;
}

function useMedia(q: string): boolean {
  const [m, setM] = useState(() => window.matchMedia?.(q).matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.(q);
    if (!mq) return;
    const on = (e: MediaQueryListEvent) => setM(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

/** Keep the screen awake while mounted (Screen Wake Lock API, where available). */
function useWakeLock() {
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> };
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Sentinel> } }).wakeLock;
    if (!wl) return;
    let sentinel: Sentinel | null = null;
    let alive = true;
    const request = async () => {
      try {
        const s = await wl.request("screen");
        if (alive) sentinel = s;
        else void s.release();
      } catch {
        /* refused (battery saver, hidden tab): tried again when visible */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void request();
    };
    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, []);
}

/** Burn-in protection: the whole layout moves a few pixels every few minutes. */
function useDrift(): { x: number; y: number } {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setStep((s) => s + 1), 3 * 60_000);
    return () => clearInterval(t);
  }, []);
  const angle = (step * 137.5 * Math.PI) / 180;
  const r = step === 0 ? 0 : 4 + (step % 3) * 2;
  return { x: Math.round(Math.cos(angle) * r), y: Math.round(Math.sin(angle) * r) };
}

/** Hide the mouse pointer after a few seconds without movement. */
function useIdleCursor(ms = 3000): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> = setTimeout(() => setIdle(true), ms);
    const on = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), ms);
    };
    window.addEventListener("mousemove", on);
    return () => {
      clearTimeout(t);
      window.removeEventListener("mousemove", on);
    };
  }, [ms]);
  return idle;
}

let audio: AudioContext | null = null;

/** A soft two-note chime made with Web Audio. Silent if audio is blocked. */
function playChime() {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    audio ??= new Ctor();
    const ctx = audio;
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = ctx.currentTime + i * 0.35;
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.06, t0 + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.4);
      o.connect(g).connect(ctx.destination);
      o.start(t0);
      o.stop(t0 + 1.5);
    });
  } catch {
    /* audio unavailable */
  }
}

export function AmbientScreen() {
  const { now } = useUI();
  const phone = useIsPhone();
  const portrait = useMedia("(orientation: portrait)");
  const coarse = useMedia("(pointer: coarse)");
  const device = useTheme();
  const [, navigate] = useLocation();
  const { prefs } = useAmbientPrefs();
  const s = useRecord("settings", SETTINGS_ID);
  const night = nightState(prefs, now, s?.quiet_hours ?? null);

  // Native shells: immersive fullscreen and keep-awake while ambient is open; hardware brightness at night.
  useEffect(() => {
    // Automatic only on Android tablets; desktop and browser go fullscreen from the button.
    const android = shell() === "android";
    if (android) void setImmersive(true);
    void setKeepAwake(true);
    return () => {
      if (android) void setImmersive(false);
      void setKeepAwake(false);
      void setBrightness(-1);
    };
  }, []);
  useEffect(() => {
    void setBrightness(night.dim ? Math.max(0.05, 1 - night.overlay) : -1);
  }, [night.dim, night.overlay]);
  const themeName: ThemeName = night.theme ?? device.name;
  const study = themeName === "study";
  const colour: Colour = (c) => categoryColour(c, themeName);
  const drift = useDrift();
  const idle = useIdleCursor();
  const due = useDueReminders({ quiet: true });
  const [fullscreen, setFullscreen] = useState(() => !!document.fullscreenElement);
  useWakeLock();

  const day = toDateStr(now);
  const nowMin = nowMinutes(now);
  const raw = useDay(day, "all");
  const items = useMemo(() => markPastEvents(raw, nowMin), [raw, nowMin]);
  const sentenceItems: DayItem[] = items.map((i) => ({ id: i.id, title: i.title, start: i.start, category: i.colour, done: i.done || !!i.past, kind: i.kind }));
  const sentence = daySentence(sentenceItems, nowMin, study);
  const doneLine = progressLine(sentenceItems, nowMin, study).split("  ·  ")[0] ?? "";
  const timed = items.filter((i) => i.start != null);
  const sessionBlocks = useHabitSessionBlocks(day, "all");
  const nextItem = timed.find((i) => !i.done && i.end! > nowMin);

  // Leave with Escape (in fullscreen the browser uses the first Escape to leave fullscreen).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.fullscreenElement) navigate("/");
    };
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    window.addEventListener("keydown", on);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      window.removeEventListener("keydown", on);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [navigate]);

  // Leaving the screen also leaves fullscreen.
  useEffect(
    () => () => {
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    },
    [],
  );

  // Soft chime when a new reminder appears (off by default).
  const seen = useRef(new Set<string>(due.map((d) => d.key)));
  useEffect(() => {
    const fresh = due.filter((d) => !seen.current.has(d.key));
    for (const d of due) seen.current.add(d.key);
    if (fresh.length && prefs.chime && prefs.elements.reminders) playChime();
  }, [due, prefs.chime, prefs.elements.reminders]);

  // Swipe up anywhere (outside text fields) to leave.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    const el = e.target as HTMLElement;
    const t = e.touches[0];
    touch.current = !t || el.closest("input, textarea") ? null : { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    const t = e.changedTouches[0];
    if (!start || !t) return;
    if (start.y - t.clientY > 120 && Math.abs(t.clientX - start.x) < 80) navigate("/");
  };

  const wide = !phone && !portrait;
  const time = formatTime(timeFromMinutes(nowMin));
  const dateLine = study ? formatLongDateStudy(day) : formatLongDate(day);
  const nextText = nextItem ? `${nextItem.title} at ${formatTime(timeFromMinutes(nextItem.start!), true)}` : "";

  return (
    <div
      className="ambient-root"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      style={{
        ...(night.theme ? themeVars(themeName) : {}),
        position: "fixed",
        inset: 0,
        overflow: "auto",
        background: "var(--ground)",
        color: "var(--text)",
        cursor: idle ? "none" : undefined,
        zIndex: 20,
      }}
    >
      <button
        type="button"
        aria-label="Leave ambient mode"
        onClick={() => navigate("/")}
        style={{ position: "fixed", top: 0, left: 0, width: 56, height: 56, border: "none", background: "transparent", opacity: 0, cursor: "pointer", zIndex: 2 }}
      />

      <div
        style={{
          minHeight: "100%",
          boxSizing: "border-box",
          padding: phone
            ? "calc(28px + var(--sat)) calc(22px + var(--sar)) calc(22px + var(--sab)) calc(22px + var(--sal))"
            : wide
              ? "calc(3rem + var(--sat)) calc(4.5rem + var(--sar)) calc(2.5rem + var(--sab)) calc(4.5rem + var(--sal))"
              : "calc(3rem + var(--sat)) calc(3rem + var(--sar)) calc(2.5rem + var(--sab)) calc(3rem + var(--sal))",
          display: "flex",
          flexDirection: "column",
          justifyContent: night.almostOff ? "center" : "space-between",
          gap: phone ? 24 : "3rem",
          transform: `translate(${drift.x}px, ${drift.y}px)`,
          transition: "transform 4s ease",
        }}
      >
        {night.almostOff ? (
          <AlmostOff time={time} nextText={nextText} study={study} />
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, color: "var(--quiet)" }}>
              <span style={{ fontSize: study ? 13 : 15, letterSpacing: study ? "0.12em" : undefined, textTransform: study ? "uppercase" : undefined }}>{dateLine}</span>
              <span style={{ fontSize: 22, fontWeight: 300, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>{time}</span>
            </div>

            {prefs.elements.sentence && (
              <h1
                className="serif"
                style={{
                  margin: 0,
                  fontSize: phone ? 40 : wide ? "clamp(3.5rem, 6.2vw, 6rem)" : "clamp(3rem, 8.5vw, 5.5rem)",
                  fontWeight: study ? 300 : 200,
                  lineHeight: 1.02,
                  letterSpacing: study ? "-0.02em" : "-0.035em",
                  maxWidth: wide ? "16ch" : "14ch",
                }}
              >
                {sentence.map((seg, i) =>
                  seg.emphasis ? (
                    study ? (
                      <em key={i} style={{ color: colour(seg.category), fontWeight: 400 }}>{seg.text}</em>
                    ) : (
                      <span key={i} style={{ color: colour(seg.category), fontWeight: 300 }}>{seg.text}</span>
                    )
                  ) : (
                    <span key={i}>{seg.text}</span>
                  ),
                )}
              </h1>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: phone ? 20 : "2.5rem" }}>
              {prefs.elements.dayLine && <AmbientDayLine items={[...asItHappened(timed, day), ...sessionBlocks]} now={nowMin} colour={colour} study={study} />}

              <div
                style={{
                  display: "flex",
                  flexDirection: wide ? "row" : "column",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: wide ? "center" : "flex-start",
                  gap: wide ? "2rem" : 18,
                }}
              >
                {prefs.elements.next && <NextLine doneLine={doneLine} item={nextItem} text={nextText} study={study} />}
                {prefs.elements.reminders && due.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: "100%" }}>
                    {due.slice(-2).map((f) => <ReminderLine key={f.key} f={f} colour={colour} />)}
                  </div>
                )}
              </div>

              {prefs.elements.habits && <AmbientHabits colour={colour} study={study} />}

              {prefs.elements.addBar && (
                <div style={{ maxWidth: 560, width: "100%" }}>
                  <AddBar entry="add_bar" voice={coarse} placeholder="Add a task…" assistant={false} />
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 16, fontSize: 12, color: "var(--quiet)" }}>
                <span>{coarse ? "Swipe up to leave ambient mode" : "Esc to leave ambient mode"}</span>
                {!fullscreen && document.fullscreenEnabled && (
                  <button
                    type="button"
                    className="link-btn"
                    style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}
                    onClick={() => void document.documentElement.requestFullscreen?.().catch(() => undefined)}
                  >
                    <IconExpand size={14} /> Full screen
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {night.overlay > 0 && (
        <div aria-hidden="true" style={{ position: "fixed", inset: 0, background: `rgb(0 0 0 / ${night.overlay})`, pointerEvents: "none", zIndex: 3 }} />
      )}
    </div>
  );
}

function AlmostOff({ time, nextText, study }: { time: string; nextText: string; study: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
      <span style={{ fontSize: "clamp(3rem, 10vw, 7rem)", fontWeight: 200, fontVariantNumeric: "tabular-nums", color: "var(--quiet)" }}>{time}</span>
      {nextText && (
        <span className={study ? "serif" : undefined} style={{ fontSize: 18, fontStyle: study ? "italic" : undefined, color: "var(--quiet)" }}>
          Next: {nextText}
        </span>
      )}
    </div>
  );
}

function NextLine({ doneLine, item, text, study }: { doneLine: string; item?: AgendaItem; text: string; study: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
      <p className={study ? "serif" : undefined} style={{ margin: 0, fontSize: study ? 19 : 17, fontStyle: study ? "italic" : undefined, color: "var(--quiet)", whiteSpace: "pre-wrap" }}>
        {doneLine}
        {item && (
          <>
            {"  ·  then "}
            <span style={{ color: "var(--text)" }}>{text}</span>
          </>
        )}
      </p>
      {item?.task && <SoftCircle done={item.done} label={item.title} onToggle={() => toggleDone(item.task!)} />}
    </div>
  );
}

function ReminderLine({ f, colour }: { f: PlannedReminder; colour: Colour }) {
  const action = f.actions.find((a) => a !== "snooze");
  let fill = "var(--text)";
  let label = action ? ACTION_LABELS[action] : "";
  if (f.target_type === "habit") {
    const h = store.get("habit", f.target);
    const cat = h?.category ? store.get("category", h.category) : undefined;
    if (cat) fill = colour(cat.colour);
    if (action === "plus_one" && h) label = `+1 ${h.name.toLowerCase()}`;
  }
  const text = f.target_type === "task" ? [f.title, f.body].filter(Boolean).join("  ·  ") : f.target_type === "review" ? f.title : f.body || f.title;
  return (
    <div role="status" style={{ display: "flex", alignItems: "center", gap: 14, padding: "8px 8px 8px 20px", borderRadius: 999, border: "1px solid var(--rule)", maxWidth: "100%" }}>
      <span style={{ fontSize: 15, minWidth: 0, whiteSpace: "pre-wrap" }}>{text}</span>
      {action && (
        <button
          type="button"
          onClick={() => actOnReminder(f, action)}
          style={{ fontSize: 14, height: 44, padding: "0 16px", borderRadius: 999, border: "none", background: fill, color: "var(--ground)", fontWeight: 500, cursor: "pointer", whiteSpace: "nowrap" }}
        >
          {label}
        </button>
      )}
      <button type="button" className="icon-btn" aria-label="Dismiss reminder" style={{ color: "var(--quiet)" }} onClick={() => actOnReminder(f, "dismiss")}>
        <IconClose size={16} />
      </button>
    </div>
  );
}

function AmbientHabits({ colour, study }: { colour: Colour; study: boolean }) {
  const habits = useAll("habit");
  const logs = useAll("habit_log");
  useAll("category");
  const { now } = useUI();
  const day = toDateStr(now);
  const list = habits.filter((h) => !h.archived && isScheduledOn(h, day)).sort((a, b) => a.order - b.order).map((h) => habitOn(h, day));
  if (!list.length) return null;
  return (
    <div aria-label="Habits" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem 2rem" }}>
      {list.map((h) => <HabitTap key={h.id} h={h} logs={logs} day={day} colour={colour} study={study} />)}
    </div>
  );
}

/**
 * A "takes time" habit on the ambient screen: no pop-ups here, so a tap starts the habit timer and
 * the next tap stops it and logs the minutes. The ring fills with today's minutes.
 */
function DurationTap({ h, logs, day, colour, study }: { h: Habit; logs: HabitLog[]; day: string; colour: Colour; study: boolean }) {
  const timer = useHabitTimer();
  const { now } = useUI();
  const running = timer?.habit === h.id;
  const mins = minutesOn(logs, h.id, day);
  const target = minutesTarget(h);
  const cat = h.category ? store.get("category", h.category) : undefined;
  const fill = cat ? colour(cat.colour) : "var(--text)";
  const detail = running ? `timer, ${formatDuration(elapsedMinutes(timer!, now.getTime()))}` : mins > 0 ? `${mins} of ${target} min` : `${target} min`;
  return (
    <button
      type="button"
      onClick={() => (running ? stopHabitTimer() : startHabitTimer(h))}
      aria-label={running ? `Stop the ${h.name} timer and log it` : `Start a timer for ${h.name}`}
      aria-pressed={running}
      style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 44, padding: "6px 0", border: "none", background: "transparent", textAlign: "left", cursor: "pointer" }}
    >
      <span className={study ? "serif" : undefined} style={{ fontSize: study ? 17 : 15 }}>
        {h.name} {study ? <em className="quiet">{detail}</em> : <span className="quiet">{detail}</span>}
      </span>
      <MinutesRing done={mins} target={target} size={13} fill={fill} ring="var(--open-ring)" />
    </button>
  );
}

function HabitTap({ h, logs, day, colour, study }: { h: Habit; logs: HabitLog[]; day: string; colour: Colour; study: boolean }) {
  if (h.kind === "duration") return <DurationTap h={h} logs={logs} day={day} colour={colour} study={study} />;
  return <CountTap h={h} logs={logs} day={day} colour={colour} study={study} />;
}

function CountTap({ h, logs, day, colour, study }: { h: Habit; logs: HabitLog[]; day: string; colour: Colour; study: boolean }) {
  const count = countOn(logs, h.id, day);
  const done = slotsLogged(logs, h.id, day);
  const dots = h.kind === "slots" ? h.slots.map((s) => done.has(s)) : Array.from({ length: Math.max(1, Math.min(h.target, 12)) }, (_, i) => i < count);
  const cat = h.category ? store.get("category", h.category) : undefined;
  const fill = cat ? colour(cat.colour) : "var(--text)";
  const detail = h.kind === "counter" && h.target > 1 ? (study ? `${numberWord(count)} of ${numberWord(h.target)}` : `${count} / ${h.target}`) : "";
  return (
    <button
      type="button"
      onClick={() => quickLog(h)}
      aria-label={`Log ${h.name}`}
      style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 44, padding: "6px 0", border: "none", background: "transparent", textAlign: "left", cursor: "pointer" }}
    >
      <span className={study ? "serif" : undefined} style={{ fontSize: study ? 17 : 15 }}>
        {h.name} {detail && (study ? <em className="quiet">{detail}</em> : <span className="quiet">{detail}</span>)}
      </span>
      <span style={{ display: "flex", gap: 6 }}>
        {dots.map((d, i) => (
          <span key={i} style={{ width: 11, height: 11, borderRadius: "50%", background: d ? fill : "transparent", border: d ? undefined : "1.5px solid var(--open-ring)", boxSizing: "border-box" }} />
        ))}
      </span>
    </button>
  );
}

/** The day line at ambient size: hour marks, coloured blocks (past faded), and now. */
function AmbientDayLine({ items, now, colour, study }: { items: Pick<AgendaItem, "id" | "start" | "end" | "colour">[]; now: number; colour: Colour; study: boolean }) {
  const from = 7 * 60;
  const to = 23 * 60;
  const pct = (m: number) => `${((Math.min(Math.max(m, from), to) - from) / (to - from)) * 100}%`;
  const nowIn = now >= from && now <= to;
  const ticks = [8, 12, 16, 20];
  const label = (h: number) => (study ? roman(h % 12 === 0 ? 12 : h % 12) : String(h % 12 === 0 ? 12 : h % 12));
  return (
    <div style={{ position: "relative", height: 70 }} role="img" aria-label={`Day timeline${nowIn ? `, now at ${formatTime(timeFromMinutes(now), true)}` : ""}`}>
      {ticks.map((h) => (
        <span key={h} style={{ position: "absolute", left: pct(h * 60), top: 0, fontSize: 13, color: "var(--quiet)", letterSpacing: study ? "0.1em" : undefined }}>{label(h)}</span>
      ))}
      <div style={{ position: "absolute", left: 0, right: 0, top: 44, height: 1, background: "var(--border)" }} />
      {nowIn && <div style={{ position: "absolute", left: 0, width: pct(now), top: 44, height: 1, background: "var(--text)", opacity: 0.3 }} />}
      {items.map((i) => (
        <div
          key={i.id}
          style={{
            position: "absolute",
            left: pct(i.start!),
            width: `calc(${pct(i.end!)} - ${pct(i.start!)})`,
            minWidth: 4,
            top: 40,
            height: 9,
            borderRadius: 5,
            background: colour(i.colour),
            opacity: i.end! <= now ? 0.25 : 1,
          }}
        />
      ))}
      {nowIn && (
        <>
          <div style={{ position: "absolute", left: pct(now), top: 24, width: 1, height: 42, background: "var(--text)" }} />
          <div style={{ position: "absolute", left: `calc(${pct(now)} - 5px)`, top: 39, width: 11, height: 11, borderRadius: "50%", background: "var(--text)" }} />
        </>
      )}
    </div>
  );
}
