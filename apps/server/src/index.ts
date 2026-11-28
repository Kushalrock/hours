import { join } from "node:path";
import { existsSync } from "node:fs";
import { createApp } from "./app.ts";
import { migrate } from "./migrate.ts";
import { prepareRls } from "./db.ts";
import { startJobs } from "./jobs.ts";

const applied = await migrate();
if (applied.length) console.log(`Migrations applied: ${applied.join(", ")}`);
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
