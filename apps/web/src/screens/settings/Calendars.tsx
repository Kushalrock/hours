// Settings › Calendars: every Google calendar, grouped by account, with its sync mode and visibility.
// Calendars are server-owned, so changes go to the server and come back through sync.

import { useState } from "react";
import type { Calendar, SyncMode } from "@hours/shared";
import { useIsPhone } from "../../app/ui.tsx";
import { store, useAll } from "../../data/store.ts";
import { refreshAll } from "../../data/refresh.ts";
import { useTheme } from "../../theme/theme.tsx";
import { SYNC_MODES, connectGoogle, disconnectGoogle, patchCalendar, type CalendarPatch } from "./google.ts";
import { Notice, SectionHead, Segmented, Toggle, agoText, saveSettings, selectStyle, useSettings, useSyncState } from "./parts.tsx";

/** Calendars grouped by account, with sync mode controls. Also used by onboarding. */
export function CalendarList({ showVisibility = true, showDisconnect = false }: { showVisibility?: boolean; showDisconnect?: boolean }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const accounts = useAll("calendar_account");
  const calendars = useAll("calendar");
  const s = useSettings();
  const allCategories = useAll("category");
  const categories = allCategories.filter((k) => !k.archived).sort((a, b) => a.order - b.order);
  const phone = useIsPhone();
  const { study } = useTheme();
  // Changes waiting for the server, shown straight away so the control feels immediate.
  const [pending, setPending] = useState<Record<string, Partial<Calendar>>>({});
  const [error, setError] = useState<string | null>(null);

  const change = async (c: Calendar, fields: CalendarPatch) => {
    setError(null);
    setPending((p) => ({ ...p, [c.id]: { ...p[c.id], ...fields } }));
    try {
      await patchCalendar(c.id, fields);
    } catch (e) {
      setError(e instanceof Error ? `Couldn’t change ${c.name}. ${e.message}` : `Couldn’t change ${c.name}.`);
    } finally {
      setPending((p) => {
        const next = { ...p };
        delete next[c.id];
        return next;
      });
    }
  };

  // Moving a calendar out of a category also clears it as that category's default calendar.
  const setCategory = (c: Calendar, category: string | null) => {
    const prev = categories.find((k) => k.id === c.category);
    if (prev && prev.default_calendar === c.id && prev.id !== category) store.update("category", prev.id, { default_calendar: null });
    void change(c, { category });
  };

  if (!accounts.length) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "2rem" }}>
      {accounts
        .slice()
        .sort((a, b) => a.google_email.localeCompare(b.google_email))
        .map((a) => {
          const cals = calendars.filter((c) => c.account === a.id).sort((x, y) => x.name.localeCompare(y.name));
          return (
            <section key={a.id} aria-label={a.google_email} style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 8, paddingBottom: 8 }}>
                <span className={study ? "serif" : undefined} style={{ fontSize: 20 }}>{a.google_email}</span>
                <span style={{ display: "flex", alignItems: "baseline", gap: 16 }}>
                  <span className="quiet" style={{ fontSize: 13 }}>{cals.length === 1 ? "One calendar" : `${cals.length} calendars`}</span>
                  {showDisconnect && (
                    <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={() => setConfirming(confirming === a.id ? null : a.id)} aria-expanded={confirming === a.id}>
                      Disconnect
                    </button>
                  )}
                </span>
              </div>
              {confirming === a.id && <DisconnectPanel accountId={a.id} email={a.google_email} onDone={() => setConfirming(null)} />}
              {!cals.length && <p className="quiet" style={{ margin: 0, padding: "12px 0", borderTop: "1px solid var(--rule)", fontSize: 14 }}>No calendars found yet. They appear after the next sync.</p>}
              {cals.map((raw) => {
                const c = { ...raw, ...pending[raw.id] };
                const owner = categories.find((k) => k.id === c.category);
                // A calendar can still belong to a retired category; show it so the select tells the truth.
                const retiredOwner = !owner && c.category ? allCategories.find((k) => k.id === c.category) : undefined;
                const isDefault = s.default_calendar === c.id || owner?.default_calendar === c.id;
                const note =
                  isDefault && (c.sync_mode === "from_google" || c.sync_mode === "off")
                    ? "A default calendar must be Two-way or To Google. Choose another, or change its mode."
                    : isDefault
                      ? s.default_calendar === c.id ? "Your default calendar" : `${owner?.name} default calendar`
                      : SYNC_MODES.find((m) => m.value === c.sync_mode)?.note;
                return (
                  <div
                    key={c.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: phone ? "minmax(0, 1fr)" : "minmax(0, 1fr) auto",
                      gap: phone ? 10 : 20,
                      alignItems: "center",
                      padding: "12px 0",
                      borderTop: "1px solid var(--rule)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      <span aria-hidden="true" className="dot" style={{ width: 12, height: 12, background: c.colour || "var(--quiet)", opacity: c.sync_mode === "off" ? 0.4 : 1 }} />
                      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, flex: 1 }}>
                        <span style={{ fontSize: 17, overflowWrap: "anywhere" }}>{c.name}</span>
                        <span className="quiet" style={{ fontSize: 12 }}>{note}</span>
                      </div>
                      {showVisibility && phone && (
                        <Toggle checked={c.visible} label={`Show ${c.name} in Hours`} onChange={(v) => void change(raw, { visible: v })} disabled={c.sync_mode === "off" || c.sync_mode === "to_google"} />
                      )}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                      <select
                        aria-label={`Category for ${c.name}`}
                        className="input"
                        style={{ ...selectStyle, width: "auto", minWidth: 140, height: 44 }}
                        value={c.category ?? ""}
                        onChange={(e) => setCategory(raw, e.target.value || null)}
                      >
                        <option value="">No category</option>
                        {retiredOwner && <option value={retiredOwner.id}>{retiredOwner.name} (retired)</option>}
                        {categories.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                      </select>
                      <Segmented<SyncMode>
                        label={`Sync mode for ${c.name}`}
                        value={c.sync_mode}
                        options={SYNC_MODES}
                        onChange={(v) => void change(raw, { sync_mode: v })}
                      />
                      {showVisibility && !phone && (
                        <Toggle checked={c.visible} label={`Show ${c.name} in Hours`} onChange={(v) => void change(raw, { visible: v })} disabled={c.sync_mode === "off" || c.sync_mode === "to_google"} />
                      )}
                    </div>
                  </div>
                );
              })}
            </section>
          );
        })}
      {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
    </div>
  );
}

export function ConnectGoogleButton({ label = "Connect another Google account", primary = false }: { label?: string; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
      <button
        type="button"
        className={`btn${primary ? " primary big" : ""}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(await connectGoogle());
          setBusy(false);
        }}
      >
        {busy ? "Opening Google…" : `+ ${label}`}
      </button>
      {error && <Notice>{error}</Notice>}
    </div>
  );
}

export function CalendarsSection() {
  const accounts = useAll("calendar_account");
  const { lastSynced, status } = useSyncState();
  const phone = useIsPhone();
  return (
    <>
      <SectionHead
        title="Calendars"
        intro="Choose how each calendar syncs and which category it belongs to. A category’s events take its colour. You picked these during setup; change them any time."
        aside={
          <span className="quiet" style={{ fontSize: 14 }}>
            {status === "syncing" ? "Syncing…" : status === "offline" ? "Offline" : agoText(lastSynced)}
            &nbsp;·&nbsp;
            <button type="button" className="link-btn" style={{ color: "var(--text)", minHeight: 44 }} onClick={() => void refreshAll()}>Sync now</button>
          </span>
        }
      />

      <dl
        style={{
          margin: 0,
          display: "grid",
          gridTemplateColumns: phone ? "repeat(2, minmax(0, 1fr))" : "repeat(4, minmax(0, 1fr))",
          gap: 16,
          padding: "18px 0",
          borderTop: "1px solid var(--rule)",
          borderBottom: "1px solid var(--rule)",
        }}
      >
        {SYNC_MODES.map((m) => (
          <div key={m.value}>
            <dt style={{ fontSize: 15, fontWeight: 500 }}>{m.label}</dt>
            <dd className="quiet" style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.4 }}>{m.note}</dd>
          </div>
        ))}
      </dl>

      {accounts.length ? <CalendarList showDisconnect /> : <Notice>No Google account connected yet. Hours works without one; connect one to see your events next to your tasks.</Notice>}

      <HiddenMeetings />

      <ConnectGoogleButton label={accounts.length ? "Connect another Google account" : "Connect a Google account"} />
      <p className="quiet" style={{ margin: 0, fontSize: 13, maxWidth: "70ch", lineHeight: 1.45 }}>
        Only Two-way and To Google calendars can be a default calendar, because Hours needs to write to them. Moving a meeting you don’t own is never possible from Hours.
        The switch beside each calendar shows or hides its events in Hours.
      </p>
    </>
  );
}

/**
 * Meeting series and titles hidden from Hours (usually when a project finished). They still exist in
 * Google; "Show again" brings them back to Today, Week and time counting.
 */
function HiddenMeetings() {
  const s = useSettings();
  const events = useAll("event");
  const calendars = useAll("calendar");
  const series = s.hidden_series ?? [];
  const titles = s.hidden_titles ?? [];
  if (!series.length && !titles.length) return null;
  const seriesTitle = (id: string) => events.find((e) => e.recurring_event_id === id)?.title || "A repeating meeting";
  const calName = (id: string) => calendars.find((c) => c.id === id)?.name;
  const rows = [
    ...series.map((id) => ({ key: `s:${id}`, title: seriesTitle(id), meta: "Every meeting in the series", show: () => saveSettings({ hidden_series: series.filter((x) => x !== id) }) })),
    ...titles.map((t, i) => ({
      key: `t:${t.calendar}:${t.title}`,
      title: t.title,
      meta: [`Every meeting with this name`, calName(t.calendar)].filter(Boolean).join(" · "),
      show: () => saveSettings({ hidden_titles: titles.filter((_, j) => j !== i) }),
    })),
  ];
  return (
    <section aria-label="Hidden from Hours" style={{ display: "flex", flexDirection: "column" }}>
      <p className="label" style={{ paddingBottom: 6 }}>Hidden from Hours</p>
      <p className="quiet" style={{ margin: "0 0 8px", fontSize: 14, lineHeight: 1.45 }}>These meetings don’t show or count in Hours. They are unchanged in Google.</p>
      {rows.map((r) => (
        <div key={r.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 52, borderTop: "1px solid var(--rule)" }}>
          <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span style={{ fontSize: 16, overflowWrap: "anywhere" }}>{r.title}</span>
            <span className="quiet" style={{ fontSize: 12 }}>{r.meta}</span>
          </span>
          <button type="button" className="btn" onClick={r.show}>Show again</button>
        </div>
      ))}
    </section>
  );
}

/** Confirm step for disconnecting a Google account. Tasks are kept; its calendars leave Hours. */
function DisconnectPanel({ accountId, email, onDone }: { accountId: string; email: string; onDone: () => void }) {
  const [removeEvents, setRemoveEvents] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await disconnectGoogle(accountId, removeEvents);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t disconnect the account.");
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={`Disconnect ${email}`} style={{ display: "flex", flexDirection: "column", gap: 12, padding: "16px 0", borderTop: "1px solid var(--rule)" }}>
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
        Hours will stop syncing with {email}, remove its calendars and events from Hours, and give up its access to your Google account. Your tasks stay in Hours; tasks that were on these calendars stay where they are.
      </p>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, minHeight: 44, cursor: "pointer" }}>
        <input type="checkbox" checked={removeEvents} onChange={(e) => setRemoveEvents(e.target.checked)} style={{ width: 18, height: 18 }} />
        Also delete the events Hours added to these calendars in Google
      </label>
      {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void go()}>{busy ? "Disconnecting…" : `Disconnect ${email}`}</button>
        <button type="button" className="btn" disabled={busy} onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
