// Settings › Categories: name, colour, default calendar, working hours and quiet weekends per category.
// Retiring one opens a guided page (?retire=<id>); retired ones are listed under "Retired" with Bring back.

import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { newCategory, toDateStr, type Category } from "@hours/shared";
import { IconChevronDown } from "../../components/icons.tsx";
import { useIsPhone } from "../../app/ui.tsx";
import { shortDate } from "../../data/projects.ts";
import { bringBackCategory, projectsRetiredWith } from "../../data/retire.ts";
import { store, useAll } from "../../data/store.ts";
import { useTheme } from "../../theme/theme.tsx";
import { DayPicker } from "./NewTasks.tsx";
import { RetireCategory } from "./RetireCategory.tsx";
import { CATEGORY_COLOURS, ColourPicker, Group, Row, SectionHead, Toggle, selectStyle, writable } from "./parts.tsx";

/** Default calendar select for a category: only its own calendars that Hours can write to. */
export function CategoryCalendarSelect({ category, label = "Default calendar" }: { category: Category; label?: string }) {
  const calendars = useAll("calendar").filter((c) => c.category === category.id && writable(c));
  const accounts = useAll("calendar_account");
  const name = (id: string) => {
    const c = calendars.find((x) => x.id === id)!;
    const a = accounts.find((x) => x.id === c.account);
    return accounts.length > 1 && a ? `${a.google_email} · ${c.name}` : c.name;
  };
  if (!calendars.length)
    return <span className="quiet" style={{ fontSize: 14 }}>None of its calendars is Two-way or To Google. <Link href="/settings/calendars" style={{ color: "var(--text)" }}>Calendars</Link></span>;
  return (
    <select
      aria-label={`${label} for ${category.name}`}
      className="input"
      style={selectStyle}
      value={category.default_calendar ?? ""}
      onChange={(e) => store.update("category", category.id, { default_calendar: e.target.value || null })}
    >
      <option value="">Your default calendar</option>
      {calendars.map((c) => <option key={c.id} value={c.id}>{name(c.id)}</option>)}
    </select>
  );
}

function CategoryRow({ c }: { c: Category }) {
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  const wh = c.working_hours;
  const owned = useAll("calendar").filter((k) => k.category === c.id).length;
  return (
    <div style={{ borderTop: "1px solid var(--rule)", padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, minHeight: 56 }}>
        <Link
          href={`/categories/${c.id}`}
          aria-label={`Open ${c.name}`}
          style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 12, padding: "8px 0", textDecoration: "none", minHeight: 44 }}
        >
          <span className="dot" style={{ width: 12, height: 12, background: colour(c.colour) }} />
          <span className={study ? "serif" : undefined} style={{ fontSize: 20, color: colour(c.colour), overflowWrap: "anywhere" }}>{c.name}</span>
          <span className="quiet" style={{ fontSize: 13, marginLeft: "auto", whiteSpace: phone ? "normal" : "nowrap", textAlign: "right" }}>
            {[owned ? (owned === 1 ? "1 calendar" : `${owned} calendars`) : null, wh ? `${wh.start}–${wh.end}` : null, c.quiet_weekends ? "quiet weekends" : null].filter(Boolean).join(" · ")}
          </span>
        </Link>
        <button type="button" className="icon-btn" aria-expanded={open} aria-label={`${open ? "Close quick settings for" : "Quick settings for"} ${c.name}`} onClick={() => setOpen(!open)}>
          <IconChevronDown style={{ transform: open ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      {open && (
        <div style={{ display: "flex", flexDirection: "column", paddingLeft: phone ? 0 : 24, paddingBottom: 10 }}>
          <Row title="Name">
            <input
              aria-label="Name"
              className="input"
              defaultValue={c.name}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== c.name) store.update("category", c.id, { name: v });
              }}
            />
          </Row>
          <Row title="Colour" hint="Shown on names, dots and the day line only">
            <ColourPicker label={`Colour for ${c.name}`} value={c.colour} onChange={(v) => store.update("category", c.id, { colour: v })} />
          </Row>
          <Row title="Default calendar" hint="One of this category’s own calendars. Timed tasks in it go here when they sync">
            <CategoryCalendarSelect category={c} />
          </Row>
          <Row
            title="Working hours"
            hint="The assistant plans this category only inside these hours"
            extra={
              wh && (
                <div style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: 16, alignItems: "flex-end" }}>
                  <div className="field">
                    <span>Days</span>
                    <DayPicker days={wh.days} label={`Working days for ${c.name}`} onChange={(days) => store.update("category", c.id, { working_hours: { ...wh, days } })} />
                  </div>
                  <label className="field" style={{ width: 130 }}>
                    <span>From</span>
                    <input className="input" type="time" value={wh.start} onChange={(e) => e.target.value && store.update("category", c.id, { working_hours: { ...wh, start: e.target.value } })} />
                  </label>
                  <label className="field" style={{ width: 130 }}>
                    <span>Until</span>
                    <input className="input" type="time" value={wh.end} onChange={(e) => e.target.value && store.update("category", c.id, { working_hours: { ...wh, end: e.target.value } })} />
                  </label>
                </div>
              )
            }
          >
            <Toggle
              label={`Working hours for ${c.name}`}
              checked={!!wh}
              onChange={(v) => store.update("category", c.id, { working_hours: v ? { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } : null })}
            />
          </Row>
          <Row title="Quiet on weekends" hint="Hidden from Today on Saturday and Sunday">
            <Toggle label={`Quiet weekends for ${c.name}`} checked={c.quiet_weekends} onChange={(v) => store.update("category", c.id, { quiet_weekends: v })} />
          </Row>
          <Row title="Retire" hint="A few questions about its projects, calendars and habits first. Its hours stay in Review." last>
            <Link href={`/settings/categories?retire=${c.id}`} className="btn" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none", color: "var(--text)" }}>
              Retire…
            </Link>
          </Row>
        </div>
      )}
    </div>
  );
}

export function CategoriesSection() {
  const all = useAll("category");
  const cats = all.filter((c) => !c.archived).sort((a, b) => a.order - b.order);
  const retired = all.filter((c) => c.archived).sort((a, b) => (b.retired_at ?? "").localeCompare(a.retired_at ?? "") || a.name.localeCompare(b.name));
  const [name, setName] = useState("");
  const search = useSearch();
  const [, navigate] = useLocation();
  const retireId = new URLSearchParams(search).get("retire");
  const retiring = retireId ? all.find((c) => c.id === retireId) : undefined;

  const add = () => {
    const n = name.trim();
    if (!n) return;
    const used = new Set(all.map((c) => c.colour));
    store.create("category", newCategory({ name: n, colour: CATEGORY_COLOURS.find((x) => !used.has(x)) ?? "work", order: (cats.at(-1)?.order ?? 0) + 1 }));
    setName("");
  };

  if (retiring) return <RetireCategory category={retiring} onDone={() => navigate("/settings/categories")} />;

  return (
    <>
      <SectionHead title="Categories" intro="Categories colour everything in Hours. Each can have its own calendar, working hours and quiet weekends." />
      <Group>
        <div style={{ display: "flex", flexDirection: "column", marginTop: -20 }}>
          {cats.map((c) => <CategoryRow key={c.id} c={c} />)}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
            style={{ display: "flex", gap: 10, padding: "14px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}
          >
            <input className="input" aria-label="New category name" placeholder="Add a category, like Side projects or Study" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn" disabled={!name.trim()}>Add</button>
          </form>
        </div>
      </Group>
      {retired.length > 0 && (
        <Group label="Retired" intro="Hidden from filters, pickers and Today. Their hours stay in Review.">
          {retired.map((c, i) => <RetiredRow key={c.id} c={c} last={i === retired.length - 1} />)}
        </Group>
      )}
    </>
  );
}

/** A retired category with Bring back. Offers to reopen the projects finished with it; calendars are not restored. */
function RetiredRow({ c, last }: { c: Category; last: boolean }) {
  const { colour } = useTheme();
  const [asking, setAsking] = useState(false);
  const [reopen, setReopen] = useState(true);
  useAll("project");
  const projects = projectsRetiredWith(c);
  const today = toDateStr(new Date());
  const when = c.retired_at ? `Retired ${shortDate(toDateStr(new Date(c.retired_at)), today)}` : "Retired";
  return (
    <div style={{ display: "flex", flexDirection: "column", borderBottom: last ? undefined : "1px solid var(--rule)" }}>
      <Row
        title={
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <span className="dot" style={{ background: colour(c.colour), opacity: 0.6 }} />
            <Link href={`/categories/${c.id}`} style={{ color: "var(--done)", textDecoration: "none" }}>{c.name}</Link>
          </span>
        }
        hint={when}
        last
      >
        <button type="button" className="btn" aria-expanded={asking} onClick={() => setAsking((a) => !a)}>Bring back</button>
      </Row>
      {asking && (
        <div role="group" aria-label={`Bring back ${c.name}`} style={{ display: "flex", flexDirection: "column", gap: 10, padding: "0 0 16px" }}>
          {projects.length > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 14, minHeight: 44, cursor: "pointer" }}>
              <input type="checkbox" checked={reopen} onChange={(e) => setReopen(e.target.checked)} style={{ width: 18, height: 18 }} />
              Also reopen {projects.length === 1 ? "the project" : `the ${projects.length} projects`} finished with it
            </label>
          )}
          <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
            Calendars and Google accounts are not restored. Turn syncing back on, or connect the account again, in Settings › Calendars.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="btn primary" onClick={() => bringBackCategory(c, reopen)}>Bring back {c.name}</button>
            <button type="button" className="btn" onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
