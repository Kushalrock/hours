// Settings › Data: export in every format, import with a dry-run summary first, and nightly backups.

import { useRef, useState, type DragEvent } from "react";
import { useIsPhone } from "../../app/ui.tsx";
import { api, loadSession } from "../../data/api.ts";
import { sync } from "../../data/sync.ts";
import { IconUpload } from "../../components/icons.tsx";
import { Group, Notice, RadioPills, SectionHead } from "./parts.tsx";

type ExportFormat = "json" | "csv-tasks" | "csv-time" | "ics";
export type ImportFormat = "json" | "csv-tasks" | "ticktick";
type ImportMode = "merge" | "replace";

const EXPORTS: { format: ExportFormat; title: string; note: string; ext: string }[] = [
  { format: "json", title: "Everything · JSON", note: "Categories, projects, tasks, habits, logs, time entries and settings, in a versioned, documented format", ext: "json" },
  { format: "csv-time", title: "Time entries · CSV", note: "One row per block: start, end, source, task, project, category, tags", ext: "csv" },
  { format: "csv-tasks", title: "Tasks · CSV", note: "For spreadsheets", ext: "csv" },
  { format: "ics", title: "Calendar items · ICS", note: "Timed tasks, for any calendar app", ext: "ics" },
];

/** Download an export with the auth header, then save it through a temporary link. */
async function download(format: ExportFormat, ext: string): Promise<void> {
  const s = loadSession();
  let res: Response;
  try {
    res = await fetch(`${s?.server ?? ""}/api/export?format=${format}`, { headers: s?.token ? { authorization: `Bearer ${s.token}` } : {} });
  } catch {
    throw new Error("Can’t reach the server.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Export failed (${res.status}).`);
  }
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") ?? "";
  const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? `hours-${new Date().toISOString().slice(0, 10)}${format.startsWith("csv") ? `-${format.slice(4)}` : ""}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function guessFormat(name: string, text: string): ImportFormat {
  if (/\.json$/i.test(name) || text.trimStart().startsWith("{")) return "json";
  // TickTick backups are CSV files that mention TickTick or use its list and folder columns.
  if (/ticktick/i.test(text.slice(0, 2000)) || /"?(List Name|Folder Name)"?/.test(text.slice(0, 2000))) return "ticktick";
  return "csv-tasks";
}

/** Render whatever summary the server returns, without assuming a fixed shape. */
function Summary({ result }: { result: Record<string, unknown> }) {
  const summary = (result.summary ?? result) as Record<string, unknown>;
  const lines: string[] = [];
  for (const [k, v] of Object.entries(summary)) {
    if (k === "ok" || k === "dry_run" || k === "warnings") continue;
    const name = k.replace(/_/g, " ");
    if (typeof v === "number") lines.push(`${name}: ${v}`);
    else if (v && typeof v === "object") {
      const parts = Object.entries(v as Record<string, unknown>)
        .filter(([, n]) => typeof n === "number" && n > 0)
        .map(([a, n]) => `${n} ${a.replace(/_/g, " ")}`);
      if (parts.length) lines.push(`${name}: ${parts.join(", ")}`);
    } else if (typeof v === "string") lines.push(`${name}: ${v}`);
  }
  const warnings = Array.isArray(result.warnings) ? (result.warnings as unknown[]).map(String) : [];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {lines.length ? (
        <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4, fontSize: 15 }}>
          {lines.map((l) => <li key={l} style={{ textTransform: "none" }}>{l.charAt(0).toUpperCase() + l.slice(1)}</li>)}
        </ul>
      ) : (
        <Notice>Nothing would change.</Notice>
      )}
      {warnings.map((w) => <span key={w} className="quiet" style={{ fontSize: 13 }}>{w}</span>)}
    </div>
  );
}

/** Choose a file, preview what the import would change, then apply it. Also used by onboarding. */
export function ImportPanel({ fixedFormat, allowReplace = true, onDone }: { fixedFormat?: ImportFormat; allowReplace?: boolean; onDone?: () => void }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [format, setFormat] = useState<ImportFormat>(fixedFormat ?? "json");
  const [mode, setMode] = useState<ImportMode>("merge");
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setPreview(null);
    setDone(null);
    setError(null);
  };

  const pick = async (f: File | undefined) => {
    if (!f) return;
    reset();
    const text = await f.text();
    setFile({ name: f.name, text });
    if (!fixedFormat) setFormat(guessFormat(f.name, text));
  };

  const run = async (dry: boolean) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<Record<string, unknown>>("/import", { body: { format, mode, data: file.text, dry_run: dry } });
      if (dry) setPreview(res);
      else {
        await sync.run();
        setPreview(null);
        setFile(null);
        setDone(mode === "replace" ? "Restored. Everything now matches the file." : "Imported. The new items are in Hours.");
        onDone?.();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t read that file.");
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void pick(e.dataTransfer.files[0]);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 6,
          padding: 28,
          borderRadius: 18,
          border: `1px dashed ${over ? "var(--text)" : "var(--border)"}`,
          textAlign: "center",
          cursor: "pointer",
        }}
      >
        <IconUpload size={22} />
        <span style={{ fontSize: 16, overflowWrap: "anywhere" }}>{file ? file.name : "Drop a file, or choose one"}</span>
        <span className="quiet" style={{ fontSize: 13 }}>
          {fixedFormat === "ticktick" ? "The backup file from TickTick’s settings" : "Hours JSON or tasks CSV"}
        </span>
        <input
          ref={input}
          type="file"
          accept={fixedFormat === "ticktick" ? ".csv" : ".json,.csv"}
          onChange={(e) => void pick(e.target.files?.[0])}
          style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}
        />
      </label>

      {!fixedFormat && file && (
        <RadioPills
          label="File format"
          value={format}
          options={[
            { value: "json", label: "Hours JSON" },
            { value: "csv-tasks", label: "Tasks CSV" },
            { value: "ticktick", label: "TickTick backup" },
          ]}
          onChange={(v) => {
            setFormat(v);
            setPreview(null);
          }}
        />
      )}

      {allowReplace && (
        <div role="radiogroup" aria-label="Import mode" style={{ display: "flex", flexWrap: "wrap", columnGap: "2rem", fontSize: 15 }}>
          {(
            [
              ["merge", "Merge with what’s here"],
              ["replace", "Replace everything (restore)"],
            ] as const
          ).map(([v, label]) => (
            <label key={v} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 44, cursor: "pointer" }}>
              <input
                type="radio"
                name="import-mode"
                checked={mode === v}
                onChange={() => {
                  setMode(v);
                  setPreview(null);
                }}
                style={{ width: 18, height: 18, accentColor: "var(--text)" }}
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {mode === "replace" && (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
          Replace everything removes what is in Hours now and puts the file’s contents in its place, on every device. Export first if you are not sure.
        </p>
      )}

      {file && !preview && (
        <button type="button" className="btn" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => void run(true)}>
          {busy ? "Reading…" : "Check what would change"}
        </button>
      )}

      {preview && (
        <div className="card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
          <p className="label">{mode === "replace" ? "Restoring would leave" : "Importing would add"}</p>
          <Summary result={preview} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void run(false)}>
              {busy ? "Applying…" : mode === "replace" ? "Replace everything" : "Import"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setPreview(null); setFile(null); if (input.current) input.current.value = ""; }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" style={{ margin: 0, fontSize: 14 }}>{error}</p>}
      {done && <Notice>{done}</Notice>}
    </div>
  );
}

export function DataSection() {
  const phone = useIsPhone();
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ticktick, setTicktick] = useState(false);

  return (
    <>
      <SectionHead title="Your data" intro="Everything in Hours is yours to take out, analyse, or bring back. Keys and passwords are never exported." />

      <Group label="Export">
        {EXPORTS.map((e, i) => (
          <div
            key={e.format}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) auto",
              gap: 16,
              alignItems: "center",
              padding: "14px 0",
              borderBottom: i < EXPORTS.length - 1 ? "1px solid var(--rule)" : undefined,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: phone ? 16 : 18 }}>{e.title}</span>
              <span className="quiet" style={{ fontSize: 13, lineHeight: 1.4 }}>{e.note}</span>
            </div>
            <button
              type="button"
              className={`btn${i === 0 ? " primary" : ""}`}
              disabled={busy !== null}
              onClick={async () => {
                setBusy(e.format);
                setError(null);
                try {
                  await download(e.format, e.ext);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Export failed.");
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === e.format ? "Exporting…" : "Export"}
            </button>
          </div>
        ))}
        {error && <p role="alert" style={{ margin: "8px 0 0", fontSize: 14 }}>{error}</p>}
      </Group>

      <Group label="Import" gap={14}>
        <ImportPanel />
        <div>
          <button type="button" className="link-btn" style={{ minHeight: 44 }} aria-expanded={ticktick} onClick={() => setTicktick(!ticktick)}>
            {ticktick ? "Hide TickTick import" : "Import from TickTick"}
          </button>
        </div>
        {ticktick && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Notice>Lists become projects, tags carry over, and dates and repeats are mapped. Nothing changes until you confirm.</Notice>
            <ImportPanel fixedFormat="ticktick" allowReplace={false} />
          </div>
        )}
      </Group>

      <Group label="Automatic backups">
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.5, padding: "6px 0 14px" }}>
          Your server saves a full Hours JSON export every night and keeps the last 30.
          Passwords, sessions, Google sign-ins and AI keys are never included.
        </p>
        <Notice>The backup folder is set by whoever runs this server. For a copy of your own, use Export above.</Notice>
      </Group>
    </>
  );
}
