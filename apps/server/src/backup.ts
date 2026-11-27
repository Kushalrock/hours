// Nightly Hours JSON backups to BACKUP_DIR, one folder per user, keeping the last 30 files.
// Backups are the same as a user's JSON export: no passwords, sessions, Google tokens or AI keys.

import { mkdir, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "./db.ts";
import { buildExport } from "./export.ts";

export const BACKUPS_KEPT = 30;
const NAME_RE = /^hours-\d{4}-\d{2}-\d{2}\.json$/;

export function backupDir(): string | null {
  return process.env.BACKUP_DIR?.trim() || null;
}

/** Delete the oldest backups so only `keep` remain. Returns the removed file names. */
export async function pruneBackups(dir: string, keep = BACKUPS_KEPT): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => NAME_RE.test(f)).sort();
  const old = files.slice(0, Math.max(0, files.length - keep));
  for (const f of old) await unlink(join(dir, f));
  return old;
}

/** Write today's backup for one user (overwrites a same-day file). */
export async function backupUser(root: string, userId: string, date: string): Promise<string> {
  const dir = join(root, userId);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `hours-${date}.json`);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(await buildExport(userId)), { mode: 0o600 });
  await rename(tmp, file);
  await pruneBackups(dir);
  return file;
}

/** Back up every user. Skipped when BACKUP_DIR is unset. */
export async function backupAll(date = new Date().toISOString().slice(0, 10)): Promise<number> {
  const root = backupDir();
  if (!root) return 0;
  const users: { id: string }[] = await sql`SELECT id FROM users`;
  let n = 0;
  for (const u of users) {
    try {
      await backupUser(root, u.id, date);
      n++;
    } catch (e) {
      console.warn(`[backup] Backup failed for one user (${e instanceof Error ? e.message : "unknown error"})`);
    }
  }
  return n;
}
