// App updates served by this Hours server, so the desktop apps update without GitHub.
//
// Files live in UPDATES_DIR (default: <BACKUP_DIR>/app-updates, which is already on a volume).
// - desktop.json: { version, notes, pub_date, platforms: { "windows-x86_64": { file, signature }, ... } }
// - the installer files it names (the Tauri updater bundles, signed with the Hours updater key).
//
// GET /api/updates/desktop/:target/:current answers in the Tauri updater format, or 204 when the
// app is already up to date. Uploads go through the admin token (scripts/publish-update.ts).

import { Hono, type Context } from "hono";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function updatesDir(): string | null {
  const own = process.env.UPDATES_DIR?.trim();
  if (own) return own;
  const backups = process.env.BACKUP_DIR?.trim();
  return backups ? join(backups, "app-updates") : null;
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

interface DesktopManifest {
  version: string;
  notes?: string;
  pub_date?: string;
  platforms: Record<string, { file: string; signature: string }>;
}

/** -1, 0 or 1 comparing dotted version numbers ("0.1.10" > "0.1.9"). Pre-release tags are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(/[-+]/)[0]!.split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/, "").split(/[-+]/)[0]!.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function origin(c: Context): string {
  const env = process.env.PUBLIC_URL?.trim();
  if (env) return env.replace(/\/+$/, "");
  const proto = c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "");
  const host = c.req.header("x-forwarded-host") ?? c.req.header("host") ?? new URL(c.req.url).host;
  return `${proto}://${host}`;
}

async function manifest(dir: string): Promise<DesktopManifest | null> {
  try {
    return JSON.parse(await readFile(join(dir, "desktop.json"), "utf8")) as DesktopManifest;
  } catch {
    return null;
  }
}

/** Public routes: the update check and the files it points to. */
export function updateRoutes() {
  const r = new Hono();

  r.get("/updates/desktop/:target/:current", async (c) => {
    const dir = updatesDir();
    const m = dir ? await manifest(dir) : null;
    const p = m?.platforms[c.req.param("target")];
    if (!m || !p || compareVersions(m.version, c.req.param("current")) <= 0) return c.body(null, 204);
    return c.json({
      version: m.version,
      notes: m.notes ?? "",
      pub_date: m.pub_date ?? new Date().toISOString(),
      url: `${origin(c)}/api/updates/files/${encodeURIComponent(p.file)}`,
      signature: p.signature,
    });
  });

  r.get("/updates/files/:name", async (c) => {
    const dir = updatesDir();
    const name = c.req.param("name");
    if (!dir || !SAFE_NAME.test(name)) return c.json({ error: "Not found" }, 404);
    const path = join(dir, name);
    try {
      await stat(path);
    } catch {
      return c.json({ error: "Not found" }, 404);
    }
    return new Response(Bun.file(path), {
      headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}"` },
    });
  });

  return r;
}

/** PUT /api/admin/updates/:name with the raw file as the body. Mounted behind the admin token. */
export async function putUpdateFile(c: Context) {
  const dir = updatesDir();
  if (!dir) return c.json({ error: "Updates need BACKUP_DIR or UPDATES_DIR on the server." }, 500);
  const name = c.req.param("name") ?? "";
  if (!SAFE_NAME.test(name)) return c.json({ error: "Bad file name." }, 400);
  const body = new Uint8Array(await c.req.arrayBuffer());
  if (!body.length) return c.json({ error: "Empty file." }, 400);
  if (name === "desktop.json") {
    try {
      const m = JSON.parse(new TextDecoder().decode(body)) as DesktopManifest;
      if (!m.version || !m.platforms) throw new Error("missing fields");
    } catch {
      return c.json({ error: "desktop.json is not a valid manifest." }, 400);
    }
  }
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), body);
  } catch (e) {
    return c.json({ error: `Can't write to ${dir}: ${(e as Error).message}` }, 500);
  }
  return c.json({ ok: true, name, bytes: body.length });
}
