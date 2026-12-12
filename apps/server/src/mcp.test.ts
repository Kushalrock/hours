import { expect, test } from "bun:test";
import { createApp } from "./app.ts";
import { createUser, createSession, removeUser } from "./accounts.ts";
import { migrate } from "./migrate.ts";
import { sql } from "./db.ts";
import { allRecords, serverWrite } from "./sync.ts";
import { newTask, defaultSettings } from "@hours/shared";

const available = await sql`SELECT 1`.then(
  () => true,
  () => false,
);
test.skipIf(!available)(
  "MCP over HTTP: discovery, reads, privacy, isolated approvals and replay",
  async () => {
    await migrate();
    const app = createApp();
    const http = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: app.fetch,
    });
    const emails = [
      crypto.randomUUID() + "@test.local",
      crypto.randomUUID() + "@test.local",
    ];
    async function request(
      path: string,
      token: string,
      body?: unknown,
      method?: string,
    ) {
      const res = await fetch(new URL(path, http.url), {
        method: method ?? (body ? "POST" : "GET"),
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return {
        status: res.status,
        json: (await res.json().catch(() => null)) as any,
      };
    }
    try {
      const users = await Promise.all(emails.map(createUser));
      const [owner, other] = users.map((u) => u.user.id) as [string, string];
      await sql`UPDATE users SET must_change_password=false WHERE id IN (${owner},${other})`;
      const session = (await createSession(owner, "test", "web")).token;
      const otherSession = (await createSession(other, "test", "web")).token;
      const token = async (s: string, can_propose: boolean) =>
        (await request("/api/mcp/connections", s, { can_propose })).json
          .token as string;
      const rw = await token(session, true),
        ro = await token(session, false),
        foreign = await token(otherSession, true);
      const rpc = (key: string, method: string, params = {}) =>
        request("/mcp", key, { jsonrpc: "2.0", id: 1, method, params });
      const call = async (key: string, name: string, args: unknown) =>
        (await rpc(key, "tools/call", { name, arguments: args })).json;
      const parse = (r: any) => JSON.parse(r.result.content[0].text);
      expect((await rpc(session, "initialize")).status).toBe(401);
      expect((await rpc(rw, "initialize")).json.result.protocolVersion).toBe(
        "2025-06-18",
      );
      expect((await rpc(ro, "tools/list")).json.result.tools.length).toBe(5);
      expect((await rpc(rw, "tools/list")).json.result.tools.length).toBe(6);
      expect((await call(ro, "propose_change", {})).error.code).toBe(-32602);
      expect((await request("/api/mcp", rw)).status).toBe(401);
      const range = { from: "2026-12-14", to: "2026-12-14" };
      for (const name of [
        "get_schedule",
        "get_totals",
        "find_free_slots",
        "get_habits",
        "search_tasks",
      ]) {
        expect(
          parse(await call(ro, name, { range, duration: 45 })).time_zone,
        ).toBe("UTC");
      }
      const propose = (a: object) => call(rw, "propose_change", a);
      const create = {
        kind: "create",
        request_id: "capture-1",
        title: "Vendor contract",
        source_url: "https://example.org/doc/1",
      };
      const pending = parse(await propose(create));
      expect(parse(await propose(create)).proposal_id).toBe(
        pending.proposal_id,
      );
      expect(
        (await propose({ ...create, title: "A different task" })).result
          .isError,
      ).toBe(true);
      expect((await allRecords(owner)).task.length).toBe(0);
      const confirm = (id: string, s = session) =>
        request("/api/mcp/proposals/" + id + "/confirm", s, {});
      expect((await confirm(pending.proposal_id, otherSession)).status).toBe(
        409,
      );
      const confirmed = await Promise.all([
        confirm(pending.proposal_id),
        confirm(pending.proposal_id),
      ]);
      const task = confirmed[0]!.json.record_id;
      expect(typeof task).toBe("string");
      expect(confirmed[1]!.json.record_id).toBe(task);
      expect((await allRecords(owner)).task).toHaveLength(1);
      expect(
        parse(await call(foreign, "search_tasks", {})).data.tasks,
      ).toHaveLength(0);
      expect(
        parse(await call(ro, "search_tasks", {})).data.tasks[0].title,
      ).toBeUndefined();
      const schedule = {
        kind: "schedule",
        request_id: "schedule-1",
        task_id: task,
        date: range.from,
        start_time: "10:00",
        duration: 45,
      };
      const scheduled = parse(await propose(schedule));
      const blocker = newTask({
        title: "Busy",
        date: range.from,
        start_time: "10:15",
        duration: 15,
      });
      await serverWrite(owner, [
        { entity: "task", id: blocker.id, fields: blocker },
      ]);
      expect((await confirm(scheduled.proposal_id)).status).toBe(409);
      await serverWrite(owner, [
        { entity: "task", id: blocker.id, fields: { deleted: true } },
      ]);
      expect((await confirm(scheduled.proposal_id)).json.record_id).toBe(task);
      const settings = { ...defaultSettings(), time_zone: "Asia/Kolkata" };
      await serverWrite(owner, [
        { entity: "settings", id: "settings", fields: settings },
      ]);
      const log = parse(
        await propose({
          kind: "log_time",
          request_id: "log-1",
          title: "Reading",
          date: "2020-01-06",
          start_time: "12:00",
          duration: 55,
        }),
      );
      expect((await confirm(log.proposal_id)).status).toBe(200);
      const totals = parse(
        await call(ro, "get_totals", {
          range: { from: "2020-01-06", to: "2020-01-06" },
        }),
      );
      expect(totals.data.groups[0].actual_minutes).toBe(55);
      const pull = await request("/api/sync/pull", session);
      expect(pull.json.records.find((r: any) => r.id === task).data.notes).toBe(
        create.source_url,
      );
      const state = await request("/api/mcp", session);
      const writer = state.json.connections.find((c: any) => c.can_propose);
      await request(
        "/api/mcp/connections/" + writer.id,
        session,
        undefined,
        "DELETE",
      );
      expect((await rpc(rw, "ping")).status).toBe(401);
    } finally {
      http.stop(true);
      for (const email of emails) await removeUser(email);
    }
  },
  30000,
);
