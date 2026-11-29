import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVersions, updateRoutes } from "./updates.ts";

describe("compareVersions", () => {
  test("numeric, not string, order", () => {
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("0.1.4", "0.1.4")).toBe(0);
    expect(compareVersions("0.1.3", "v0.1.4")).toBe(-1);
  });
});

describe("desktop update check", () => {
  let dir = "";
  const publicUrl = process.env.PUBLIC_URL;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "hours-updates-"));
    process.env.UPDATES_DIR = dir;
    process.env.PUBLIC_URL = "https://hours.example.com";
    await writeFile(join(dir, "desktop.json"), JSON.stringify({
      version: "0.1.4", notes: "n", pub_date: "2026-11-29T00:00:00Z",
      platforms: { "windows-x86_64": { file: "Hours_0.1.4_x64-setup.exe", signature: "sig" } },
    }));
  });
  afterAll(async () => {
    delete process.env.UPDATES_DIR;
    if (publicUrl === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = publicUrl;
    await rm(dir, { recursive: true, force: true });
  });

  test("older app gets the update in Tauri format", async () => {
    const res = await updateRoutes().request("/updates/desktop/windows-x86_64/0.1.3");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ version: "0.1.4", signature: "sig", url: "https://hours.example.com/api/updates/files/Hours_0.1.4_x64-setup.exe" });
  });

  test("up to date or unknown platform: 204", async () => {
    expect((await updateRoutes().request("/updates/desktop/windows-x86_64/0.1.4")).status).toBe(204);
    expect((await updateRoutes().request("/updates/desktop/darwin-aarch64/0.1.0")).status).toBe(204);
  });

  test("file names are checked", async () => {
    expect((await updateRoutes().request("/updates/files/..%2Fsecret")).status).toBe(404);
  });
});
