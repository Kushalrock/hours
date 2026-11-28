// Settings › Notifications: quiet hours, optional summaries and the daily review.

import { formatTime, reviewTimeOf, toTimeStr, zoneCity } from "@hours/shared";
import { FOREVER, pauseNotifications, resumeNotifications, tomorrowAt, usePausedUntil } from "../../data/devicePrefs.ts";
import { homeZone, setHomeZone, useZone } from "../../data/timezone.ts";
import { Group, RadioPills, Row, SectionHead, Toggle, saveSettings, useSettings } from "./parts.tsx";

/** "Paused until 4:30 pm", "Paused until tomorrow, 8 am", "Paused until you turn them back on". */
function pauseLabel(until: string): string {
  if (until === FOREVER) return "Paused on this device until you turn them back on";
  const d = new Date(until);
  const time = formatTime(toTimeStr(d), true);
  const sameDay = d.toDateString() === new Date().toDateString();
  return `Paused on this device until ${sameDay ? time : `${d.toLocaleDateString("en-GB", { weekday: "long" })}, ${time}`}`;
}

/** Per-device pause, so only one of your devices does the reminding. Stored on this device only. */
function ThisDevice() {
  const until = usePausedUntil();
  return (
    <Group label="This device">
      <Row
        title="Pause notifications on this device"
        hint={until ? pauseLabel(until) : "Use this on devices that shouldn’t remind you, so the same task doesn’t pop up on several at once. Other devices keep reminding you."}
        last
        extra={
          until ? undefined : (
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="pill" onClick={() => pauseNotifications({ minutes: 60 })}>For an hour</button>
              <button type="button" className="pill" onClick={() => pauseNotifications({ at: tomorrowAt(8) })}>Until tomorrow morning</button>
              <button type="button" className="pill" onClick={() => pauseNotifications("forever")}>Until I turn them back on</button>
            </div>
          )
        }
      >
        <Toggle label="Pause notifications on this device" checked={!!until} onChange={(v) => (v ? pauseNotifications("forever") : resumeNotifications())} />
      </Row>
    </Group>
  );
}

export function NotificationsSection() {
  const s = useSettings();
  const q = s.quiet_hours;
  return (
    <>
      <SectionHead title="Notifications" intro="Reminders are scheduled on each device. Quiet hours silence everything, everywhere." />

      <ThisDevice />
      <TimeZone />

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

      <Group label="Daily review">
        <Row
          title="Ask me to review the day"
          hint="One quiet notification, a one-minute look at what really happened. Skipped once the day is closed."
          last={s.close_day_prompt === "never"}
        >
          <RadioPills
            label="Daily review"
            value={s.close_day_prompt === "never" ? "never" : "every_evening"}
            options={[
              { value: "every_evening", label: "Every day" },
              { value: "never", label: "Never" },
            ]}
            onChange={(v) => saveSettings({ close_day_prompt: v })}
          />
        </Row>
        {s.close_day_prompt !== "never" && (
          <Row title="Daily review at" hint="Habits and slots later than this are not asked about">
            <input
              className="input"
              type="time"
              aria-label="Daily review at"
              style={{ width: 150 }}
              value={reviewTimeOf(s)}
              onChange={(e) => e.target.value && saveSettings({ review_time: e.target.value })}
            />
          </Row>
        )}
        {s.close_day_prompt !== "never" && (
          <Row
            title="When I correct a task’s time, move it on my calendar too"
            hint="Only for calendars Hours can write to (two-way or to Google). Meetings you were invited to never change; corrections to them stay in Hours."
            last
          >
            <Toggle
              label="Move corrected tasks on my calendar"
              checked={s.review_updates_calendar !== false}
              onChange={(v) => saveSettings({ review_updates_calendar: v })}
            />
          </Row>
        )}
      </Group>
    </>
  );
}

/** How Hours handles travel, and this device's home zone. */
function TimeZone() {
  const { zone, away } = useZone();
  return (
    <Group label="Time zone">
      <Row
        title={away ? `You’re in ${zoneCity(zone)} time` : `${zoneCity(zone)} time`}
        hint={
          away
            ? `This device’s home is ${zoneCity(homeZone())}. Meetings show in local time; tasks, habits and reminders keep their clock times (gym at 6 is 6 pm here). Tasks on your calendar move with you.`
            : "When you travel, meetings show in local time and tasks, habits and reminders keep their clock times, so meds at 9 means 9 am wherever you are."
        }
        last
      >
        {away && (
          <button type="button" className="pill" onClick={() => setHomeZone(zone)}>
            Make {zoneCity(zone)} home
          </button>
        )}
      </Row>
    </Group>
  );
}

