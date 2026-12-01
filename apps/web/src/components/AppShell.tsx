// Page frame: main navigation, category filter and settings. Study adds a double rule under the header.

import { useRef, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { isFinished } from "@hours/shared";
import { useAll } from "../data/store.ts";
import { filterProject, projectFilter } from "../data/filter.ts";
import { useTheme } from "../theme/theme.tsx";
import { useIsPhone, useUI } from "../app/ui.tsx";
import { IconSettings } from "./icons.tsx";

const NAV = [
  { href: "/", label: "Today" },
  { href: "/week", label: "Week" },
  { href: "/inbox", label: "Inbox" },
  { href: "/projects", label: "Projects" },
  { href: "/habits", label: "Habits" },
  { href: "/review", label: "Review" },
];

export function AppShell({ children, filter = false, footer }: { children: ReactNode; filter?: boolean; footer?: ReactNode }) {
  const [loc] = useLocation();
  const phone = useIsPhone();
  // Phones show every section; the nav scrolls sideways when it doesn't fit.
  const nav = NAV;
  void phone;
  return (
    <div className="page">
      <header className="topbar">
        <nav aria-label="Main" className="nav">
          {nav.map((n) => {
            const active = n.href === "/" ? loc === "/" : loc.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={active ? "page" : undefined}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="topbar-tools">
          {filter && <CategoryFilter />}
          <Link href="/settings" className="icon-btn" aria-label="Settings">
            <IconSettings />
          </Link>
        </div>
      </header>
      {children}
      {footer}
    </div>
  );
}

/** Click filters; right-click or long-press opens the category's detail page. A project can be picked too. */
export function CategoryFilter() {
  const { filter, setFilter } = useUI();
  const [, navigate] = useLocation();
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);
  const startPress = (id: string) => {
    longPressed.current = false;
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      navigate(`/categories/${id}`);
    }, 550);
  };
  const endPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  const { colour } = useTheme();
  const cats = useAll("category")
    .filter((c) => !c.archived)
    .sort((a, b) => a.order - b.order);
  const projects = useAll("project")
    .filter((p) => !isFinished(p))
    .sort((a, b) => a.name.localeCompare(b.name));
  const project = filterProject(filter);
  const groups = [
    ...cats.map((c) => ({ id: c.id, name: c.name, items: projects.filter((p) => p.category === c.id) })),
    { id: "none", name: "No category", items: projects.filter((p) => !p.category || !cats.some((c) => c.id === p.category)) },
  ].filter((g) => g.items.length > 0);
  return (
    <>
      <button type="button" className="pill" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
        All
      </button>
      {cats.map((c) => (
        <button
          key={c.id}
          type="button"
          className="pill"
          aria-pressed={filter === c.id}
          title={`Show only ${c.name}. Right-click or hold to open.`}
          onClick={() => {
            if (longPressed.current) return;
            setFilter(filter === c.id ? "all" : c.id);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            navigate(`/categories/${c.id}`);
          }}
          onPointerDown={(e) => e.pointerType !== "mouse" && startPress(c.id)}
          onPointerUp={endPress}
          onPointerLeave={endPress}
          onPointerCancel={endPress}
        >
          <span className="dot" style={{ background: colour(c.colour) }} />
          {c.name}
        </button>
      ))}
      {projects.length > 0 && (
        <select
          className="pill"
          aria-label="Show only a project"
          aria-pressed={project != null}
          value={project ?? ""}
          onChange={(e) => setFilter(e.target.value ? projectFilter(e.target.value) : "all")}
          style={{ maxWidth: 180, cursor: "pointer", appearance: "auto" }}
        >
          <option value="">Project…</option>
          {groups.map((g) => (
            <optgroup key={g.id} label={g.name}>
              {g.items.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
    </>
  );
}

/** One select for everything the filter can be: all, a category or a project. For phones, where the pills don't fit. */
export function FilterSelect({ style }: { style?: CSSProperties }) {
  const { filter, setFilter } = useUI();
  const cats = useAll("category")
    .filter((c) => !c.archived)
    .sort((a, b) => a.order - b.order);
  const projects = useAll("project")
    .filter((p) => !isFinished(p))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <select
      className="input"
      aria-label="Show"
      value={filter}
      onChange={(e) => setFilter(e.target.value)}
      style={{ height: 40, minWidth: 0, flex: "1 1 auto", ...style }}
    >
      <option value="all">Everything</option>
      <optgroup label="Categories">
        {cats.map((c) => (
          <option key={c.id} value={c.id}>{c.name}</option>
        ))}
      </optgroup>
      {projects.length > 0 && (
        <optgroup label="Projects">
          {projects.map((p) => (
            <option key={p.id} value={projectFilter(p.id)}>{p.name}</option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
