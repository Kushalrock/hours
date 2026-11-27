// Settings › Categories: name, colour, default calendar, working hours and quiet weekends per category.

import { useState } from "react";
import { Link } from "wouter";
import { newCategory, type Category } from "@hours/shared";
import { IconChevronDown } from "../../components/icons.tsx";
import { useIsPhone } from "../../app/ui.tsx";
import { store, useAll } from "../../data/store.ts";
import { useTheme } from "../../theme/theme.tsx";
import { DayPicker } from "./NewTasks.tsx";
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
          <Row title="Archive" hint="Hides it everywhere. Its tasks and history are kept." last>
            <button type="button" className="btn" onClick={() => store.update("category", c.id, { archived: true })}>Archive</button>
          </Row>
        </div>
      )}
    </div>
  );
}

export function CategoriesSection() {
  const all = useAll("category");
  const cats = all.filter((c) => !c.archived).sort((a, b) => a.order - b.order);
  const archived = all.filter((c) => c.archived);
  const [name, setName] = useState("");

  const add = () => {
    const n = name.trim();
    if (!n) return;
    const used = new Set(all.map((c) => c.colour));
    store.create("category", newCategory({ name: n, colour: CATEGORY_COLOURS.find((x) => !used.has(x)) ?? "work", order: (cats.at(-1)?.order ?? 0) + 1 }));
    setName("");
  };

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
      {archived.length > 0 && (
        <Group label="Archived">
          {archived.map((c, i) => (
            <Row key={c.id} title={c.name} last={i === archived.length - 1}>
              <button type="button" className="btn" onClick={() => store.update("category", c.id, { archived: false })}>Restore</button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}
