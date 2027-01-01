import { useEffect, useRef } from "react";
import { Route, Switch, useLocation } from "wouter";
import { useAuth } from "./auth.tsx";
import { TodayScreen } from "../screens/Today.tsx";
import { WeekScreen } from "../screens/Week.tsx";
import { InboxScreen } from "../screens/Inbox.tsx";
import { ProjectsScreen } from "../screens/Projects.tsx";
import { ProjectDetailScreen } from "../screens/ProjectDetail.tsx";
import { CategoryDetailScreen } from "../screens/CategoryDetail.tsx";
import { HabitsScreen } from "../screens/Habits.tsx";
import { HabitDetailScreen } from "../screens/HabitDetail.tsx";
import { ReviewScreen } from "../screens/Review.tsx";
import { CloseDayScreen } from "../screens/CloseDay.tsx";
import { AmbientScreen } from "../screens/Ambient.tsx";
import { ChatScreen } from "../screens/Chat.tsx";
import { SettingsScreen } from "../screens/Settings.tsx";
import { OnboardingScreen } from "../screens/Onboarding.tsx";
import { ChangePasswordScreen, SignInScreen } from "../screens/SignIn.tsx";
import { TaskPanel } from "../screens/TaskDetail.tsx";
import { MeetingSheet } from "../components/MeetingSheet.tsx";
import { CommandBar } from "../components/CommandBar.tsx";
import { ReminderHost } from "../components/ReminderHost.tsx";
import { DurationLogHost } from "../components/DurationLog.tsx";
import { BreatherHost } from "../components/BreatherSheet.tsx";
import { PullToSync } from "../components/PullToSync.tsx";
import { NativeHost } from "./NativeHost.tsx";
import { UpdateNotice } from "../components/UpdateNotice.tsx";
import { AssistantBubble } from "../components/AssistantBubble.tsx";
import { ErrorBoundary } from "../components/ErrorBoundary.tsx";
import { useNeedsOnboarding } from "../data/onboarding.ts";
import { ambientPrefs } from "../data/ambient.ts";

/** One-time redirects after sign-in: onboarding for a new account, ambient for a display-only device. */
function StartupRedirects() {
  const [loc, navigate] = useLocation();
  const needsOnboarding = useNeedsOnboarding();
  const launched = useRef(false);
  useEffect(() => {
    if (needsOnboarding && loc !== "/onboarding") navigate("/onboarding");
  }, [needsOnboarding, loc, navigate]);
  useEffect(() => {
    if (launched.current) return;
    launched.current = true;
    if (ambientPrefs().startOnLaunch && loc === "/") navigate("/ambient");
  }, [loc, navigate]);
  return null;
}

export function App() {
  const { status } = useAuth();
  const [loc] = useLocation();
  if (status === "signed_out") return <SignInScreen />;
  if (status === "must_change") return <ChangePasswordScreen />;
  if (status === "loading") return null;
  return (
    <ErrorBoundary resetKey={loc}>
      <Switch>
        <Route path="/" component={TodayScreen} />
        <Route path="/week" component={WeekScreen} />
        <Route path="/inbox" component={InboxScreen} />
        <Route path="/projects" component={ProjectsScreen} />
        <Route path="/projects/:id" component={ProjectDetailScreen} />
        <Route path="/categories/:id" component={CategoryDetailScreen} />
        <Route path="/habits" component={HabitsScreen} />
        <Route path="/habits/:id" component={HabitDetailScreen} />
        <Route path="/review" component={ReviewScreen} />
        <Route path="/close" component={CloseDayScreen} />
        <Route path="/ambient" component={AmbientScreen} />
        <Route path="/chat" component={ChatScreen} />
        <Route path="/settings" component={SettingsScreen} />
        <Route path="/settings/:section" component={SettingsScreen} />
        <Route path="/onboarding" component={OnboardingScreen} />
        <Route component={TodayScreen} />
      </Switch>
      <TaskPanel />
      <MeetingSheet />
      <CommandBar />
      <ReminderHost />
      <DurationLogHost />
      <BreatherHost />
      <PullToSync />
      <StartupRedirects />
      <NativeHost />
      <UpdateNotice />
      <AssistantBubble />
    </ErrorBoundary>
  );
}
