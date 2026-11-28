// Setup, in two kinds (see data/onboarding.ts for how the kind is chosen):
//
// - Account setup, for a brand-new account: welcome, connect Google, categories, assistant, then the
//   device steps, then done.
// - Device setup, for an existing account on a new device: theme, notifications on this device, home
//   time zone, ambient display (wider screens only), done. /onboarding?kind=device runs it again
//   from Settings.
//
// Every step can be skipped and "Skip setup" is always there. The step and kind are kept in
// sessionStorage, so setup picks up where it was after the Google sign-in round trip.

import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Mark } from "../components/Mark.tsx";
import { useAuth } from "../app/auth.tsx";
import { useIsPhone } from "../app/ui.tsx";
import { clearProgress, markOnboarded, readProgress, saveProgress, useOnboarding, type OnboardingKind } from "../data/onboarding.ts";
import { AssistantStep, CategoriesStep, GoogleStep, WelcomeStep } from "./onboarding/AccountSteps.tsx";
import { AmbientStep, AppearanceStep, NotificationsStep, TimeZoneStep } from "./onboarding/DeviceSteps.tsx";
import { Lead, Progress, Title, sectionStyle, type Step } from "./onboarding/parts.tsx";

/** The steps for a kind of setup. Ambient display is offered only above 720 px. */
function stepsFor(kind: OnboardingKind, wide: boolean): Step[] {
  const device: Step[] = ["appearance", "notifications", "timezone", ...(wide ? (["ambient"] as Step[]) : []), "done"];
  return kind === "account" ? ["welcome", "categories", "google", "assistant", ...device] : device;
}

export function OnboardingScreen() {
  const { session, firstSyncDone } = useAuth();
  const onboarding = useOnboarding();
  const search = useSearch();
  const [, navigate] = useLocation();
  const phone = useIsPhone();
  const userId = session?.userId ?? "";
  const forcedKind = new URLSearchParams(search).get("kind");
  const forcedDevice = forcedKind === "device";
  // Full setup on request (e.g. after the account's data was wiped): Settings › Appearance.
  const forcedAccount = forcedKind === "account";

  // Re-running device setup from Settings on a device that already finished setup.
  const [rerun] = useState(() => (forcedDevice || forcedAccount) && !onboarding.needed && firstSyncDone);

  // The kind is fixed once known, so connecting Google mid-setup doesn't turn it into device setup.
  const saved = userId ? readProgress(userId) : null;
  const decided: OnboardingKind | null = forcedAccount ? "account" : forcedDevice ? "device" : saved?.kind ?? onboarding.kind ?? (firstSyncDone ? "device" : null);
  const [fixed, setFixed] = useState<OnboardingKind | null>(decided);
  useEffect(() => {
    if (!fixed && decided) setFixed(decided);
  }, [fixed, decided]);
  const kind = fixed ?? decided;

  const [step, setStep] = useState<Step | null>(() => (saved && (!forcedDevice || saved.kind === "device") ? (saved.step as Step) : null));
  const order = kind ? stepsFor(kind, !phone) : [];
  // A step that no longer applies (ambient after the window narrowed) moves on to the end.
  const current: Step | undefined = step && order.includes(step) ? step : step === "ambient" ? "done" : order[0];

  useEffect(() => {
    if (userId && kind && current) saveProgress({ userId, kind, step: current });
  }, [userId, kind, current]);

  if (!kind || !current) return <div className="page" />;

  const go = (s: Step) => {
    setStep(s);
    window.scrollTo(0, 0);
  };
  const at = order.indexOf(current);
  const next = () => go(order[Math.min(order.length - 1, at + 1)]!);
  const back = at > 0 ? () => go(order[at - 1]!) : undefined;
  const finish = (to = rerun ? "/settings/appearance" : "/") => {
    if (userId) markOnboarded(userId, kind);
    clearProgress();
    navigate(to);
  };

  return (
    <div className="page" style={{ gap: phone ? "2rem" : "3rem" }}>
      <header style={{ display: "flex", flexWrap: "nowrap", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        {current === "welcome" || current === "done" ? <Mark size={36} /> : <Progress order={order} current={current} />}
        {current !== "done" && (
          <button type="button" className="link-btn" style={{ fontSize: 14, minHeight: 44, flex: "none" }} onClick={() => finish()}>
            Skip setup
          </button>
        )}
      </header>

      {current === "welcome" && <WelcomeStep next={next} />}
      {current === "google" && <GoogleStep back={back} next={next} />}
      {current === "categories" && <CategoriesStep back={back} next={next} />}
      {current === "assistant" && <AssistantStep back={back} next={next} />}
      {current === "appearance" && <AppearanceStep back={back} next={next} greeting={kind === "device"} />}
      {current === "notifications" && <NotificationsStep back={back} next={next} />}
      {current === "timezone" && <TimeZoneStep back={back} next={next} />}
      {current === "ambient" && <AmbientStep back={back} next={next} />}

      {current === "done" && (
        <main style={sectionStyle}>
          <Title>{kind === "account" ? "You’re set." : "This device is ready."}</Title>
          <Lead>
            {kind === "account"
              ? "Type a task in the add bar, like “call the dentist tomorrow at 4”. Everything else can wait until you need it."
              : "Everything else comes from your account, and these choices stay on this device. Change them any time in Settings."}
          </Lead>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
            <button type="button" className="btn primary big" style={{ padding: "0 28px" }} onClick={() => finish()}>
              {rerun ? "Back to Settings" : "Open Today"}
            </button>
            <button type="button" className="link-btn" style={{ textDecoration: "none", fontSize: 15, minHeight: 44 }} onClick={() => go(order[at - 1]!)}>
              Back
            </button>
          </div>
        </main>
      )}
    </div>
  );
}
