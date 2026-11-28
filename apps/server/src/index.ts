import { join } from "node:path";
import { existsSync } from "node:fs";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { prepareRls } from "./db.ts";
import { bootstrapFirstUser } from "./accounts.ts";
import { startJobs } from "./jobs.ts";

const applied = await migrate();
if (applied.length) console.log(`Migrations applied: ${applied.join(", ")}`);
const firstUser = await bootstrapFirstUser(process.env.HOURS_BOOTSTRAP_EMAIL, process.env.HOURS_BOOTSTRAP_PASSWORD);
if (firstUser) console.log(`Created the first account (${firstUser}); its password must be changed at first sign-in. Remove HOURS_BOOTSTRAP_* now.`);
if ((await prepareRls()) === "role") console.log("Connected as a superuser: user queries run as the restricted role hours_rls");

const webDist = process.env.WEB_DIST ?? join(import.meta.dir, "..", "..", "web", "dist");
const app = createApp({
  webDist: existsSync(webDist) ? webDist : undefined,
  corsOrigins: (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
});

const port = Number(process.env.PORT ?? 8787);
Bun.serve({ port, fetch: app.fetch });
console.log(`Hours server on http://localhost:${port}`);
startJobs();
