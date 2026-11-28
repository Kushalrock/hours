// `hours user add|reset-password|list|remove <email>`
// Runs inside the server container: docker compose exec server hours user add friend@example.com

import { createUser, findUserByEmail, listUsers, removeUser, resetPassword } from "./accounts.ts";
import { migrate } from "./migrate.ts";
import { prepareRls, sql } from "./db.ts";

const USAGE = `Usage:
  hours user add <email>             Create an account with a starting password
  hours user reset-password <email>  New starting password; signs out everywhere
  hours user list                    Accounts and when each was last seen
  hours user remove <email>          Delete the account and all its data`;

function fmt(d: Date | null): string {
  return d ? new Date(d).toISOString().replace("T", " ").slice(0, 16) : "never";
}

async function confirm(question: string): Promise<boolean> {
  process.stdout.write(`${question} [y/N] `);
  for await (const line of console) return /^y(es)?$/i.test(line.trim());
  return false;
}

async function main(argv: string[]): Promise<number> {
  const [group, cmd, email, ...rest] = argv;
  if (group !== "user" || !cmd) {
    console.log(USAGE);
    return group ? 1 : 0;
  }
  await migrate();
  await prepareRls();
  switch (cmd) {
    case "add": {
      if (!email || !/^[^@\s]+@[^@\s]+$/.test(email)) { console.error("Give a valid email."); return 1; }
      if (await findUserByEmail(email)) { console.error(`${email} already has an account.`); return 1; }
      const { password } = await createUser(email);
      console.log(`Created ${email.toLowerCase()}`);
      console.log(`Starting password: ${password}`);
      console.log("Send it to them directly. They choose their own at first sign-in.");
      return 0;
    }
    case "reset-password": {
      if (!email) { console.error("Give an email."); return 1; }
      const password = await resetPassword(email);
      if (!password) { console.error(`No account for ${email}.`); return 1; }
      console.log(`Reset ${email.toLowerCase()}; all sessions ended.`);
      console.log(`Starting password: ${password}`);
      return 0;
    }
    case "list": {
      const users = await listUsers();
      if (!users.length) { console.log("No accounts yet."); return 0; }
      const w = Math.max(5, ...users.map((u) => u.email.length));
      console.log(`${"EMAIL".padEnd(w)}  LAST SEEN         CREATED           STATUS`);
      for (const u of users) {
        console.log(`${u.email.padEnd(w)}  ${fmt(u.last_seen_at).padEnd(16)}  ${fmt(u.created_at).padEnd(16)}  ${u.must_change_password ? "must change password" : "active"}`);
      }
      return 0;
    }
    case "remove": {
      if (!email) { console.error("Give an email."); return 1; }
      if (!rest.includes("--yes") && !(await confirm(`Delete ${email} and all their data? This cannot be undone.`))) {
        console.log("Cancelled.");
        return 1;
      }
      const ok = await removeUser(email);
      console.log(ok ? `Removed ${email.toLowerCase()} and all their data.` : `No account for ${email}.`);
      return ok ? 0 : 1;
    }
    default:
      console.log(USAGE);
      return 1;
  }
}

const code = await main(process.argv.slice(2));
await sql.close();
process.exit(code);
