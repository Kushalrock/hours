import { useEffect, useState } from "react";
import { api, loadSession } from "../../data/api.ts";
import { Group, Row } from "./parts.tsx";

interface State {
  connections: { id: string; can_propose: boolean }[];
  proposals: {
    id: string;
    input: {
      kind: string;
      date?: string;
      start_time?: string;
      duration?: number;
      due_time?: string;
      source_url?: string;
      project?: string;
      category?: string;
    };
    preview: { title: string; zone: string };
  }[];
}
export function McpSettings() {
  const [state, setState] = useState<State>({ connections: [], proposals: [] });
  const [token, setToken] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [write, setWrite] = useState(false);
  async function refresh() {
    setState(await api<State>("/mcp"));
  }
  async function run(op: () => Promise<unknown>) {
    setBusy(true);
    setMessage("");
    try {
      await op();
      await refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh().catch((e) => setMessage(e.message));
  }, []);
  const url = (loadSession()?.server || location.origin) + "/mcp";
  return (
    <Group label="Connected apps (MCP)">
      <Row title="Connect an app" hint={url}>
        <label>
          <input
            type="checkbox"
            checked={write}
            onChange={(e) => setWrite(e.target.checked)}
          />{" "}
          Allow proposals
        </label>
        <button
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const r = await api<{ token: string }>("/mcp/connections", {
                body: { can_propose: write },
              });
              setToken(r.token);
            })
          }
        >
          Create token
        </button>
      </Row>
      {token && (
        <Row
          title="Copy this bearer token"
          hint="Shown once. Use it in the other app’s connection settings."
        >
          <input
            className="input"
            aria-label="Connection token"
            readOnly
            value={token}
            onFocus={(e) => e.target.select()}
          />
          <button className="btn" onClick={() => setToken("")}>
            Hide
          </button>
        </Row>
      )}
      {state.connections.map((c) => (
        <Row
          key={c.id}
          title={"Connection " + c.id.slice(-6)}
          hint={c.can_propose ? "Read and propose" : "Read only"}
        >
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api("/mcp/connections/" + c.id, { method: "DELETE" });
                setToken("");
              })
            }
          >
            Revoke
          </button>
        </Row>
      ))}
      <Row title="Pending proposals">
        <button
          className="btn"
          disabled={busy}
          onClick={() => void run(async () => {})}
        >
          Refresh
        </button>
      </Row>
      {state.proposals.map(({ id, input, preview }) => (
        <Row
          key={id}
          title={input.kind + " · " + preview.title}
          hint={[
            input.date,
            input.start_time,
            input.duration && input.duration + " min",
            input.due_time && "due " + input.due_time,
            preview.zone,
            input.project && "project " + input.project,
            input.category && "category " + input.category,
            input.source_url,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              void run(() =>
                api("/mcp/proposals/" + id + "/confirm", { method: "POST" }),
              )
            }
          >
            Confirm
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(() => api("/mcp/proposals/" + id, { method: "DELETE" }))
            }
          >
            Dismiss
          </button>
        </Row>
      ))}
      {message && <p role="alert">{message}</p>}
    </Group>
  );
}
