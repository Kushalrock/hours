// Settings › Ambient display: per-device preferences for the always-on screen (desktop second
// monitor or a docked tablet). Stored on this device only; never synced.

import { Link } from "wouter";
import { useAmbientPrefs, type AmbientPrefs, type DimMode } from "../../data/ambient.ts";
import { isNativeShell } from "../../data/api.ts";
import { Group, RadioPills, Row, SectionHead, Toggle, useSettings } from "./parts.tsx";

const ELEMENTS: { key: keyof AmbientPrefs["elements"]; title: string; hint: string }[] = [
  { key: "sentence", title: "The day as a sentence", hint: "The large line at the top" },
  { key: "dayLine", title: "Day line", hint: "Today’s blocks from morning to night" },
  { key: "next", title: "What’s next", hint: "The next task or event, with its time" },
  { key: "habits", title: "Habits", hint: "Dots you can tap to log" },
  { key: "reminders", title: "Reminders", hint: "Quiet lines with an action, never a pop-up" },
  { key: "addBar", title: "Add bar", hint: "Capture a task without leaving ambient mode" },
];

export function AmbientDisplaySection() {
  const { prefs, set } = useAmbientPrefs();
  const s = useSettings();
  const dim = prefs.dimSchedule;
  const android = isNativeShell() && /Android/.test(navigator.userAgent);

  return (
    <>
      <SectionHead
        title="Ambient display"
        intro="Hours as an always-on screen for a second monitor or a docked tablet. These choices apply to this device only."
        aside={<Link href="/ambient" className="btn primary">Open ambient mode</Link>}
      />

      <Group label="Starting">
        <Row
          title="Start when charging"
          hint={android ? "Shows Hours as the screen saver while this tablet is docked or charging" : "Android tablets only. Shows Hours as the screen saver while docked or charging"}
        >
          <Toggle label="Start when charging" checked={prefs.startOnCharge} disabled={!android} onChange={(v) => set({ startOnCharge: v })} />
        </Row>
        <Row title="Start on launch" hint="Open straight into ambient mode, for a device used only as an Hours display" last>
          <Toggle label="Start on launch" checked={prefs.startOnLaunch} onChange={(v) => set({ startOnLaunch: v })} />
        </Row>
      </Group>

      <Group label="At night">
        <Row
          title="Night dimming"
          hint="Lowers brightness and switches to a dark theme inside ambient mode"
          last={dim.mode === "off"}
          extra={
            dim.mode === "schedule" && (
              <div style={{ gridColumn: "1 / -1", display: "flex", gap: 16, flexWrap: "wrap" }}>
                <label className="field" style={{ width: 150 }}>
                  <span>From</span>
                  <input className="input" type="time" value={dim.start} onChange={(e) => e.target.value && set({ dimSchedule: { start: e.target.value } })} />
                </label>
                <label className="field" style={{ width: 150 }}>
                  <span>Until</span>
                  <input className="input" type="time" value={dim.end} onChange={(e) => e.target.value && set({ dimSchedule: { end: e.target.value } })} />
                </label>
              </div>
            )
          }
        >
          <RadioPills<DimMode>
            label="Night dimming"
            value={dim.mode}
            options={[
              { value: "off", label: "Off" },
              { value: "schedule", label: "Set times" },
              { value: "sunset", label: "At sunset" },
            ]}
            onChange={(v) => set({ dimSchedule: { mode: v } })}
          />
        </Row>
        {dim.mode !== "off" && (
          <>
            <Row title="Theme while dimmed" hint="Only inside ambient mode; the device theme stays as it is">
              <RadioPills<"ink" | "study">
                label="Theme while dimmed"
                value={dim.theme}
                options={[
                  { value: "ink", label: "Ink" },
                  { value: "study", label: "Study" },
                ]}
                onChange={(v) => set({ dimSchedule: { theme: v } })}
              />
            </Row>
            <Row title="Brightness while dimmed" hint={`${Math.round(dim.brightness * 100)} percent`} last>
              <input
                type="range"
                aria-label="Brightness while dimmed"
                min={10}
                max={100}
                step={5}
                value={Math.round(dim.brightness * 100)}
                onChange={(e) => set({ dimSchedule: { brightness: Number(e.target.value) / 100 } })}
                style={{ width: "100%", maxWidth: 280, minHeight: 44, accentColor: "var(--text)" }}
              />
            </Row>
          </>
        )}
      </Group>

      <Group label="Quiet">
        <Row
          title="Almost off during quiet hours"
          hint={
            s.quiet_hours ? (
              `Only the time and the next item, ${s.quiet_hours.start}–${s.quiet_hours.end}`
            ) : (
              <>Set quiet hours in <Link href="/settings/notifications" style={{ color: "var(--text)" }}>Notifications</Link> first</>
            )
          }
        >
          <Toggle label="Almost off during quiet hours" checked={prefs.almostOffInQuietHours} onChange={(v) => set({ almostOffInQuietHours: v })} />
        </Row>
        <Row title="Soft chime for reminders" hint="A gentle sound when a reminder line appears. Off by default" last>
          <Toggle label="Soft chime for reminders" checked={prefs.chime} onChange={(v) => set({ chime: v })} />
        </Row>
      </Group>

      <Group label="What to show">
        {ELEMENTS.map((e, i) => (
          <Row key={e.key} title={e.title} hint={e.hint} last={i === ELEMENTS.length - 1}>
            <Toggle label={`Show ${e.title.toLowerCase()}`} checked={prefs.elements[e.key]} onChange={(v) => set({ elements: { [e.key]: v } })} />
          </Row>
        ))}
      </Group>
    </>
  );
}
