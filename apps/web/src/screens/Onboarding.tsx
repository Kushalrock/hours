// First-run setup: welcome, connect Google (sync mode and category per calendar), categories,
// assistant (optional), done. Every step can be skipped. The step survives the Google round trip.

import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { newCategory, type Category } from "@hours/shared";
import { Mark } from "../components/Mark.tsx";
import { IconPlus } from "../components/icons.tsx";
import { useAuth } from "../app/auth.tsx";
import { useIsPhone } from "../app/ui.tsx";
import { markOnboarded } from "../data/onboarding.ts";
import { store, useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";
import { CalendarList, ConnectGoogleButton } from "./settings/Calendars.tsx";
import { CategoryCalendarSelect } from "./settings/Categories.tsx";
import { CATEGORY_COLOURS, ColourPicker } from "./settings/parts.tsx";

type Step = "welcome" | "google" | "categories" | "assistant" | "done";
const ORDER: Step[] = ["welcome", "google", "categories", "assistant", "done"];
const NAMED: { step: Step; label: string }[] = [
  { step: "google", label: "Connect Google" },
  { step: "categories", label: "Categories" },
  { step: "assistant", label: "Assistant (optional)" },
];
const STEP_KEY = "hours.onboarding.step";

function readStep(): Step {
  try {
    const v = sessionStorage.getItem(STEP_KEY) as Step | null;
    if (v && ORDER.includes(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return "welcome";
}

function Steps({ current }: { current: Step }) {
  const idx = ORDER.indexOf(current);
  return (
    <ol aria-label="Setup steps" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "1rem 2rem", fontSize: 14 }}>
      {NAMED.map((n, i) => {
        const at = ORDER.indexOf(n.step);
        const done = at < idx;
        const on = at === idx;
        return (
          <li key={n.step} aria-current={on ? "step" : undefined} style={{ display: "flex", alignItems: "center", gap: 8, color: on ? "var(--text)" : "var(--quiet)", fontWeight: on ? 500 : 400 }}>
            <span
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                fontSize: 12,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: done ? "var(--text)" : "transparent",
                color: done ? "var(--ground)" : undefined,
                border: done ? "none" : on ? "1.5px solid var(--text)" : "1px solid var(--open-ring)",
              }}
            >
              {done ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : i + 1}
            </span>
            {n.label}
          </li>
        );
      })}
    </ol>
  );
}

function Title({ children }: { children: string }) {
  const phone = useIsPhone();
  return (
    <h1 className="serif" style={{ margin: 0, fontSize: phone ? 38 : "3.75rem", fontWeight: 300, lineHeight: 1.05, letterSpacing: "-0.03em" }}>
      {children}
    </h1>
  );
}

function Lead({ children }: { children: React.ReactNode }) {
  return <p className="quiet" style={{ margin: 0, fontSize: 17, maxWidth: "56ch", lineHeight: 1.5 }}>{children}</p>;
}

function Footer({ onBack, onNext, next = "Continue", skip }: { onBack?: () => void; onNext: () => void; next?: string; skip?: () => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
      {onBack ? (
        <button type="button" className="link-btn" style={{ textDecoration: "none", fontSize: 15, minHeight: 44 }} onClick={onBack}>Back</button>
      ) : (
        <span />
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
        {skip && <button type="button" className="link-btn" style={{ fontSize: 15, minHeight: 44 }} onClick={skip}>Skip</button>}
        <button type="button" className="btn primary big" style={{ padding: "0 28px" }} onClick={onNext}>{next}</button>
      </div>
    </div>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const { colour } = useTheme();
  const phone = useIsPhone();
  const [picking, setPicking] = useState(false);
  return (
    <div style={{ padding: "18px 0", borderTop: "1px solid var(--rule)", display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: phone ? "56px minmax(0, 1fr)" : "56px minmax(0, 1fr) minmax(0, 1.3fr)", gap: phone ? 12 : 20, alignItems: "center" }}>
        <button
          type="button"
          aria-label={`${c.name} colour`}
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
          style={{ width: 44, height: 44, borderRadius: "50%", border: "3px solid var(--surface)", boxShadow: "0 0 0 1px var(--border)", background: colour(c.colour), cursor: "pointer" }}
        />
        <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <span className="quiet" style={{ fontSize: 12 }}>Name</span>
          <input
            type="text"
            defaultValue={c.name}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== c.name) store.update("category", c.id, { name: v });
            }}
            className="serif"
            style={{ fontSize: 26, fontWeight: 300, border: "none", borderBottom: "1px solid var(--border)", background: "transparent", color: "var(--text)", padding: "2px 0", minWidth: 0, borderRadius: 0 }}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, gridColumn: phone ? "1 / -1" : undefined }}>
          <span className="quiet" style={{ fontSize: 12 }}>Default calendar</span>
          <CategoryCalendarSelect category={c} />
        </label>
      </div>
      {picking && <ColourPicker label={`Colour for ${c.name}`} value={c.colour} onChange={(v) => { store.update("category", c.id, { colour: v }); setPicking(false); }} />}
    </div>
  );
}

function CategoriesStep({ back, next }: { back: () => void; next: () => void }) {
  const all = useAll("category");
  const cats = all.filter((c) => !c.archived).sort((a, b) => a.order - b.order);
  const { colour } = useTheme();
  const phone = useIsPhone();
  const first = cats[0];
  const second = cats[1] ?? cats[0];

  const add = () => {
    const used = new Set(all.map((c) => c.colour));
    store.create("category", newCategory({ name: "New category", colour: CATEGORY_COLOURS.find((x) => !used.has(x)) ?? "work", order: (cats.at(-1)?.order ?? 0) + 1 }));
  };

  return (
    <main style={{ display: "flex", flexWrap: "wrap", gap: phone ? "2rem" : "5rem", alignItems: "flex-start" }}>
      <section style={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: "2rem" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <Title>Give your time some shape.</Title>
          <Lead>Categories colour everything in Hours. Each one has a default calendar, so timed tasks land in the right place without you thinking about it.</Lead>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {cats.map((c) => <CategoryRow key={c.id} c={c} />)}
          <button
            type="button"
            onClick={add}
            style={{ textAlign: "left", display: "flex", alignItems: "center", gap: 10, padding: "18px 0", minHeight: 44, border: "none", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)", background: "transparent", color: "var(--quiet)", fontSize: 16, cursor: "pointer" }}
          >
            <IconPlus />
            Add a category, like Side projects or Study
          </button>
        </div>
        <Footer onBack={back} onNext={next} skip={next} />
      </section>

      {first && second && (
        <aside aria-label="Preview" className="card" style={{ flex: "1 1 380px", minWidth: 0, display: "flex", flexDirection: "column", gap: 14, padding: 28 }}>
          <p className="label">How your day will read</p>
          <p className="serif" style={{ margin: 0, fontSize: 34, fontWeight: 300, lineHeight: 1.1, letterSpacing: "-0.02em" }}>
            <span style={{ color: colour(first.colour), fontWeight: 400 }}>Design sync</span> at 3:30, then <span style={{ color: colour(second.colour), fontWeight: 400 }}>gym</span> at 6.
          </p>
          <div aria-hidden="true" style={{ position: "relative", height: 14 }}>
            <div style={{ position: "absolute", left: 0, right: 0, top: 6, height: 1, background: "var(--border)" }} />
            <div style={{ position: "absolute", left: "40%", width: "8%", top: 3, height: 7, borderRadius: 4, background: colour(first.colour) }} />
            <div style={{ position: "absolute", left: "66%", width: "9%", top: 3, height: 7, borderRadius: 4, background: colour(second.colour) }} />
          </div>
          <span className="quiet" style={{ fontSize: 13 }}>You can change colours, names and calendars any time in Settings.</span>
        </aside>
      )}
    </main>
  );
}

export function OnboardingScreen() {
  const { session } = useAuth();
  const [, navigate] = useLocation();
  const [step, setStepState] = useState<Step>(readStep);
  const accounts = useAll("calendar_account");

  useEffect(() => {
    try {
      sessionStorage.setItem(STEP_KEY, step);
    } catch {
      /* storage unavailable */
    }
  }, [step]);

  const go = (s: Step) => {
    setStepState(s);
    window.scrollTo(0, 0);
  };
  const next = () => go(ORDER[Math.min(ORDER.length - 1, ORDER.indexOf(step) + 1)]!);
  const back = () => go(ORDER[Math.max(0, ORDER.indexOf(step) - 1)]!);
  const finish = (to = "/") => {
    if (session) markOnboarded(session.userId);
    try {
      sessionStorage.removeItem(STEP_KEY);
    } catch {
      /* storage unavailable */
    }
    navigate(to);
  };

  const section = { display: "flex", flexDirection: "column" as const, gap: "2rem", maxWidth: 900 };

  return (
    <div className="page" style={{ gap: "3rem" }}>
      <header style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        {step === "welcome" || step === "done" ? <Mark size={36} /> : <Steps current={step} />}
        {step !== "done" && (
          <button type="button" className="link-btn" style={{ fontSize: 14, minHeight: 44 }} onClick={() => finish()}>Skip setup</button>
        )}
      </header>

      {step === "welcome" && (
        <main style={section}>
          <Title>Your hours, planned and spent.</Title>
          <Lead>
            A few quick choices and Hours is ready: connect your Google calendars, shape your categories, and decide whether you want an assistant.
            Every step can be skipped and changed later in Settings.
          </Lead>
          <Footer onNext={next} next="Start" />
        </main>
      )}

      {step === "google" && (
        <main style={section}>
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <Title>Bring in your calendars.</Title>
            <Lead>
              Connect Google to see your events next to your tasks. For each calendar, choose how it syncs and which category it belongs to.
              Hours never edits an event it did not create.
            </Lead>
          </div>
          {accounts.length > 0 && <CalendarList showVisibility={false} />}
          <ConnectGoogleButton primary={!accounts.length} label={accounts.length ? "Connect another Google account" : "Connect Google"} />
          <Footer onBack={back} onNext={next} skip={accounts.length ? undefined : next} />
        </main>
      )}

      {step === "categories" && <CategoriesStep back={back} next={next} />}

      {step === "assistant" && (
        <main style={section}>
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <Title>An assistant, if you want one.</Title>
            <Lead>
              The assistant can plan your week, understand looser quick adds and write your reviews. It only proposes; nothing changes until you confirm.
              It is off by default, and Hours works fully without it.
            </Lead>
          </div>
          <div>
            <button type="button" className="btn" onClick={() => finish("/settings/assistant")}>Set it up in Settings</button>
          </div>
          <Footer onBack={back} onNext={next} next="Not now" />
        </main>
      )}

      {step === "done" && (
        <main style={section}>
          <Title>You’re set.</Title>
          <Lead>Type a task in the add bar, like “call the dentist tomorrow at 4”. Everything else can wait until you need it.</Lead>
          <div>
            <button type="button" className="btn primary big" style={{ padding: "0 28px" }} onClick={() => finish()}>Open Today</button>
          </div>
        </main>
      )}
    </div>
  );
}
