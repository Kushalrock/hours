// Sign in, and the first-sign-in password change. No sign-up: accounts come from the server owner.
// The server can always be chosen: native shells require it; the web build defaults to this page's
// own server and keeps the field behind "Use a different server". The address is checked with
// GET /api/health before signing in, and the last one used is remembered on this device.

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
    <div style={{ minHeight: "100dvh", padding: "calc(3rem + var(--sat)) calc(clamp(16px, 4vw, 3.5rem) + var(--sar)) calc(3rem + var(--sab)) calc(clamp(16px, 4vw, 3.5rem) + var(--sal))", display: "flex", flexDirection: "column", alignItems: "center", gap: "3rem" }}>
      <Brand />
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 32, width: "100%" }}>{children}</div>
    </div>
  );
}

const LAST_SERVER_KEY = "hours.lastServer";
const SHOW_SERVER_KEY = "hours.signin.showServer";

/** The server used at the last successful sign-in on this device ("" means this page's own server). */
function lastServer(): string {
  try {
    const saved = localStorage.getItem(LAST_SERVER_KEY);
    if (saved !== null) return saved;
  } catch {
    /* storage unavailable */
  }
  // App builds can ship with a server filled in (VITE_DEFAULT_SERVER); the web build uses its own.
  return isNativeShell() ? (import.meta.env.VITE_DEFAULT_SERVER ?? "") : "";
}

function rememberServer(server: string) {
  try {
    if (server) localStorage.setItem(LAST_SERVER_KEY, server);
    else localStorage.removeItem(LAST_SERVER_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Set by "Change server" so the sign-in form opens with the server field showing. */
function takeShowServerFlag(): boolean {
  try {
    const v = sessionStorage.getItem(SHOW_SERVER_KEY) === "1";
    sessionStorage.removeItem(SHOW_SERVER_KEY);
    return v;
  } catch {
    return false;
  }
}

/**
 * Turn what was typed into a server address. Local addresses (localhost, 127.x, 10.x, 192.168.x,
 * *.local) default to http, everything else to https. On the web build, this page's own address
 * becomes "" so requests stay same-origin.
 */
function serverAddress(input: string, native: boolean): string {
  const t = input.trim();
  if (!t) return "";
  const local = /^(localhost|127\.|10\.|192\.168\.|[^/]+\.local(:|\/|$))/i.test(t);
  const s = normaliseServer(!/^https?:\/\//i.test(t) && local ? `http://${t}` : t);
  if (!native && s === window.location.origin) return "";
  return s;
}

/**
 * Check that an address is a reachable Hours server before signing in, so a typo gets a clear
 * answer instead of a confusing sign-in error. Returns a calm message, or null when it is fine.
 */
async function checkServer(server: string, crossOrigin: boolean): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(`${server}/api/health`, { signal: AbortSignal.timeout(10_000) });
  } catch {
    return crossOrigin
      ? "Can’t reach that server. Check the address, and that the server allows this page (see the note under Server)."
      : "Can’t reach that server. Check the address and your connection.";
  }
  const body = (await res.json().catch(() => null)) as { ok?: unknown } | null;
  if (res.ok && body?.ok === true) return null;
  if (res.status >= 500 && body === null) return "That server didn’t answer properly. If it is an Hours server, it may still be starting; try again in a moment.";
  return "That isn’t an Hours server. Check the address.";
}

export function SignInScreen() {
  const { signIn } = useAuth();
  const native = isNativeShell();
  const [server, setServer] = useState(() => loadSession()?.server || lastServer());
  // The web build signs in to its own server unless asked otherwise; native shells always ask.
  const [showServer, setShowServer] = useState(() => native || takeShowServerFlag() || !!server);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<false | "checking" | "signing">(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const target = showServer ? serverAddress(server, native) : "";
    if (native && !target) return setError("Enter the address of your Hours server.");
    setBusy("checking");
    try {
      const problem = await checkServer(target, !native && !!target);
      if (problem) return setError(problem);
      setBusy("signing");
      await signIn(target, email, password);
      rememberServer(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t sign in.");
    } finally {
      setBusy(false);
    }
  };

  const origin = window.location.origin;

  return (
    <Frame>
      <form aria-label="Sign in" style={cardStyle} onSubmit={submit}>
        <h1 className="serif" style={{ margin: 0, fontSize: 30, fontWeight: 400 }}>Sign in</h1>
        {showServer && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label className="field">
              <span>Server</span>
              <input
                className="input"
                type="text"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="url"
                placeholder={native ? "hours.yourdomain.com" : origin.replace(/^https?:\/\//, "")}
                value={server}
                onChange={(e) => setServer(e.target.value)}
                required={native}
              />
            </label>
            {!native && (
              <>
                <span className="quiet" style={{ fontSize: 13, lineHeight: 1.45 }}>
                  Leave empty to use this page’s own server. A different server has to allow this page: whoever runs it adds {origin} to its CORS_ORIGINS setting.
                </span>
                <button
                  type="button"
                  className="link-btn"
                  style={{ alignSelf: "flex-start", fontSize: 13, minHeight: 44 }}
                  onClick={() => {
                    setServer("");
                    setShowServer(false);
                  }}
                >
                  Use this page’s server
                </button>
              </>
            )}
          </div>
        )}
        <label className="field">
          <span>Email</span>
          <input className="input" type="email" autoComplete="username" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && <p role="alert" style={{ margin: 0, fontSize: 14, lineHeight: 1.45 }}>{error}</p>}
        <button className="btn primary big" type="submit" disabled={!!busy}>
          {busy === "checking" ? "Finding the server…" : busy === "signing" ? "Signing in…" : "Sign in"}
        </button>
        <p className="quiet" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>No account, or forgot your password? Ask whoever runs this Hours server.</p>
        {!showServer && (
          <button type="button" className="link-btn" style={{ alignSelf: "center", fontSize: 13, minHeight: 44 }} onClick={() => setShowServer(true)}>
            Use a different server
          </button>
        )}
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

  // Wrong server? Sign out here and go back to sign in with the server field open.
  const changeServer = () => {
    try {
      sessionStorage.setItem(SHOW_SERVER_KEY, "1");
    } catch {
      /* storage unavailable: the field can still be opened by hand */
    }
    void signOut();
  };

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
        <div style={{ display: "flex", justifyContent: "center", gap: 24 }}>
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={changeServer}>Change server</button>
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 44 }} onClick={() => void signOut()}>Sign out</button>
        </div>
      </form>
    </Frame>
  );
}
