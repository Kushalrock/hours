// The Hours mark: two stems are the edges of the day, the crossbar is the day line,
// and a dot just past the middle is now.

import { useTheme } from "../theme/theme.tsx";

export function Mark({ size = 40 }: { size?: number }) {
  const { tokens, study } = useTheme();
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="Hours">
      <rect x="33" y="22" width="12" height="76" rx="6" fill={tokens.text} />
      <rect x="75" y="22" width="12" height="76" rx="6" fill={tokens.text} />
      <rect x="10" y="57" width="100" height="6" rx="3" fill={tokens.text} />
      <circle cx="64" cy="60" r="11" fill={study ? tokens.personal : tokens.work} stroke={tokens.ground} strokeWidth="5" />
    </svg>
  );
}

export function Wordmark({ size = 40 }: { size?: number }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: size * 0.24 }}>
      <Mark size={size} />
      <span className="serif" style={{ fontSize: size * 0.95, fontWeight: 300, letterSpacing: "-0.02em", lineHeight: 1 }}>
        Hours
      </span>
    </span>
  );
}
