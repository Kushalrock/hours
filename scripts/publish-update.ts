// Publish a desktop build as an update on the Hours server, so installed apps offer
// "Restart to update". Run after `bun run --cwd apps/desktop build` (built with the updater key).
//
//   bun scripts/publish-update.ts [--notes "What changed"]
//
// Uploads the Windows NSIS installer and its .sig from apps/desktop/src-tauri/target/release/bundle,
// then desktop.json naming the version from tauri.conf.json. Server and admin token come from
// HOURS_SERVER / HOURS_ADMIN_TOKEN or ~/.hours-admin.json, as for scripts/hours-admin.ts.
// The version must be higher than what's installed, or apps won't see it as an update.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const conf = JSON.parse(readFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), "utf8")) as { version: string };
const version = conf.version;
const notesAt = process.argv.indexOf("--notes");
const notes = notesAt > 0 ? (process.argv[notesAt + 1] ?? "") : "";

function config(): { server: string; token: string } {
  const file = join(homedir(), ".hours-admin.json");
  const fromFile = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { server?: string; token?: string }) : {};
  const server = (process.env.HOURS_SERVER ?? fromFile.server ?? "").replace(/\/+$/, "");
  const token = process.env.HOURS_ADMIN_TOKEN ?? fromFile.token ?? "";
  if (!server || !token) {
    console.error(`Set HOURS_SERVER and HOURS_ADMIN_TOKEN, or create ${file}.`);
    process.exit(1);
  }
  return { server, token };
}

const { server, token } = config();

async function put(name: string, body: Uint8Array | string) {
  const res = await fetch(`${server}/api/admin/updates/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" },
    body,
  });
  if (!res.ok) {
    console.error(`Upload of ${name} failed: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  console.log(`uploaded ${name}`);
}

const platforms: Record<string, { file: string; signature: string }> = {};

// Windows: the NSIS setup is also the update bundle in Tauri 2.
const nsis = join(root, "apps/desktop/src-tauri/target/release/bundle/nsis");
const setup = existsSync(nsis) ? readdirSync(nsis).find((f) => f.endsWith(`_${version}_x64-setup.exe`)) : undefined;
if (setup && existsSync(join(nsis, `${setup}.sig`))) {
  const file = `Hours_${version}_x64-setup.exe`;
  await put(file, new Uint8Array(readFileSync(join(nsis, setup))));
  platforms["windows-x86_64"] = { file, signature: readFileSync(join(nsis, `${setup}.sig`), "utf8").trim() };
}

if (!Object.keys(platforms).length) {
  console.error(`No signed ${version} build found. Build with TAURI_SIGNING_PRIVATE_KEY set (see docs/OPERATIONS.md).`);
  process.exit(1);
}

await put("desktop.json", JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
console.log(`Hours ${version} is live for: ${Object.keys(platforms).join(", ")}`);
