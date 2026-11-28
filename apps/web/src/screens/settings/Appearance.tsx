// Settings › Appearance: theme for this device only, and a link to run device setup again.
// Previews are drawn from the shared theme tokens.

import { Link } from "wouter";
import { THEMES, type ThemeChoice, type ThemeTokens } from "@hours/shared";
import { useIsPhone } from "../../app/ui.tsx";
import { useTheme } from "../../theme/theme.tsx";
import { Group, Row, SectionHead } from "./parts.tsx";

const CHOICES: { value: ThemeChoice; label: string; note: string }[] = [
  { value: "system", label: "System", note: "Paper when this device is light, Ink when it is dark" },
  { value: "paper", label: "Paper", note: "Warm light page" },
  { value: "ink", label: "Ink", note: "Quiet dark page" },
  { value: "study", label: "Study", note: "Dark academia, with a serif and brass rules" },
];

/** A tiny page in one theme: a sentence, a day line with two blocks. */
function Mini({ t, half }: { t: ThemeTokens; half?: "left" | "right" }) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: half ? "absolute" : "relative",
        inset: half ? 0 : undefined,
        clipPath: half === "left" ? "inset(0 50% 0 0)" : half === "right" ? "inset(0 0 0 50%)" : undefined,
        height: "100%",
        background: t.ground,
        color: t.text,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <span style={{ fontFamily: t.serif ? "'Newsreader', Georgia, serif" : "'Inter Tight', Arial, sans-serif", fontSize: 17, fontWeight: 300, lineHeight: 1.15 }}>
        <span style={{ color: t.work, fontWeight: 400 }}>Review</span> at 3, then <span style={{ color: t.personal, fontWeight: 400 }}>run</span> at 6.
      </span>
      <span style={{ position: "relative", height: 8, display: "block" }}>
        <span style={{ position: "absolute", left: 0, right: 0, top: 3, height: 1, background: t.border }} />
        <span style={{ position: "absolute", left: "30%", width: "16%", top: 1, height: 5, borderRadius: 3, background: t.work }} />
        <span style={{ position: "absolute", left: "62%", width: "12%", top: 1, height: 5, borderRadius: 3, background: t.personal }} />
      </span>
    </div>
  );
}

export function AppearanceSection() {
  return (
    <>
      <SectionHead title="Appearance" intro="This device only. Each phone, computer and browser keeps its own theme, so the office screen can stay light while your phone goes dark." />
      <Group label="Theme">
        <ThemePicker />
      </Group>
      <Group label="This device">
        <Row title="Set up this device again" hint="Theme, notifications, home time zone and ambient display, one step at a time" last>
          <Link href="/onboarding?kind=device" className="btn">Start device setup</Link>
          <Link href="/onboarding?kind=account" className="btn">Start full setup</Link>
        </Row>
      </Group>
    </>
  );
}

/** The four theme choices with live previews. Also used by device setup. */
export function ThemePicker() {
  const { choice, setChoice } = useTheme();
  const phone = useIsPhone();
  return (
    <div role="radiogroup" aria-label="Theme" style={{ display: "grid", gridTemplateColumns: phone ? "repeat(2, minmax(0, 1fr))" : "repeat(auto-fill, minmax(180px, 1fr))", gap: 16, paddingTop: 6 }}>
      {CHOICES.map((c) => {
        const on = choice === c.value;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setChoice(c.value)}
            style={{ textAlign: "left", border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "flex", flexDirection: "column", gap: 10 }}
          >
            <span
              style={{
                position: "relative",
                display: "block",
                height: 110,
                borderRadius: 16,
                overflow: "hidden",
                boxShadow: on ? "0 0 0 2px var(--text)" : "0 0 0 1px var(--border)",
              }}
            >
              {c.value === "system" ? (
                <>
                  <Mini t={THEMES.paper} half="left" />
                  <Mini t={THEMES.ink} half="right" />
                </>
              ) : (
                <Mini t={THEMES[c.value]} />
              )}
            </span>
            <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 16, fontWeight: on ? 500 : 400 }}>{c.label}</span>
              <span className="quiet" style={{ fontSize: 13, lineHeight: 1.4 }}>{c.note}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
