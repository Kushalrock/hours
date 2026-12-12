# Connect another app to Hours

Open Settings → Account → Connected apps (MCP). Choose **Create token** for a read-only connection. Select **Allow proposals** before creating the token if the app should also suggest changes. Copy the token into the app’s secret or bearer-token field. Each connection belongs to your account and the Hours session that created it. Revoking the connection or signing out of that session ends access.

Use the URL displayed in Settings. The server implements stateless Streamable HTTP at `/mcp`, protocol version `2025-06-18`. Use HTTPS for remote connections. A client must support supplying an Authorization header. For clients that support this configuration format:

```json
{
  "mcpServers": {
    "hours": {
      "type": "http",
      "url": "https://YOUR-HOURS-HOST/mcp",
      "headers": { "Authorization": "Bearer YOUR_CONNECTION_TOKEN" }
    }
  }
}
```

## Read tools

The endpoint returns JSON inside MCP text content. Each read includes the account time zone and query timestamp. The database contains the latest changes received from signed-in devices. Date ranges are inclusive, up to 62 days, and the response shows the effective range. Task titles and notes follow the account's assistant privacy setting. Each connection can see project and category names.

| Tool | Example arguments |
| --- | --- |
| get_schedule | `{"range":{"from":"2026-12-14","to":"2026-12-14"}}` |
| find_free_slots | `{"range":{"from":"2026-12-14","to":"2026-12-18"},"duration":90,"category":"Work"}` |
| get_totals | `{"range":{"from":"2026-12-07","to":"2026-12-13"},"group_by":"project"}` |
| get_habits | `{"range":{"from":"2026-12-07","to":"2026-12-13"}}` |
| search_tasks | `{"state":"open","query":"contract"}` |

## Propose a change

Call `propose_change` with a stable request ID. For example:

```json
{
  "kind": "create",
  "request_id": "pricing-document-482-review",
  "title": "Review pricing document",
  "date": "2026-12-14",
  "start_time": "11:00",
  "duration": 90,
  "due_time": "15:00",
  "source_url": "https://example.org/documents/482"
}
```

In Settings → Account → Pending proposals, press **Refresh**, review the details and choose **Confirm** or **Dismiss**. Confirmation rechecks the slot and saves through Hours sync. Retry with the same request ID and arguments to retrieve the pending proposal or confirmed record ID.

For `schedule`, supply an open task ID, date, start time and duration. For `log_time`, supply a title, date, start time and duration in minutes. Optional project and category fields take existing record IDs. An untimed `create` can use only a title and request ID.

## Verify locally

Start the development Postgres database and run `bun test apps/server/src/mcp.test.ts` from the repository root. The test starts an HTTP listener on loopback, creates two temporary accounts, and exercises authentication, privacy, conflicting slots, retries and sync. It skips when PostgreSQL is unavailable.
