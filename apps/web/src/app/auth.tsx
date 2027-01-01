// Session state: signed out, must change starting password, or ready (local store open and syncing).

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, deviceName, loadSession, platform, saveSession, type SessionInfo } from "../data/api.ts";
import { store } from "../data/store.ts";
import { sync } from "../data/sync.ts";
import { ensureSetup } from "../data/actions.ts";
import { setBackgroundSession } from "../native/bridge.ts";

type Status = "loading" | "signed_out" | "must_change" | "ready";

interface AuthCtx {
  status: Status;
  session: SessionInfo | null;
  signIn: (server: string, email: string, password: string) => Promise<void>;
  changePassword: (current: string, next: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** True once the first pull after sign-in finished, so first-run setup can't duplicate records. */
  firstSyncDone: boolean;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo | null>(() => loadSession());
  const [status, setStatus] = useState<Status>(() => {
    const s = loadSession();
    return !s ? "signed_out" : s.mustChangePassword ? "must_change" : "loading";
  });
  const [firstSyncDone, setFirstSyncDone] = useState(false);

  // Android: let the background reminder job use this session (stops it when signed out).
  useEffect(() => void setBackgroundSession(session), [session]);

  const signOutLocal = useCallback(async (wipe: boolean) => {
    sync.stop();
    const s = loadSession();
    saveSession(null);
    setSession(null);
    setFirstSyncDone(false);
    setStatus("signed_out");
    if (wipe && s) await store.wipe(s.userId);
    else await store.close();
  }, []);

  // Open the local store and start syncing once a session with a chosen password exists.
  useEffect(() => {
    if (!session || session.mustChangePassword) return;
    let cancelled = false;
    let unsubscribeSetup: (() => void) | undefined;
    (async () => {
      await store.open(session.userId);
      if (cancelled) return;
      setStatus("ready");
      sync.onSignedOut = () => void signOutLocal(false);
      sync.onMustChangePassword = () => {
        const s = { ...session, mustChangePassword: true };
        saveSession(s);
        setSession(s);
        setStatus("must_change");
      };
      sync.start();
      // First-run setup waits for the first successful pull.
      const wait = (): void => {
        if (cancelled) return;
        if (sync.lastSynced) {
          ensureSetup();
          setFirstSyncDone(true);
        } else setTimeout(wait, 300);
      };
      if (store.meta.cursor > 0) setFirstSyncDone(true);
      else wait();
      // Recreate default settings and categories whenever a sync finds none (e.g. after the
      // account's data was wiped by the server owner). ensureSetup does nothing when they exist.
      unsubscribeSetup = sync.subscribe(() => {
        if (sync.status === "idle" && sync.lastSynced && store.meta.cursor > 0) ensureSetup();
      });
    })();
    return () => {
      cancelled = true;
      unsubscribeSetup?.();
      sync.stop();
    };
  }, [session, signOutLocal]);

  const signIn = useCallback(async (server: string, email: string, password: string) => {
    const res = await api<{ token: string; user: { id: string; email: string; must_change_password: boolean } }>("/auth/sign-in", {
      body: { email, password, device_name: deviceName(), platform: platform() },
      session: null,
      server,
    });
    const s: SessionInfo = { server, token: res.token, userId: res.user.id, email: res.user.email, mustChangePassword: res.user.must_change_password };
    saveSession(s);
    setSession(s);
    setStatus(s.mustChangePassword ? "must_change" : "loading");
  }, []);

  const changePassword = useCallback(
    async (current: string, next: string) => {
      await api("/auth/password", { body: { current_password: current, new_password: next } });
      if (session) {
        const s = { ...session, mustChangePassword: false };
        saveSession(s);
        setSession(s);
        setStatus("loading");
      }
    },
    [session],
  );

  const signOut = useCallback(async () => {
    try {
      await sync.run();
      await api("/auth/sign-out", { body: {} });
    } catch {
      /* offline: still sign out locally */
    }
    await signOutLocal(true);
  }, [signOutLocal]);

  return <Ctx.Provider value={{ status, session, signIn, changePassword, signOut, firstSyncDone }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
