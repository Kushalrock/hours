// Soft circle: outline when open, filled and quiet when done.

export function SoftCircle({
  done,
  next,
  small,
  label,
  onToggle,
}: {
  done: boolean;
  next?: boolean;
  small?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="circle-btn"
      aria-label={done ? `Mark ${label} not done` : `Mark ${label} done`}
      aria-pressed={done}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <span className={`circle${done ? " done" : ""}${next && !done ? " next" : ""}${small ? " small" : ""}`} />
    </button>
  );
}
