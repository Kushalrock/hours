import { McpSettings } from "./McpSettings.tsx";
// Settings › Account: email, password, signed-in devices, sign out and delete account.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../app/auth.tsx";
import { useIsPhone } from "../../app/ui.tsx";
import { api } from "../../data/api.ts";
import { StrengthMeter } from "../SignIn.tsx";
import { Group, Notice, Row, SectionHead } from "./parts.tsx";

interface DeviceSession {
  id: string;
  device_name: string | null;
  platform: string | null;
  created_at: string;
  last_used_at: string;
  current: boolean;
}

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days <= 0) return `today, ${d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" })}`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const phone = useIsPhone();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    if (next.length < 12) return setMsg("Use at least 12 characters.");
    setBusy(true);
    try {
      await api("/auth/password", { body: { current_password: current, new_password: next } });
      setCurrent("");
      setNext("");
      setMsg("Password changed. Your other devices were signed out.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Couldn’t change the password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form aria-label="Change password" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14, padding: "14px 0", maxWidth: 520 }}>
      <div style={{ display: "grid", gridTemplateColumns: phone ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", gap: 16 }}>
        <label className="field">
          <span>Current password</span>
          <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label className="field">
          <span>New password</span>
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} />
        </label>
      </div>
      <StrengthMeter value={next} />
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
        <button className="btn" type="submit" disabled={busy || !current || !next}>{busy ? "Saving…" : "Change password"}</button>
        <span className="quiet" style={{ fontSize: 13 }}>Other devices will be signed out.</span>
      </div>
      {msg && <p role="status" style={{ margin: 0, fontSize: 14 }}>{msg}</p>}
    </form>
  );
}

function Devices() {
  const [list, setList] = useState<DeviceSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await api<DeviceSession[]>("/auth/sessions"));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t load your devices.");
    }
  }, []);

  useEffect(() => void load(), [load]);

  const remove = async (id: string) => {
    try {
      await api(`/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t sign that device out.");
    }
  };

  if (error) return <Notice>{error}</Notice>;
  if (!list) return <Notice>Loading your devices…</Notice>;
  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {list.map((d, i) => (
        <Row
          key={d.id}
          last={i === list.length - 1}
          title={d.device_name || "Unnamed device"}
          hint={d.current ? "This device" : `Last used ${when(d.last_used_at)}`}
        >
          {d.current ? (
            <span className="quiet" style={{ fontSize: 14 }}>Signed in here</span>
          ) : (
            <button type="button" className="btn" onClick={() => void remove(d.id)}>Sign out</button>
          )}
        </Row>
      ))}
    </div>
  );
}

function DeleteAccount() {
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open)
    return (
      <Row title="Delete account" hint="Removes your account and everything in it from this server." last>
        <button type="button" className="btn" onClick={() => setOpen(true)}>Delete account…</button>
      </Row>
    );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/auth/account", { method: "DELETE", body: { password } });
      await signOut();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t delete the account.");
      setBusy(false);
    }
  };

  return (
    <form aria-label="Delete account" onSubmit={submit} className="card" style={{ display: "flex", flexDirection: "column", gap: 14, padding: 24, marginTop: 14, maxWidth: 560 }}>
      <p className="serif" style={{ margin: 0, fontSize: 22, fontWeight: 400 }}>Delete your account?</p>
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>
        This permanently deletes your account and all of its tasks, projects, habits, time entries and settings from this server, and signs out every device.
        It cannot be undone. If you might want your data later, export it first from Data.
      </p>
      <label className="field">
        <span>Type your password to confirm</span>
        <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <button type="submit" className="btn primary" disabled={busy || !password}>{busy ? "Deleting…" : "Delete my account and all its data"}</button>
        <button type="button" className="btn" onClick={() => { setOpen(false); setPassword(""); setError(null); }}>Keep my account</button>
      </div>
    </form>
  );
}

export function AccountSection() {
  const { session, signOut } = useAuth();
  return (
    <>
      <SectionHead title="Account" intro="Your sign-in, your devices, and your account on this server." />
      <Group label="Sign-in">
        <Row title="Email" hint="Ask whoever runs this server to change it.">
          <span style={{ fontSize: 15, overflowWrap: "anywhere" }}>{session?.email}</span>
        </Row>
        <ChangePassword />
      </Group>
      <McpSettings />
      <Group label="Signed-in devices">
        <Devices />
      </Group>
      <Group label="This device">
        <Row title="Sign out" hint="Unsynced changes are sent first. The local copy on this device is removed.">
          <button type="button" className="btn" onClick={() => void signOut()}>Sign out</button>
        </Row>
        <DeleteAccount />
      </Group>
    </>
  );
}
