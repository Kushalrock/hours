// Page frame: main navigation, category filter and settings. Study adds a double rule under the header.

import { useRef, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAll } from "../data/store.ts";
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
  const nav = phone ? NAV.filter((n) => ["/", "/week", "/projects", "/habits", "/inbox"].includes(n.href)) : NAV;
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

/** Click filters; right-click or long-press opens the category's detail page. */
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
    </>
  );
}
