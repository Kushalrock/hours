// Background jobs started by index.ts: Google polling fallback every 5 minutes, nightly backups.

import { backupAll, backupDir } from "./backup.ts";
import { googleConfigured } from "./google-api.ts";
import { syncAllUsers } from "./google-sync.ts";

const POLL_MS = 5 * 60_000;
const BACKUP_CHECK_MS = 10 * 60_000;
/** Backups run once a day, after this hour (server local time). */
const BACKUP_HOUR = 3;

export function startJobs(): () => void {
  const timers: ReturnType<typeof setInterval>[] = [];

  if (googleConfigured()) {
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        await syncAllUsers();
      } catch (e) {
        console.warn(`[google] Polling failed (${e instanceof Error ? e.message : "unknown error"})`);
      } finally {
        polling = false;
      }
    };
    timers.push(setInterval(poll, POLL_MS));
    setTimeout(poll, 15_000);
  }

  if (backupDir()) {
    let lastDay = "";
    const check = async () => {
      const now = new Date();
      const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      if (day === lastDay || now.getHours() < BACKUP_HOUR) return;
      lastDay = day;
      const n = await backupAll(day).catch(() => 0);
      console.log(`[backup] Nightly backup written for ${n} user(s).`);
    };
    timers.push(setInterval(check, BACKUP_CHECK_MS));
  }

  return () => timers.forEach(clearInterval);
}
