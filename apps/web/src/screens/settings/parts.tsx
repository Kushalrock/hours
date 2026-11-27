// Building blocks shared by every Settings section and by Onboarding: headings, rows, switches,
// segmented controls, the settings record hook and the colour picker.

import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { SETTINGS_ID, defaultSettings, type Calendar, type Settings } from "@hours/shared";
import { useIsPhone } from "../../app/ui.tsx";
import { settings as readSettings } from "../../data/actions.ts";
import { store, useRecord } from "../../data/store.ts";
import { sync } from "../../data/sync.ts";
import { useTheme } from "../../theme/theme.tsx";

/** The settings record, falling back to defaults before the first sync has created it. */
export function useSettings(): Settings {
  const rec = useRecord("settings", SETTINGS_ID);
  return rec ?? readSettings();
}

/** Write settings fields. Creates the record with defaults first if it does not exist yet. */
export function saveSettings(fields: Partial<Settings>) {
  if (store.get("settings", SETTINGS_ID)) store.update("settings", SETTINGS_ID, fields);
  else store.create("settings", { ...defaultSettings(), ...fields });
}

/** Live sync status and last-synced time. */
export function useSyncState(): { status: typeof sync.status; lastSynced: Date | null } {
  const status = useSyncExternalStore(sync.subscribe, () => sync.status);
  const last = useSyncExternalStore(sync.subscribe, () => sync.lastSynced);
  return { status, lastSynced: last };
}

export function agoText(d: Date | null, now = new Date()): string {
  if (!d) return "Not synced yet";
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 45) return "Synced just now";
  const m = Math.round(s / 60);
  if (m < 60) return `Synced ${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Synced ${h} hour${h === 1 ? "" : "s"} ago`;
  return `Synced on ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}

/** Calendars Hours can write to: the only ones allowed as a default calendar. */
export function writable(c: Calendar): boolean {
  return c.sync_mode === "two_way" || c.sync_mode === "to_google";
}

export const selectStyle: CSSProperties = { height: 46, padding: "0 12px", background: "var(--surface)" };

export function SectionHead({ title, intro, aside }: { title: string; intro?: ReactNode; aside?: ReactNode }) {
  const phone = useIsPhone();
  return (
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-end", gap: phone ? 12 : "2rem" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        <h1 className="serif" style={{ margin: 0, fontSize: phone ? 34 : "3rem", fontWeight: 300, letterSpacing: "-0.03em", lineHeight: 1.08 }}>{title}</h1>
        {intro && <p className="quiet" style={{ margin: 0, fontSize: 16, maxWidth: "60ch", lineHeight: 1.45 }}>{intro}</p>}
      </div>
      {aside}
    </div>
  );
}

/** A titled group under a rule. Study gets the double rule. */
export function Group({ label, intro, children, gap = 0 }: { label?: string; intro?: ReactNode; children: ReactNode; gap?: number }) {
  const { study } = useTheme();
  return (
    <section
      aria-label={label}
      style={{ display: "flex", flexDirection: "column", gap, paddingTop: "1.25rem", borderTop: study ? "3px double var(--border)" : "1px solid var(--rule)" }}
    >
      {label && <p className="label" style={{ paddingBottom: intro ? 6 : 8 }}>{label}</p>}
      {intro && <p className="quiet" style={{ margin: "0 0 8px", fontSize: 14, lineHeight: 1.45 }}>{intro}</p>}
      {children}
    </section>
  );
}

/** One setting: title and hint on the left, the control on the right (stacked on phones). */
export function Row({ title, hint, children, last, extra }: { title: ReactNode; hint?: ReactNode; children?: ReactNode; last?: boolean; extra?: ReactNode }) {
  const phone = useIsPhone();
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: phone ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)",
        gap: phone ? 10 : 20,
        alignItems: "center",
        padding: "14px 0",
        borderBottom: last ? undefined : "1px solid var(--rule)",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
        <span style={{ fontSize: 17 }}>{title}</span>
        {hint && <span className="quiet" style={{ fontSize: 13, lineHeight: 1.4 }}>{hint}</span>}
      </div>
      {children && <div style={{ minWidth: 0, display: "flex", justifyContent: phone ? "flex-start" : "flex-end" }}>{children}</div>}
      {extra}
    </div>
  );
}

/** An on/off switch. 44px touch target around a 48 x 28 track. */
export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{ minWidth: 48, height: 44, border: "none", background: "transparent", padding: 0, cursor: disabled ? "default" : "pointer", display: "inline-flex", alignItems: "center", opacity: disabled ? 0.5 : 1 }}
    >
      <span aria-hidden="true" style={{ width: 48, height: 28, borderRadius: 999, background: checked ? "var(--text)" : "var(--border)", position: "relative", display: "block" }}>
        <span
          style={{
            position: "absolute",
            top: 3,
            left: checked ? 23 : 3,
            width: 22,
            height: 22,
            borderRadius: "50%",
            background: checked ? "var(--ground)" : "var(--surface)",
            transition: "left 160ms ease",
          }}
        />
      </span>
    </button>
  );
}

export interface Option<T extends string> {
  value: T;
  label: string;
}

/** A row of pill radios, used for small either-or choices. */
export function RadioPills<T extends string>({ value, options, onChange, label }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={`pill${value === o.value ? " active" : ""}`}
          style={{ height: 44 }}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A segmented control inside one rounded frame (calendar sync modes). */
export function Segmented<T extends string>({ value, options, onChange, label, disabled }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean }) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      style={{ display: "flex", flexWrap: "wrap", padding: 3, borderRadius: 22, border: "1px solid var(--border)", background: "var(--surface)", maxWidth: "100%" }}
    >
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            style={{
              fontSize: 14,
              minHeight: 38,
              padding: "0 14px",
              borderRadius: 999,
              border: "none",
              background: on ? "var(--text)" : "transparent",
              color: on ? "var(--ground)" : "var(--text)",
              fontWeight: on ? 500 : 400,
              cursor: disabled ? "default" : "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Colours a category can take. `work` and `personal` follow the theme; the rest are fixed. */
export const CATEGORY_COLOURS = ["work", "personal", "#6E8B3D", "#8A5FA8", "#2F8574", "#B0862A", "#B5577A", "#5C6FB8"];

export function ColourPicker({ value, onChange, label }: { value: string; onChange: (c: string) => void; label: string }) {
  const { colour } = useTheme();
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 2 }}>
      {CATEGORY_COLOURS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c === "work" ? "Theme colour one" : c === "personal" ? "Theme colour two" : `Colour ${c}`}
          onClick={() => onChange(c)}
          style={{ width: 44, height: 44, border: "none", background: "transparent", padding: 0, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }}
        >
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: "50%",
              background: colour(c),
              boxShadow: value === c ? "0 0 0 3px var(--ground), 0 0 0 4.5px var(--text)" : "0 0 0 1px var(--border)",
            }}
          />
        </button>
      ))}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="quiet" style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{children}</p>;
}
