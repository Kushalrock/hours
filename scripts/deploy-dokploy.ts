// Deploys Hours to Dokploy: creates (or reuses) the project, Postgres, the app (built from an uploaded
// zip of the repo), env, backups volume and HTTPS domain, then uploads the code and Dokploy builds it.
// Secrets are generated once and kept in ~/.hours-deploy/state.json (never in the repo, never printed).
//
//   DOKPLOY_URL=https://dokploy.example.com DOKPLOY_TOKEN=... HOURS_DOMAIN=hours.example.com //     GOOGLE_CLIENT_JSON=path/to/client_secret.json bun scripts/deploy-dokploy.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { execSync } from "node:child_process";

const need = (k: string) => process.env[k] ?? (console.error(`Set ${k}.`), process.exit(2));
const BASE = `${need("DOKPLOY_URL").replace(/\/+$/, "")}/api`;
const KEY = need("DOKPLOY_TOKEN");
const DOMAIN = need("HOURS_DOMAIN");
const GOOGLE_JSON = process.env.GOOGLE_CLIENT_JSON ?? "";
const dir = join(homedir(), ".hours-deploy");
mkdirSync(dir, { recursive: true });
const STATE = join(dir, "state.json");
// Zip the committed code (no node_modules, builds or design files).
const ZIP = join(tmpdir(), "hours-deploy.zip");
execSync(`git archive --format=zip HEAD -o "${ZIP}" -- . ":!design" ":!apps/android/android"`, { stdio: "inherit" });

type State = Record<string, string>;
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
state.dbPassword ??= randomBytes(24).toString("base64url");
state.secretKey ??= randomBytes(32).toString("base64");
state.adminToken ??= randomBytes(32).toString("base64url");
save();

async function call(path: string, body?: unknown, query?: Record<string, string>) {
  const url = `${BASE}/${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "x-api-key": KEY, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} ${res.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

// 1. Project and its default environment.
if (!state.projectId) {
  const r = await call("project.create", { name: "Hours", description: "Hours: tasks, calendar, habits (self-hosted)" });
  state.projectId = r.project?.projectId ?? r.projectId;
  state.environmentId = r.environment?.environmentId ?? "";
  save();
}
if (!state.environmentId) {
  const envs = await call("environment.byProjectId", undefined, { projectId: state.projectId });
  state.environmentId = (envs.find((e: any) => e.isDefault) ?? envs[0]).environmentId;
  save();
}
console.log("project ready");

// 2. Postgres.
if (!state.postgresId) {
  const r = await call("postgres.create", {
    name: "hours-db", appName: "hours-db", databaseName: "hours", databaseUser: "hours",
    databasePassword: state.dbPassword, dockerImage: "postgres:17-alpine", environmentId: state.environmentId,
    description: "Hours database",
  });
  state.postgresId = r?.postgresId ?? "";
  if (!state.postgresId) {
    const p = await call("project.one", undefined, { projectId: state.projectId });
    const env = p.environments.find((e: any) => e.environmentId === state.environmentId);
    state.postgresId = env.postgres.find((x: any) => x.name === "hours-db").postgresId;
  }
  save();
  await call("postgres.deploy", { postgresId: state.postgresId });
}
const pg = await call("postgres.one", undefined, { postgresId: state.postgresId });
state.dbHost = pg.appName;
save();
console.log("database ready");

// 3. Application.
if (!state.applicationId) {
  const r = await call("application.create", { name: "hours", appName: "hours-app", environmentId: state.environmentId, description: "Hours server and web app" });
  state.applicationId = r?.applicationId ?? "";
  if (!state.applicationId) {
    const p = await call("project.one", undefined, { projectId: state.projectId });
    const env = p.environments.find((e: any) => e.environmentId === state.environmentId);
    state.applicationId = env.applications.find((x: any) => x.name === "hours").applicationId;
  }
  save();
}
await call("application.saveBuildType", {
  applicationId: state.applicationId, buildType: "dockerfile", dockerfile: "deploy/Dockerfile",
  dockerContextPath: ".", dockerBuildStage: "", herokuVersion: null, railpackVersion: null,
});
const g = GOOGLE_JSON ? JSON.parse(readFileSync(GOOGLE_JSON, "utf8")).web : { client_id: "", client_secret: "" };
const env = [
  `DATABASE_URL=postgres://hours:${state.dbPassword}@${state.dbHost}:5432/hours`,
  "PORT=8787",
  `PUBLIC_URL=https://${DOMAIN}`,
  `SECRET_KEY=${state.secretKey}`,
  `GOOGLE_CLIENT_ID=${g.client_id}`,
  `GOOGLE_CLIENT_SECRET=${g.client_secret}`,
  "BACKUP_DIR=/backups",
  `HOURS_ADMIN_TOKEN=${state.adminToken}`,
  ...(process.env.HOURS_CONTACT_EMAIL ? [`HOURS_CONTACT_EMAIL=${process.env.HOURS_CONTACT_EMAIL}`] : []),
].join("\n");
await call("application.saveEnvironment", { applicationId: state.applicationId, env, buildArgs: "", buildSecrets: "", createEnvFile: false });
console.log("app configured");

// 4. Backups volume and domain (once).
if (!state.mounted) {
  await call("mounts.create", { type: "volume", volumeName: "hours-backups", mountPath: "/backups", serviceType: "application", serviceId: state.applicationId });
  state.mounted = "1";
  save();
}
if (!state.domainDone) {
  await call("domain.create", { host: DOMAIN, path: "/", port: 8787, https: true, certificateType: "letsencrypt", applicationId: state.applicationId, domainType: "application" });
  state.domainDone = "1";
  save();
}
console.log("domain set");

// 5. Upload the code; Dokploy builds the Dockerfile and starts it.
const form = new FormData();
form.append("applicationId", state.applicationId);
form.append("zip", new Blob([readFileSync(ZIP)], { type: "application/zip" }), "hours.zip");
const up = await fetch(`${BASE}/application.dropDeployment`, { method: "POST", headers: { "x-api-key": KEY }, body: form });
console.log("upload", up.status, (await up.text()).slice(0, 200));
