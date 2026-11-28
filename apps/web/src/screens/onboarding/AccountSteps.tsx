// Account setup steps, shown only on the very first sign-in for a new account: welcome, connect
// Google, categories and the assistant. The device steps follow (see DeviceSteps.tsx).

import { useEffect, useState } from "react";
import { SETTINGS_ID, newCategory, type Calendar, type Category } from "@hours/shared";
import { IconPlus } from "../../components/icons.tsx";
import { useIsPhone } from "../../app/ui.tsx";
import { ApiError, api } from "../../data/api.ts";
import { store, useAll } from "../../data/store.ts";
import { useTheme } from "../../theme/theme.tsx";
import { AssistantSettings } from "../settings/Assistant.tsx";
import { CalendarList, ConnectGoogleButton } from "../settings/Calendars.tsx";
import { CategoryCalendarSelect } from "../settings/Categories.tsx";
import { CATEGORY_COLOURS, ColourPicker, Notice } from "../settings/parts.tsx";
import { Footer, Lead, StepHead, Title, sectionStyle, type StepProps } from "./parts.tsx";

export function WelcomeStep({ next }: StepProps) {
  return (
    <main style={sectionStyle}>
      <Title>Your hours, planned and spent.</Title>
      <Lead>
        A few quick choices and Hours is ready: connect your Google calendars, shape your categories, decide whether you want an assistant,
        then set up this device. Every step can be skipped and changed later in Settings.
      </Lead>
      <Footer onNext={next} next="Start" />
    </main>
  );
}

type GoogleState = "checking" | "ready" | "not_set_up";

/**
 * Asks the server whether Google is set up before offering the button, so a server without Google
 * gets a calm note instead of an error. The check only signs a short-lived state token; nothing is
 * stored until the person actually goes to Google.
 */
function useGoogleAvailable(skipCheck: boolean): GoogleState {
  const [state, setState] = useState<GoogleState>(skipCheck ? "ready" : "checking");
  useEffect(() => {
    if (skipCheck) return;
    let live = true;
    api<{ url?: string }>("/google/connect")
      .then((r) => live && setState(r.url ? "ready" : "not_set_up"))
      .catch((e: unknown) => {
        // 501: Google (or the server's secret key) isn't configured. Anything else, such as being
        // offline, still offers the button; it explains itself if it fails.
        if (live) setState(e instanceof ApiError && e.status === 501 ? "not_set_up" : "ready");
      });
    return () => {
      live = false;
    };
  }, [skipCheck]);
  return state;
}

export function GoogleStep({ back, next }: StepProps) {
  const accounts = useAll("calendar_account");
  const google = useGoogleAvailable(accounts.length > 0);
  return (
    <main style={sectionStyle}>
      <StepHead title="Bring in your calendars.">
        Connect Google to see your events next to your tasks. For each calendar, choose how it syncs and which category it belongs to.
        Hours never edits an event it did not create.
      </StepHead>
      {accounts.length > 0 && <CalendarList showVisibility={false} />}
      {accounts.length > 0 && <DefaultCalendarPicker />}
      {google === "checking" && <Notice>Checking whether this server can connect to Google…</Notice>}
      {google === "not_set_up" && (
        <Notice>
          Google isn’t set up on this server yet, so this step can wait. Hours works fully without it. Once whoever runs the server adds it,
          you can connect from Settings › Calendars.
        </Notice>
      )}
      {google === "ready" && (
        <ConnectGoogleButton primary={!accounts.length} label={accounts.length ? "Connect another Google account" : "Connect Google"} />
      )}
      <Footer onBack={back} onNext={() => { ensureDefaultCalendar(); next(); }} skip={accounts.length || google === "not_set_up" ? undefined : next} />
    </main>
  );
}

const writable = (c: Calendar) => c.sync_mode === "two_way" || c.sync_mode === "to_google";

/** The account's main calendar (its id is the account email), if Hours can write to it. */
function primaryWritable(): Calendar | undefined {
  const accounts = new Map(store.all("calendar_account").map((a) => [a.id, a.google_email.toLowerCase()]));
  const cals = store.all("calendar").filter(writable);
  return cals.find((c) => c.google_id.toLowerCase() === accounts.get(c.account)) ?? cals[0];
}

/** Continuing without choosing: use the main calendar so the required default is never empty. */
function ensureDefaultCalendar() {
  const s = store.get("settings", SETTINGS_ID);
  if (!s || s.default_calendar) return;
  const p = primaryWritable();
  if (p) store.update("settings", SETTINGS_ID, { default_calendar: p.id });
}

/** Required: where tasks you put on a calendar go, unless a category or project says otherwise. */
function DefaultCalendarPicker() {
  const calendars = useAll("calendar").filter(writable).sort((a, b) => a.name.localeCompare(b.name));
  const s = useAll("settings")[0];
  const value = s?.default_calendar ?? "";
  useEffect(() => {
    if (!value && calendars.length) ensureDefaultCalendar();
  }, [value, calendars.length]);
  if (!calendars.length) {
    return <Notice>To put tasks on a calendar, set one calendar to Two-way or To Google above.</Notice>;
  }
  return (
    <label className="field" style={{ maxWidth: 480 }}>
      <span>Default calendar (required): where timed tasks go when they’re put on your calendar</span>
      <select className="input" value={value} onChange={(e) => s && store.update("settings", SETTINGS_ID, { default_calendar: e.target.value || null })}>
        {!value && <option value="">Choose a calendar</option>}
        {calendars.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
    </label>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const { colour } = useTheme();
  // Categories come before calendars in setup; the calendar choice appears once calendars exist.
  const hasCalendars = useAll("calendar").length > 0;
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
        {hasCalendars && (
          <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, gridColumn: phone ? "1 / -1" : undefined }}>
            <span className="quiet" style={{ fontSize: 12 }}>Default calendar</span>
            <CategoryCalendarSelect category={c} />
          </label>
        )}
      </div>
      {picking && <ColourPicker label={`Colour for ${c.name}`} value={c.colour} onChange={(v) => { store.update("category", c.id, { colour: v }); setPicking(false); }} />}
    </div>
  );
}

export function CategoriesStep({ back, next }: StepProps) {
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
        <StepHead title="Give your time some shape.">
          Categories colour everything in Hours. Each one has a default calendar, so timed tasks land in the right place without you thinking about it.
        </StepHead>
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

/** The real Settings › Assistant controls, so the key goes to the server exactly as it does there. */
export function AssistantStep({ back, next }: StepProps) {
  return (
    <main style={sectionStyle}>
      <AssistantSettings />
      <Lead>
        The assistant can plan your week, understand looser quick adds and write your reviews. It only proposes; nothing changes until you confirm.
        Leave it off and Hours works fully without it.
      </Lead>
      <Footer onBack={back} onNext={next} skip={next} />
    </main>
  );
}
