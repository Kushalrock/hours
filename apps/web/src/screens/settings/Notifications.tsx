// Settings › Notifications: quiet hours, optional summaries and the Close the day prompt.

import { Group, RadioPills, Row, SectionHead, Toggle, saveSettings, useSettings } from "./parts.tsx";

export function NotificationsSection() {
  const s = useSettings();
  const q = s.quiet_hours;
  return (
    <>
      <SectionHead title="Notifications" intro="Reminders are scheduled on each device. Quiet hours silence everything, everywhere." />

      <Group label="Quiet hours">
        <Row
          title="Quiet hours"
          hint="No reminders, summaries or prompts during these hours"
          last={!q}
          extra={
            q && (
              <div style={{ gridColumn: "1 / -1", display: "flex", gap: 16, flexWrap: "wrap" }}>
                <label className="field" style={{ width: 150 }}>
                  <span>From</span>
                  <input className="input" type="time" value={q.start} onChange={(e) => e.target.value && saveSettings({ quiet_hours: { ...q, start: e.target.value } })} />
                </label>
                <label className="field" style={{ width: 150 }}>
                  <span>Until</span>
                  <input className="input" type="time" value={q.end} onChange={(e) => e.target.value && saveSettings({ quiet_hours: { ...q, end: e.target.value } })} />
                </label>
              </div>
            )
          }
        >
          <Toggle label="Quiet hours" checked={!!q} onChange={(v) => saveSettings({ quiet_hours: v ? { start: "22:00", end: "07:00" } : null })} />
        </Row>
      </Group>

      <Group label="Summaries">
        <Row title="Morning" hint="Your day, in a sentence, when you start">
          <Toggle label="Morning summary" checked={s.summaries.morning} onChange={(v) => saveSettings({ summaries: { ...s.summaries, morning: v } })} />
        </Row>
        <Row title="Evening" hint="A short wrap-up that leads into Close the day">
          <Toggle label="Evening summary" checked={s.summaries.evening} onChange={(v) => saveSettings({ summaries: { ...s.summaries, evening: v } })} />
        </Row>
        <Row title="Sunday review" hint="A nudge to look back at the week" last>
          <Toggle label="Sunday review nudge" checked={s.summaries.sunday_review} onChange={(v) => saveSettings({ summaries: { ...s.summaries, sunday_review: v } })} />
        </Row>
      </Group>

      <Group label="Close the day">
        <Row title="Ask me to close the day" hint="A one-minute evening check of what really happened" last>
          <RadioPills
            label="Close the day prompt"
            value={s.close_day_prompt}
            options={[
              { value: "every_evening", label: "Every evening" },
              { value: "when_off", label: "When the day looks off" },
              { value: "never", label: "Never" },
            ]}
            onChange={(v) => saveSettings({ close_day_prompt: v })}
          />
        </Row>
      </Group>
    </>
  );
}
