// Assistant-written parts of Review: the summary sentence and the "Noticed" patterns.
//
// The Review screen calls useReviewInsights() with `enabled` true only when the assistant is on.
// Results are cached per period for this session so moving between periods does not spend requests.
// Any failure falls back to the template summary and hides "Noticed"; `error` carries a calm line
// saying why (a refused key, a used-up free limit), so the screen can show it quietly.

import { useCallback, useEffect, useState } from "react";
import type { DateStr, SentenceSegment } from "@hours/shared";
import { assistantFailure, plan } from "./assistant.ts";

export interface ReviewInsightsRequest {
  period: "day" | "week" | "month";
  from: DateStr;
  to: DateStr;
}

export interface ReviewInsights {
  /** Assistant-written summary. Null means use the template summary. */
  summary: SentenceSegment[] | null;
  /** Patterns for the "Noticed" section, one sentence each. Empty hides the section. */
  noticed: string[];
  /** Ask the assistant to write the summary again. Omit to hide the "Rewrite" link. */
  rewrite?: () => void;
  loading?: boolean;
  /** Why the assistant's summary is missing, when it failed. Null otherwise. */
  error?: string | null;
}

interface Cached {
  summary: string | null;
  noticed: string[];
  error?: string | null;
}

const cache = new Map<string, Cached>();

async function fetchInsights(req: ReviewInsightsRequest): Promise<Cached> {
  const [s, n] = await Promise.allSettled([
    plan("review_summary", { from: req.from, to: req.to }),
    plan("noticed", { from: req.from, to: req.to }),
  ]);
  const summary = s.status === "fulfilled" && s.value.reply?.trim() ? s.value.reply.trim() : null;
  const notes = n.status === "fulfilled" ? (n.value.notes ?? []) : [];
  // "Nothing stands out" style replies hide the section.
  const noticed = notes.filter((l) => !/nothing (stands out|to note|notable)/i.test(l));
  const failed = s.status === "rejected" ? s.reason : null;
  return { summary, noticed, error: failed ? assistantFailure(failed).message : null };
}

export function useReviewInsights(req: ReviewInsightsRequest, enabled: boolean): ReviewInsights {
  const key = `${req.period}:${req.from}:${req.to}`;
  const [state, setState] = useState<Cached | null>(() => cache.get(key) ?? null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const hit = cache.get(key);
    if (hit) {
      setState(hit);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchInsights(req)
      .then((r) => {
        // Failures are not cached, so the next visit tries again.
        if (!r.error) cache.set(key, r);
        if (!cancelled) setState(r);
      })
      .catch(() => {
        if (!cancelled) setState({ summary: null, noticed: [], error: assistantFailure(null).message });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, nonce]);

  const rewrite = useCallback(() => {
    cache.delete(key);
    setNonce((n) => n + 1);
  }, [key]);

  if (!enabled) return { summary: null, noticed: [] };
  return {
    summary: state?.summary ? [{ text: state.summary }] : null,
    noticed: state?.noticed ?? [],
    rewrite: state?.summary || state?.error ? rewrite : undefined,
    loading,
    error: state?.error ?? null,
  };
}
