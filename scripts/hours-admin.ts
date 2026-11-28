#!/usr/bin/env bun
// Manage Hours accounts from your own computer.
//
//   bun scripts/hours-admin.ts list
//   bun scripts/hours-admin.ts add friend@example.com
//   bun scripts/hours-admin.ts reset-password friend@example.com
//   bun scripts/hours-admin.ts wipe-data friend@example.com
//   bun scripts/hours-admin.ts remove friend@example.com
//
// Reads the server address and admin token from HOURS_SERVER / HOURS_ADMIN_TOKEN, or from
// ~/.hours-admin.json ({"server": "https://hours.example.com", "token": "..."}). Keep that file private.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const USAGE = `Hours accounts

  list                      Accounts and when each was last seen
  add <email>               Create an account; prints a starting password
  reset-password <email>    New starting password; signs them out everywhere
  wipe-data <email>         Delete all their data but keep the account (asks first)
  remove <email>            Delete the account and all its data (asks first)

Starting passwords must be changed at first sign-in.`;

function config(): { server: string; token: string } {
  const file = join(homedir(), ".hours-admin.json");
  const fromFile = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { server?: string; token?: string }) : {};
  const server = (process.env.HOURS_SERVER ?? fromFile.server ?? "").replace(/\/+$/, "");
  const token = process.env.HOURS_ADMIN_TOKEN ?? fromFile.token ?? "";
  if (!server || !token) {
    console.error(`Set HOURS_SERVER and HOURS_ADMIN_TOKEN, or create ${file} with {"server": "...", "token": "..."}.`);
    process.exit(2);
  }
  return { server, token };
}

async function call(method: string, path: string, body?: unknown) {
  const { server, token } = config();
  let res: Response;
  try {
    res = await fetch(`${server}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    console.error(`Can't reach ${server}.`);
    process.exit(1);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    console.error(res.status === 404 ? "Admin access is off on this server (HOURS_ADMIN_TOKEN not set)." : String(json.error ?? `Failed (${res.status})`));
    process.exit(1);
  }
  return json;
}

const when = (d: unknown) => (d ? new Date(String(d)).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "never");

const [cmd, email, ...rest] = process.argv.slice(2);
switch (cmd) {
  case "list": {
    const users = (await call("GET", "/admin/users")) as unknown as { email: string; last_seen_at: string | null; created_at: string; must_change_password: boolean }[];
    if (!users.length) console.log("No accounts yet.");
    for (const u of users) {
      console.log(`${u.email}\n  last seen ${when(u.last_seen_at)} · created ${when(u.created_at)}${u.must_change_password ? " · must choose a password" : ""}`);
    }
    break;
  }
  case "add": {
    if (!email) { console.log(USAGE); process.exit(1); }
    const r = await call("POST", "/admin/users", { email });
    console.log(`Created ${r.email}\nStarting password: ${r.password}\nSend it to them directly. They choose their own at first sign-in.`);
    break;
  }
  case "reset-password": {
    if (!email) { console.log(USAGE); process.exit(1); }
    const r = await call("POST", "/admin/users/reset-password", { email });
    console.log(`Reset ${r.email}; signed out everywhere.\nNew starting password: ${r.password}\nThey choose their own at next sign-in.`);
    break;
  }
  case "wipe-data": {
    if (!email) { console.log(USAGE); process.exit(1); }
    if (!rest.includes("--yes")) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`Delete ALL data for ${email} (tasks, habits, projects, history, Google connection, backups) but keep the account? Type the email to confirm: `);
      rl.close();
      if (answer.trim().toLowerCase() !== email.trim().toLowerCase()) { console.log("Cancelled."); process.exit(1); }
    }
    const r = await call("POST", "/admin/users/wipe-data", { email, confirm: email });
    console.log(`Wiped ${r.records} records for ${r.email}. The account still works; their devices clear on next sync.
To start setup again on a device: Settings › Appearance › Start device setup.`);
    break;
  }
  case "remove": {
    if (!email) { console.log(USAGE); process.exit(1); }
    if (!rest.includes("--yes")) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`Delete ${email} and ALL their data? This cannot be undone. Type the email to confirm: `);
      rl.close();
      if (answer.trim().toLowerCase() !== email.trim().toLowerCase()) { console.log("Cancelled."); process.exit(1); }
    }
    const r = await call("POST", "/admin/users/remove", { email, confirm: email });
    console.log(`Removed ${r.removed} and all their data.`);
    break;
  }
  default:
    console.log(USAGE);
    process.exit(cmd ? 1 : 0);
}
