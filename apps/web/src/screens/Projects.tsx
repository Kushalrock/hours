// Projects: every active project grouped by category, with progress, open tasks, hours this week and due date.
// Create projects and categories here; "Arrange" turns rows into rename / reorder / move / archive controls.

import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { toDateStr, type Category, type Project } from "@hours/shared";
import { AppShell } from "../components/AppShell.tsx";
import { Progress } from "../components/OrgParts.tsx";
import { IconChevronDown } from "../components/icons.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { settings } from "../data/actions.ts";
import {
  archiveCategory, archiveProject, calendarLabel, cap, categoryCalendar, categorySyncs, createCategory, createProject,
  dueLabel, hoursLabel, moveProject, projectSummary, projectsIn, shortDate, sortedCategories, spell, updateProject,
  type ProjectSummary,
} from "../data/projects.ts";
import { useAll } from "../data/store.ts";
import { useTheme } from "../theme/theme.tsx";

type Form = null | "project" | "category";

export function ProjectsScreen() {
  const { now } = useUI();
  const { colour, study } = useTheme();
  const phone = useIsPhone();
  const day = toDateStr(now);
  // Subscribe to everything the summaries read.
  const projects = useAll("project");
  useAll("category");
  useAll("task");
  useAll("time_entry");
  useAll("calendar");
  useAll("settings");

  const [form, setForm] = useState<Form>(null);
  const [arrange, setArrange] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const cats = sortedCategories();
  const groups: { category: Category | null; summaries: ProjectSummary[] }[] = [
    ...cats.map((c) => ({ category: c, summaries: projectsIn(c.id).map((p) => projectSummary(p, day, now)) })),
    { category: null, summaries: projectsIn(null).map((p) => projectSummary(p, day, now)) },
  ];
  const all = groups.flatMap((g) => g.summaries);
  const archivedProjects = projects.filter((p) => p.archived);
  const archivedCats = sortedCategories(true).filter((c) => c.archived);

  // Headline: how many, which is busiest, which is due next. Calm wording, never "overdue".
  const busiest = [...all].sort((a, b) => b.weekMinutes - a.weekMinutes || b.open - a.open)[0];
  const busyCat = busiest?.project.category ? cats.find((c) => c.id === busiest.project.category) : undefined;
  const busyName = busiest && all.length > 1 && (busiest.weekMinutes > 0 || busiest.open > 0) ? busiest.project.name : null;
  const dueNext = all
    .filter((s) => s.project.due_date && s.project.due_date >= day && s.open > 0)
    .sort((a, b) => a.project.due_date!.localeCompare(b.project.due_date!))[0];
  const dueText = dueNext ? `${shortDate(dueNext.project.due_date!, day)}` : "";

  const headline: ReactNode = !all.length ? (
    "No projects yet. Start one for anything with more than a few steps."
  ) : (
    <>
      {cap(spell(all.length))} active {all.length === 1 ? "project" : "projects"}.
      {busyName && (
        <>
          {" "}The{" "}
          {study ? (
            <em style={{ color: colour(busyCat?.colour), fontWeight: 400 }}>{busyName}</em>
          ) : (
            <span style={{ color: colour(busyCat?.colour), fontWeight: 400 }}>{busyName}</span>
          )}{" "}
          is the busiest{dueNext ? "," : "."}
        </>
      )}
      {dueNext &&
        (busyName
          ? ` and ${dueNext.project.id === busiest?.project.id ? "it" : dueNext.project.name} is due next, on ${dueText}.`
          : ` ${dueNext.project.name} is due next, on ${dueText}.`)}
    </>
  );

  return (
    <AppShell>
      <main style={{ display: "flex", flexDirection: "column", gap: phone ? 24 : "2.5rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: phone ? 16 : "1.5rem" }}>
          <h1
            className="serif"
            style={{
              margin: 0,
              flex: "1 1 520px",
              fontSize: phone ? 32 : study ? "clamp(2.75rem, 4.6vw, 3.75rem)" : "clamp(2.5rem, 4.2vw, 3.5rem)",
              fontWeight: 300,
              lineHeight: study ? 1.06 : 1.08,
              letterSpacing: study ? "-0.02em" : "-0.03em",
              maxWidth: "26ch",
            }}
          >
            {headline}
          </h1>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {all.length > 0 && (
              <button type="button" className="pill" aria-pressed={arrange} onClick={() => setArrange((a) => !a)} style={{ height: 40 }}>
                {arrange ? "Done arranging" : "Arrange"}
              </button>
            )}
            <button type="button" className="pill" aria-pressed={form === "category"} onClick={() => setForm(form === "category" ? null : "category")} style={{ height: 40 }}>
              New category
            </button>
            <button type="button" className="pill active" onClick={() => setForm(form === "project" ? null : "project")} style={{ height: 40 }}>
              New project
            </button>
          </div>
        </div>

        {form === "project" && <NewProjectForm categories={cats} onDone={() => setForm(null)} />}
        {form === "category" && <NewCategoryForm onDone={() => setForm(null)} />}

        {groups.map((g) => {
          if (!g.category && !g.summaries.length) return null;
          return <Group key={g.category?.id ?? "none"} category={g.category} summaries={g.summaries} arrange={arrange} day={day} categories={cats} />;
        })}

        {(archivedProjects.length > 0 || archivedCats.length > 0) && (
          <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <button
              type="button"
              className={study ? "serif" : undefined}
              onClick={() => setShowArchived((s) => !s)}
              aria-expanded={showArchived}
              style={{ alignSelf: "flex-start", border: "none", background: "transparent", padding: 0, minHeight: 44, color: "var(--quiet)", fontSize: 14, fontStyle: study ? "italic" : undefined, cursor: "pointer" }}
            >
              {[
                archivedProjects.length ? `${archivedProjects.length} archived ${archivedProjects.length === 1 ? "project" : "projects"}` : null,
                archivedCats.length ? `${archivedCats.length} archived ${archivedCats.length === 1 ? "category" : "categories"}` : null,
              ]
                .filter(Boolean)
                .join("  ·  ")}
              {showArchived ? "  ·  hide" : "  ·  show"}
            </button>
            {showArchived && (
              <div style={{ display: "flex", flexDirection: "column" }}>
                {archivedCats.map((c) => (
                  <ArchivedRow key={c.id} name={c.name} kind="Category" dot={colour(c.colour)} href={`/categories/${c.id}`} onRestore={() => archiveCategory(c.id, false)} />
                ))}
                {archivedProjects.map((p) => (
                  <ArchivedRow key={p.id} name={p.name} kind="Project" href={`/projects/${p.id}`} onRestore={() => archiveProject(p.id, false)} />
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </AppShell>
  );
}

function Group({ category, summaries, arrange, day, categories }: { category: Category | null; summaries: ProjectSummary[]; arrange: boolean; day: string; categories: Category[] }) {
  const { colour } = useTheme();
  const phone = useIsPhone();
  const syncs = categorySyncs(category ?? undefined);
  const cal = categoryCalendar(category ?? undefined);
  const calText = syncs ? `Syncs to ${calendarLabel(cal) ?? "your default calendar"}` : "Not synced";
  const name = category?.name ?? "No category";
  return (
    <section aria-label={name} style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "4px 16px", paddingBottom: 4 }}>
        {category ? (
          <Link href={`/categories/${category.id}`} className="label" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36, textDecoration: "none" }}>
            <span className="dot" style={{ background: colour(category.colour) }} />
            {name}
          </Link>
        ) : (
          <span className="label" style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
            <span className="dot" style={{ border: "1.5px solid var(--quiet)" }} />
            {name}
          </span>
        )}
        {!phone && <span style={{ fontSize: 13, color: "var(--quiet)" }}>{calText}</span>}
      </div>
      {summaries.map((s, i) =>
        arrange ? (
          <ArrangeRow key={s.project.id} project={s.project} first={i === 0} last={i === summaries.length - 1} categories={categories} />
        ) : (
          <ProjectRow key={s.project.id} summary={s} day={day} colour={category ? colour(category.colour) : "var(--quiet)"} />
        ),
      )}
      {!summaries.length && (
        <p className="quiet" style={{ margin: 0, padding: "14px 0", borderTop: "1px solid var(--rule)", fontSize: 14 }}>
          No projects yet.
        </p>
      )}
      <div style={{ borderTop: "1px solid var(--rule)" }} />
    </section>
  );
}

/** One project as a row. `showOpen` false drops the open-count column (Category detail layout). */
export function ProjectRow({ summary: s, day, colour, showOpen = true }: { summary: ProjectSummary; day: string; colour: string; showOpen?: boolean }) {
  const phone = useIsPhone();
  const { study } = useTheme();
  const p = s.project;
  const hours = s.weekMinutes > 0 ? `${hoursLabel(s.weekMinutes)} this week` : "None this week";
  if (phone) {
    return (
      <Link
        href={`/projects/${p.id}`}
        style={{ display: "flex", flexDirection: "column", gap: 8, padding: "14px 0", borderTop: "1px solid var(--rule)", textDecoration: "none", color: "var(--text)" }}
      >
        <span className="serif" style={{ fontSize: study ? 24 : 22, fontWeight: 300, letterSpacing: "-0.02em", overflowWrap: "anywhere" }}>{p.name}</span>
        <span style={{ fontSize: 13, color: "var(--quiet)" }}>
          {[showOpen ? `${s.open} open` : null, hours, dueLabel(p, day)].filter(Boolean).join("  ·  ")}
        </span>
        <Progress done={s.done} total={s.total} colour={colour} />
      </Link>
    );
  }
  return (
    <Link
      href={`/projects/${p.id}`}
      style={{
        display: "grid",
        gridTemplateColumns: showOpen ? "minmax(0, 1.4fr) minmax(0, 1fr) 110px 140px 120px" : "minmax(0, 1.3fr) minmax(0, 1fr) 130px 130px",
        gap: 24,
        alignItems: "center",
        padding: "16px 0",
        borderTop: "1px solid var(--rule)",
        textDecoration: "none",
        color: "var(--text)",
      }}
    >
      <span className="serif" style={{ fontSize: showOpen ? (study ? 30 : 28) : study ? 28 : 26, fontWeight: 300, letterSpacing: "-0.02em", overflowWrap: "anywhere" }}>{p.name}</span>
      <Progress done={s.done} total={s.total} colour={colour} />
      {showOpen && <span style={{ fontSize: 14 }}>{s.open} open</span>}
      <span style={{ fontSize: 14, color: showOpen ? "var(--quiet)" : "var(--text)" }}>{hours}</span>
      <span style={{ fontSize: 14, color: "var(--quiet)", textAlign: "right" }}>{dueLabel(p, day)}</span>
    </Link>
  );
}

function ArrangeRow({ project: p, first, last, categories }: { project: Project; first: boolean; last: boolean; categories: Category[] }) {
  const [name, setName] = useState(p.name);
  const phone = useIsPhone();
  const save = () => {
    const n = name.trim();
    if (n && n !== p.name) updateProject(p.id, { name: n });
    else setName(p.name);
  };
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "10px 0", borderTop: "1px solid var(--rule)" }}>
      <input
        className="input"
        aria-label="Project name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        style={{ flex: "1 1 220px", fontSize: 17 }}
      />
      <select
        className="input"
        aria-label={`Category of ${p.name}`}
        value={p.category ?? ""}
        onChange={(e) => updateProject(p.id, { category: e.target.value || null })}
        style={{ flex: phone ? "1 1 140px" : "0 0 170px", width: "auto" }}
      >
        <option value="">No category</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </select>
      <button type="button" className="icon-btn" aria-label={`Move ${p.name} up`} disabled={first} onClick={() => moveProject(p, -1)} style={{ opacity: first ? 0.35 : 1 }}>
        <IconChevronDown style={{ transform: "rotate(180deg)" }} />
      </button>
      <button type="button" className="icon-btn" aria-label={`Move ${p.name} down`} disabled={last} onClick={() => moveProject(p, 1)} style={{ opacity: last ? 0.35 : 1 }}>
        <IconChevronDown />
      </button>
      <button type="button" className="pill" onClick={() => archiveProject(p.id)} style={{ height: 40 }}>
        Archive
      </button>
    </div>
  );
}

function ArchivedRow({ name, kind, dot, href, onRestore }: { name: string; kind: string; dot?: string; href?: string; onRestore: () => void }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 48, borderTop: "1px solid var(--rule)" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--done)", minWidth: 0 }}>
        {dot && <span className="dot" style={{ background: dot }} />}
        {href ? (
          <Link href={href} style={{ color: "inherit", textDecoration: "none", fontSize: 17 }}>{name}</Link>
        ) : (
          <span style={{ fontSize: 17 }}>{name}</span>
        )}
        <span style={{ fontSize: 12, color: "var(--quiet)" }}>{kind}</span>
      </span>
      <button type="button" className="pill" onClick={onRestore} style={{ height: 36 }}>Restore</button>
    </div>
  );
}

/** Inline "new project" form. With `fixedCategory` the category picker is hidden. */
export function NewProjectForm({ categories, fixedCategory, onDone }: { categories: Category[]; fixedCategory?: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [cat, setCat] = useState<string>(fixedCategory ?? settings().default_category ?? categories[0]?.id ?? "");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        createProject(name, cat || null);
        setName("");
        onDone();
      }}
      style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "14px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}
    >
      <input
        className="input"
        autoFocus
        aria-label="New project name"
        placeholder="Project name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onDone()}
        style={{ flex: "1 1 260px", width: "auto" }}
      />
      {!fixedCategory && (
        <select className="input" aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)} style={{ flex: "0 1 200px", width: "auto" }}>
          <option value="">No category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      )}
      <button type="submit" className="btn primary" disabled={!name.trim()}>Create</button>
      <button type="button" className="btn" onClick={onDone}>Cancel</button>
    </form>
  );
}

function NewCategoryForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        createCategory(name);
        onDone();
      }}
      style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "14px 0", borderTop: "1px solid var(--rule)", borderBottom: "1px solid var(--rule)" }}
    >
      <input
        className="input"
        autoFocus
        aria-label="New category name"
        placeholder="Category name, like Studio or Family"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onDone()}
        style={{ flex: "1 1 260px", width: "auto" }}
      />
      <button type="submit" className="btn primary" disabled={!name.trim()}>Create</button>
      <button type="button" className="btn" onClick={onDone}>Cancel</button>
    </form>
  );
}
