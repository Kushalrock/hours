// Desktop only: when the Hours server has a newer app, a quiet line at the bottom offers to
// restart into it. Checked shortly after start and every six hours. Nothing installs on its own,
// so an update never interrupts work; "Later" hides it until the next check.

import { useEffect, useState } from "react";
import { checkDesktopUpdate, installDesktopUpdate, shell } from "../native/bridge.ts";
import { loadSession } from "../data/api.ts";

const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60_000;

export function UpdateNotice() {
  const [version, setVersion] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "installing" | "failed">("idle");

  useEffect(() => {
    if (shell() !== "tauri") return;
    const check = () => {
      const server = loadSession()?.server;
      if (!server) return;
      checkDesktopUpdate(server)
        .then((u) => setVersion(u?.version ?? null))
        .catch(() => {
          /* offline or the server has no updates; try again later */
        });
    };
    const first = setTimeout(check, FIRST_CHECK_MS);
    const every = setInterval(check, EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);

  if (!version) return null;
  const install = () => {
    const server = loadSession()?.server;
    if (!server) return;
    setState("installing");
    installDesktopUpdate(server).catch(() => setState("failed"));
  };

  return (
    <div
      role="status"
      style={{
        position: "fixed", left: "50%", bottom: 16, transform: "translateX(-50%)", zIndex: 15,
        display: "flex", alignItems: "center", gap: 12, padding: "8px 8px 8px 16px", borderRadius: 999,
        background: "var(--surface, var(--ground))", border: "1px solid var(--border)", fontSize: 14,
        boxShadow: "0 4px 16px rgba(0,0,0,0.08)", maxWidth: "calc(100vw - 32px)",
      }}
    >
      <span>
        {state === "installing" ? `Updating to Hours ${version}…` : state === "failed" ? "The update didn’t install. Try again later." : `Hours ${version} is ready`}
      </span>
      {state === "idle" && (
        <>
          <button type="button" className="btn primary" style={{ height: 36, padding: "0 16px" }} onClick={install}>Restart to update</button>
          <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 36 }} onClick={() => setVersion(null)}>Later</button>
        </>
      )}
      {state === "failed" && (
        <button type="button" className="link-btn" style={{ fontSize: 13, minHeight: 36 }} onClick={() => setVersion(null)}>Close</button>
      )}
    </div>
  );
}
