import type { Chip } from "@hours/shared";

/** Solid chips for what was typed, dashed chips for defaults. */
export function Chips({ chips, onChipClick }: { chips: Chip[]; onChipClick?: (c: Chip) => void }) {
  return (
    <>
      {chips.map((c, i) => (
        <button
          key={`${c.kind}-${i}`}
          type="button"
          className={`chip ${c.source}`}
          onClick={onChipClick ? () => onChipClick(c) : undefined}
          title={c.source === "default" ? "Filled in from your defaults. Tap to change." : undefined}
        >
          {c.label}
        </button>
      ))}
    </>
  );
}
