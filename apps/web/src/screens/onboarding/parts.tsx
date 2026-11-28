// Building blocks for setup: the step list and progress, the big title, the lead line and the
// Back / Skip / Continue footer. Shared by account setup and device setup.

import type { ReactNode } from "react";
import { useIsPhone } from "../../app/ui.tsx";

export type Step =
  | "welcome"
  | "google"
  | "categories"
  | "assistant"
  | "appearance"
  | "notifications"
  | "timezone"
  | "ambient"
  | "done";

/** Names shown in the progress list. Welcome and Done are not counted as steps. */
export const STEP_LABELS: Record<Step, string> = {
  welcome: "Welcome",
  google: "Connect Google",
  categories: "Categories",
  assistant: "Assistant",
  appearance: "Theme",
  notifications: "Notifications",
  timezone: "Time zone",
  ambient: "Ambient display",
  done: "Done",
};

/** Steps that count towards progress, in order. */
function named(order: Step[]): Step[] {
  return order.filter((s) => s !== "welcome" && s !== "done");
}

function Check() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/**
 * Where you are in setup. Wider screens list every step with a numbered circle (the design);
 * phones show "Step 2 of 5" with the current step's name and a thin bar.
 */
export function Progress({ order, current }: { order: Step[]; current: Step }) {
  const phone = useIsPhone();
  const steps = named(order);
  const idx = steps.indexOf(current);

  if (phone) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0, flex: "1 1 auto" }}>
        <span style={{ fontSize: 14 }}>
          <span className="quiet">Step {idx + 1} of {steps.length}</span>
          &nbsp;·&nbsp;
          <span style={{ fontWeight: 500 }}>{STEP_LABELS[current]}</span>
        </span>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={idx + 1}
          style={{ display: "flex", gap: 4, maxWidth: 240 }}
        >
          {steps.map((s, i) => (
            <span key={s} style={{ flex: 1, height: 3, borderRadius: 2, background: i <= idx ? "var(--text)" : "var(--border)" }} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <ol aria-label="Setup steps" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: "1rem 2rem", fontSize: 14 }}>
      {steps.map((s, i) => {
        const done = i < idx;
        const on = i === idx;
        return (
          <li key={s} aria-current={on ? "step" : undefined} style={{ display: "flex", alignItems: "center", gap: 8, color: on ? "var(--text)" : "var(--quiet)", fontWeight: on ? 500 : 400 }}>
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
              {done ? <Check /> : i + 1}
            </span>
            {STEP_LABELS[s]}
          </li>
        );
      })}
    </ol>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const phone = useIsPhone();
  return (
    <h1 className="serif" style={{ margin: 0, fontSize: phone ? 38 : "3.75rem", fontWeight: 300, lineHeight: 1.05, letterSpacing: "-0.03em" }}>
      {children}
    </h1>
  );
}

export function Lead({ children }: { children: ReactNode }) {
  return <p className="quiet" style={{ margin: 0, fontSize: 17, maxWidth: "56ch", lineHeight: 1.5 }}>{children}</p>;
}

/** Title and lead stacked, as at the top of every step. */
export function StepHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Title>{title}</Title>
      {children && <Lead>{children}</Lead>}
    </div>
  );
}

/** Back on the left; Skip and the main button on the right. Skip only moves on, changing nothing. */
export function Footer({ onBack, onNext, next = "Continue", skip }: { onBack?: () => void; onNext: () => void; next?: string; skip?: () => void }) {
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

/** Props every step receives from the setup screen. */
export interface StepProps {
  back?: () => void;
  next: () => void;
}

export const sectionStyle = { display: "flex", flexDirection: "column" as const, gap: "2rem", maxWidth: 900 };
