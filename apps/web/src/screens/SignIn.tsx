// Sign in, and the first-sign-in password change. No sign-up: accounts come from the server owner.

import { useState, type FormEvent } from "react";
import { Mark } from "../components/Mark.tsx";
import { useAuth } from "../app/auth.tsx";
import { isNativeShell, loadSession, normaliseServer } from "../data/api.ts";
import { useTheme } from "../theme/theme.tsx";

function Brand() {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, paddingBottom: "1.5rem", borderBottom: "3px double var(--border)", width: "min(100%, 640px)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        <Mark size={76} />
        <span className="serif" style={{ fontFamily: "'Newsreader', Georgia, serif", fontSize: "clamp(52px, 12vw, 72px)", fontWeight: 300, letterSpacing: "-0.02em", lineHeight: 1 }}>
          Hours
        </span>
      </div>
      <span style={{ fontFamily: "'Newsreader', Georgia, serif", fontStyle: "italic", fontSize: 20, color: "var(--quiet)" }}>Your hours, planned and spent.</span>
    </div>
  );
}

const cardStyle = {
  flex: "1 1 360px",
  maxWidth: 420,
  padding: 30,
  borderRadius: 24,
  background: "var(--surface)",
  border: "1px solid var(--border)",
  display: "flex",
  flexDirection: "column" as const,
  gap: 16,
};

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ minHeight: "100dvh", padding: "3rem clamp(16px, 4vw, 3.5rem)", display: "flex", flexDirection: "column", alignItems: "center", gap: "3rem" }}>
      <Brand />
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 32, width: "100%" }}>{children}</div>
    </div>
  );
}

export function SignInScreen() {
  const { signIn } = useAuth();
  const native = isNativeShell();
  const [server, setServer] = useState(() => loadSession()?.server ?? (native ? "" : ""));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(native ? normaliseServer(server) : "", email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t sign in.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame>
      <form aria-label="Sign in" style={cardStyle} onSubmit={submit}>
        <h1 className="serif" style={{ margin: 0, fontSize: 30, fontWeight: 400 }}>Sign in</h1>
        {native && (
          <label className="field">
            <span>Server</span>
            <input className="input" type="url" inputMode="url" autoCapitalize="off" placeholder="hours.yourdomain.com" value={server} onChange={(e) => setServer(e.target.value)} required />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="username" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
        <button className="btn primary big" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>No account, or forgot your password? Ask whoever runs this Hours server.</p>
      </form>
    </Frame>
  );
}

export function strength(pw: string): { score: number; label: string } {
  if (pw.length < 12) return { score: Math.min(1, pw.length ? 1 : 0), label: "Too short. At least 12 characters." };
  let score = 2;
  if (pw.length >= 16) score++;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (kinds >= 3 || pw.length >= 20) score++;
  score = Math.min(4, score);
  return { score, label: score >= 3 ? "Strong. At least 12 characters." : "Fine. Longer is stronger." };
}

export function StrengthMeter({ value }: { value: string }) {
  const { tokens } = useTheme();
  const s = strength(value);
  return (
    <>
      <div style={{ display: "flex", gap: 4 }} aria-label={`Strength: ${s.label}`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} style={{ flex: 1, height: 3, borderRadius: 2, background: i < s.score ? tokens.accentRule : "var(--border)" }} />
        ))}
      </div>
      <span className="quiet" style={{ fontSize: 13 }}>{value ? s.label : "At least 12 characters."}</span>
    </>
  );
}

export function ChangePasswordScreen() {
  const { changePassword, signOut } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < 12) return setError("Use at least 12 characters.");
    setBusy(true);
    try {
      await changePassword(current, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save the password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Frame>
      <form aria-label="First sign-in" style={cardStyle} onSubmit={submit}>
        <span className="label">First sign-in</span>
        <h2 className="serif" style={{ margin: 0, fontSize: 30, fontWeight: 400 }}>Make the password yours</h2>
        <p className="serif" style={{ margin: 0, fontSize: 18, lineHeight: 1.45 }}>You signed in with the password you were given. Choose your own before you start.</p>
        <label className="field">
          <span>Password you were given</span>
          <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
        </label>
        <label className="field">
          <span>New password</span>
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={12} />
        </label>
        <StrengthMeter value={next} />
        {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
        <button className="btn primary big" type="submit" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        <button type="button" className="link-btn" style={{ alignSelf: "center", fontSize: 13 }} onClick={() => void signOut()}>Sign out</button>
      </form>
    </Frame>
  );
}
