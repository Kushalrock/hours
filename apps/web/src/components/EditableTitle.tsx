// A page title that can be renamed in place: click the title or "Rename", Enter saves, Escape cancels.
// An empty name is not saved.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export function EditableTitle({
  value,
  onSave,
  label,
  style,
  before,
}: {
  value: string;
  onSave: (name: string) => void;
  /** What is being renamed, for screen readers: "project", "category". */
  label: string;
  style: CSSProperties;
  /** Shown before the title (a colour dot), outside the editable text. */
  before?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);
  const [empty, setEmpty] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing) setText(value);
  }, [value, editing]);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const save = () => {
    const name = text.trim();
    if (!name) {
      setEmpty(true);
      input.current?.focus();
      return;
    }
    if (name !== value) onSave(name);
    setEditing(false);
    setEmpty(false);
  };
  const cancel = () => {
    setText(value);
    setEditing(false);
    setEmpty(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <h1 className="serif" style={{ ...style, margin: 0 }}>
        {before}
        {editing ? (
          <input
            ref={input}
            aria-label={`Rename ${label}`}
            className="serif"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) setEmpty(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              }
            }}
            onBlur={() => (text.trim() ? save() : cancel())}
            style={{
              font: "inherit", letterSpacing: "inherit", lineHeight: "inherit", color: "var(--text)", background: "transparent",
              border: "none", borderBottom: "1px solid var(--border)", padding: 0, margin: 0, width: "100%", minWidth: 0, outline: "none",
            }}
          />
        ) : (
          <span
            role="button"
            tabIndex={0}
            title={`Rename ${label}`}
            onClick={() => setEditing(true)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setEditing(true))}
            style={{ cursor: "text", minWidth: 0 }}
          >
            {value}
          </span>
        )}
      </h1>
      <span style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--quiet)" }}>
        {editing ? (
          <span role={empty ? "alert" : undefined}>{empty ? "A name is needed." : "Enter to save, Escape to cancel."}</span>
        ) : (
          <button type="button" className="link-btn" onClick={() => setEditing(true)} style={{ minHeight: 32, fontSize: 13 }}>
            Rename
          </button>
        )}
      </span>
    </div>
  );
}
