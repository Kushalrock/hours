// Settings: a side list of sections on desktop; on phones, the list first, then one section.
// Routes: /settings and /settings/:section.

import type { ComponentType } from "react";
import { Link, useParams } from "wouter";
import { AppShell } from "../components/AppShell.tsx";
import { IconChevronLeft, IconChevronRight } from "../components/icons.tsx";
import { useIsPhone } from "../app/ui.tsx";
import { useTheme } from "../theme/theme.tsx";
import { AccountSection } from "./settings/Account.tsx";
import { AmbientDisplaySection } from "./settings/AmbientDisplay.tsx";
import { AppearanceSection } from "./settings/Appearance.tsx";
import { AssistantSettings } from "./settings/Assistant.tsx";
import { CalendarsSection } from "./settings/Calendars.tsx";
import { CategoriesSection } from "./settings/Categories.tsx";
import { DataSection } from "./settings/Data.tsx";
import { NewTasksSection } from "./settings/NewTasks.tsx";
import { NotificationsSection } from "./settings/Notifications.tsx";
import { ServerSection } from "./settings/Server.tsx";

// `wide` sections are for desktop and tablet widths only and are hidden on phones (720px or less).
const SECTIONS: { id: string; label: string; component: ComponentType; wide?: boolean }[] = [
  { id: "account", label: "Account", component: AccountSection },
  { id: "calendars", label: "Calendars", component: CalendarsSection },
  { id: "categories", label: "Categories", component: CategoriesSection },
  { id: "new-tasks", label: "New tasks", component: NewTasksSection },
  { id: "assistant", label: "Assistant", component: AssistantSettings },
  { id: "notifications", label: "Notifications", component: NotificationsSection },
  { id: "appearance", label: "Appearance", component: AppearanceSection },
  { id: "ambient", label: "Ambient display", component: AmbientDisplaySection, wide: true },
  { id: "data", label: "Data", component: DataSection },
  { id: "server", label: "Server", component: ServerSection },
];

function SideNav({ current }: { current: string }) {
  const sections = SECTIONS;
  return (
    <nav aria-label="Settings" style={{ flex: "1 1 220px", maxWidth: 260, display: "flex", flexDirection: "column", gap: 2 }}>
      <span className="serif" style={{ fontSize: 30, fontWeight: 300, letterSpacing: "-0.02em", paddingBottom: 18 }}>Settings</span>
      {sections.map((s) => {
        const on = s.id === current;
        return (
          <Link
            key={s.id}
            href={`/settings/${s.id}`}
            aria-current={on ? "page" : undefined}
            style={{
              textDecoration: "none",
              fontSize: 16,
              minHeight: 44,
              display: "flex",
              alignItems: "center",
              color: on ? "var(--text)" : "var(--quiet)",
              fontWeight: on ? 500 : 400,
              padding: on ? "0 0 0 14px" : 0,
              borderLeft: on ? "1.5px solid var(--accent-rule)" : "1.5px solid transparent",
            }}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}

function PhoneList() {
  const { study } = useTheme();
  const sections = SECTIONS.filter((s) => !s.wide);
  return (
    <nav aria-label="Settings" style={{ display: "flex", flexDirection: "column" }}>
      <h1 className="serif" style={{ margin: "0 0 12px", fontSize: 34, fontWeight: 300, letterSpacing: "-0.02em" }}>Settings</h1>
      {sections.map((s, i) => (
        <Link
          key={s.id}
          href={`/settings/${s.id}`}
          style={{
            textDecoration: "none",
            minHeight: 56,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 18,
            borderTop: i === 0 && study ? "3px double var(--border)" : "1px solid var(--rule)",
            borderBottom: i === sections.length - 1 ? "1px solid var(--rule)" : undefined,
          }}
        >
          {s.label}
          <IconChevronRight className="quiet" />
        </Link>
      ))}
    </nav>
  );
}

export function SettingsScreen() {
  const params = useParams<{ section?: string }>();
  const phone = useIsPhone();
  const requested = SECTIONS.find((s) => s.id === params.section && !(phone && s.wide));

  if (phone && !requested) {
    return (
      <AppShell>
        <PhoneList />
      </AppShell>
    );
  }

  const section = requested ?? SECTIONS[0]!;
  const Section = section.component;

  return (
    <AppShell>
      <div style={{ display: "flex", flexWrap: "wrap", gap: phone ? 16 : "4rem", alignItems: "flex-start" }}>
        {phone ? (
          <Link href="/settings" className="quiet" style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, textDecoration: "none", fontSize: 15 }}>
            <IconChevronLeft size={18} />
            Settings
          </Link>
        ) : (
          <SideNav current={section.id} />
        )}
        <main style={{ flex: "999 1 600px", minWidth: 0, maxWidth: 900, display: "flex", flexDirection: "column", gap: "2rem" }}>
          <Section key={section.id} />
        </main>
      </div>
    </AppShell>
  );
}
