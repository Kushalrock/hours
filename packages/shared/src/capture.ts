// Capture helpers: splitting one spoken sentence into several tasks, and fuzzy matching for search.

/**
 * Split one spoken or typed sentence into separate task lines.
 * Splits on " and then ", " and also ", ";" and newlines. Empty parts are dropped.
 */
export function splitSpoken(text: string): string[] {
  return text
    .split(/\s+and\s+then\s+|\s+and\s+also\s+|;|\r?\n/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isSubsequence(a: string, b: string): boolean {
  let i = 0;
  for (const ch of b) if (ch === a[i]) i++;
  return i === a.length;
}

/**
 * Score how well `query` matches `text`, higher is better; null when it does not match at all.
 * Exact > prefix > word start > substring > every word found > letters in order.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (t.split(/[\s\-_/]+/).some((w) => w.startsWith(q))) return 60;
  if (t.includes(q)) return 45;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => t.includes(w))) return 35;
  if (q.length >= 2 && isSubsequence(q.replace(/\s+/g, ""), t)) return 10;
  return null;
}
