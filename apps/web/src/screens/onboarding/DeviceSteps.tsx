// Device setup steps: choices that belong to this device only and are never synced. Shown on their
// own when an existing account signs in on a new device, and at the end of account setup.
// Theme, notifications on this device, home time zone, and (wider screens only) ambient display.

import { useMemo, useState } from "react";
import { zoneCity } from "@hours/shared";
import { useAuth } from "../../app/auth.tsx";
import { useAmbientPrefs } from "../../data/ambient.ts";
import { isNativeShell } from "../../data/api.ts";
import { pauseNotifications, resumeNotifications, usePausedUntil } from "../../data/devicePrefs.ts";
import { markPermissionAsked, notificationPermission, requestNotificationPermission, type NotifyPermission } from "../../data/reminders.ts";
import { homeZone, setHomeZone, useZone } from "../../data/timezone.ts";
import { requestNotificationPermission as requestNativePermission } from "../../native/bridge.ts";
import { ThemePicker } from "../settings/Appearance.tsx";
import { Group, RadioPills, Row, Toggle, selectStyle } from "../settings/parts.tsx";
import { Footer, StepHead, sectionStyle, type StepProps } from "./parts.tsx";

/** First device step. For device setup it is also the greeting, so it names who is signed in. */
export function AppearanceStep({ back, next, greeting }: StepProps & { greeting?: boolean }) {
  const { session } = useAuth();
  return (
    <main style={sectionStyle}>
      <StepHead title={greeting ? "Make this device yours." : "How this device looks."}>
        {greeting
          ? `Welcome back${session?.email ? `, ${session.email}` : ""}. Your tasks, habits and calendars are already here. These few choices are for this device only, so each phone, computer and browser can keep its own.`
          : "Each phone, computer and browser keeps its own theme, so the office screen can stay light while your phone goes dark."}
      </StepHead>
      <ThemePicker />
      <Footer onBack={back} onNext={next} skip={next} />
    </main>
  );
}

const PERMISSION_NOTE: Record<NotifyPermission, string> = {
  granted: "Notifications are allowed on this device.",
  denied: "Notifications are blocked for Hours in this device’s settings. Reminders still appear inside Hours while it is open.",
  default: "Hours asks once. You can change this later in this device’s settings.",
  unsupported: "This browser can’t show system notifications. Reminders still appear inside Hours while it is open.",
};

export function NotificationsStep({ back, next }: StepProps) {
  const native = isNativeShell();
  // Native shells answer only when asked, so their state starts as "not asked yet".
  const [permission, setPermission] = useState<NotifyPermission>(() => (native ? "default" : notificationPermission()));
  const [asking, setAsking] = useState(false);
  const paused = usePausedUntil();

  const allow = async () => {
    setAsking(true);
    try {
      if (native) {
        markPermissionAsked();
        setPermission((await requestNativePermission()) ? "granted" : "denied");
      } else {
        setPermission(await requestNotificationPermission());
      }
    } catch {
      setPermission("denied");
    } finally {
      setAsking(false);
    }
  };

  return (
    <main style={sectionStyle}>
      <StepHead title="Should this device remind you?">
        Reminders are planned on each device. If you use Hours on several, let one or two do the reminding so the same task doesn’t pop up everywhere at once.
      </StepHead>
      <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
        <Group label="System notifications">
          <Row title="Allow notifications" hint={PERMISSION_NOTE[permission]} last>
            {permission === "default" && (
              <button type="button" className="btn" disabled={asking} onClick={() => void allow()}>
                {asking ? "Asking…" : "Allow notifications"}
              </button>
            )}
          </Row>
        </Group>
        <Group label="This device">
          <Row
            title="Reminders on this device"
            hint={paused ? "This device stays quiet. Your other devices keep reminding you." : "This device reminds you of tasks, habits and the end of the day."}
            last
          >
            <RadioPills<"remind" | "quiet">
              label="Reminders on this device"
              value={paused ? "quiet" : "remind"}
              options={[
                { value: "remind", label: "Remind me here" },
                { value: "quiet", label: "Stay quiet here" },
              ]}
              onChange={(v) => (v === "quiet" ? pauseNotifications("forever") : resumeNotifications())}
            />
          </Row>
        </Group>
        <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          You can also pause for an hour or until tomorrow in Settings › Notifications.
        </p>
      </div>
      <Footer onBack={back} onNext={next} skip={next} />
    </main>
  );
}

/** Every zone the browser knows, for "home is somewhere else". */
function allZones(): string[] {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [];
  }
}

export function TimeZoneStep({ back, next }: StepProps) {
  const { zone, away } = useZone();
  const home = homeZone();
  const zones = useMemo(allZones, []);
  return (
    <main style={sectionStyle}>
      <StepHead title="Where this device lives.">
        When you travel, meetings show in local time while tasks, habits and reminders keep their clock times, so meds at 9 means 9 am wherever you are.
        Hours remembers a home zone for each device to tell when you are away.
      </StepHead>
      <Group label="Home time zone">
        <Row
          title={`${zoneCity(home)} time`}
          hint={away ? `This device is in ${zoneCity(zone)} time right now (${zone}).` : `Found on this device: ${zone}`}
          last={!zones.length}
        >
          {away && (
            <button type="button" className="pill" style={{ height: 44 }} onClick={() => setHomeZone(zone)}>
              Make {zoneCity(zone)} home
            </button>
          )}
        </Row>
        {zones.length > 0 && (
          <Row title="Home is somewhere else" hint="Pick the zone this device usually lives in" last>
            <select
              aria-label="Home time zone"
              className="input"
              style={{ ...selectStyle, width: "100%", maxWidth: 320, height: 44 }}
              value={zones.includes(home) ? home : ""}
              onChange={(e) => e.target.value && setHomeZone(e.target.value)}
            >
              {!zones.includes(home) && <option value="">{home}</option>}
              {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
            </select>
          </Row>
        )}
      </Group>
      <Footer onBack={back} onNext={next} skip={next} />
    </main>
  );
}

/** Only offered at widths over 720 px, where ambient display is available. */
export function AmbientStep({ back, next }: StepProps) {
  const { prefs, set } = useAmbientPrefs();
  const android = isNativeShell() && /Android/.test(navigator.userAgent);
  return (
    <main style={sectionStyle}>
      <StepHead title="An always-on screen, if you like.">
        Ambient display shows your day as a quiet, always-on screen, for a second monitor or a docked tablet. Most devices can leave this off.
      </StepHead>
      <Group label="Starting">
        <Row title="Start on launch" hint="Open straight into ambient mode, for a device used only as an Hours display" last={!android}>
          <Toggle label="Start on launch" checked={prefs.startOnLaunch} onChange={(v) => set({ startOnLaunch: v })} />
        </Row>
        {android && (
          <Row title="Start when charging" hint="Shows Hours as the screen saver while this tablet is docked or charging" last>
            <Toggle label="Start when charging" checked={prefs.startOnCharge} onChange={(v) => set({ startOnCharge: v })} />
          </Row>
        )}
      </Group>
      <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
        Night dimming and what the screen shows are in Settings › Ambient display.
      </p>
      <Footer onBack={back} onNext={next} skip={next} />
    </main>
  );
}
