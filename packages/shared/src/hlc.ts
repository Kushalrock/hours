// Hybrid logical clock. Format: `<ms 13 digits>-<counter 4 hex>-<node>`.
// String comparison gives the causal order, so it can be stored and compared as text.

import type { HLC } from "./types.ts";

export interface HlcState {
  ms: number;
  counter: number;
  node: string;
}

export function formatHlc(s: HlcState): HLC {
  return `${String(s.ms).padStart(13, "0")}-${s.counter.toString(16).padStart(4, "0")}-${s.node}`;
}

export function parseHlc(h: HLC): HlcState {
  const [ms, counter, ...node] = h.split("-");
  return { ms: Number(ms), counter: parseInt(counter ?? "0", 16), node: node.join("-") };
}

export class Clock {
  private state: HlcState;

  constructor(node: string, last?: HLC | null) {
    this.state = last ? { ...parseHlc(last), node } : { ms: 0, counter: 0, node };
  }

  /** New timestamp for a local change. */
  now(wall = Date.now()): HLC {
    if (wall > this.state.ms) {
      this.state = { ms: wall, counter: 0, node: this.state.node };
    } else {
      this.state = { ...this.state, counter: this.state.counter + 1 };
    }
    return formatHlc(this.state);
  }

  /** Merge a remote timestamp so later local stamps sort after it. */
  receive(remote: HLC, wall = Date.now()): void {
    const r = parseHlc(remote);
    const ms = Math.max(wall, r.ms, this.state.ms);
    let counter = 0;
    if (ms === this.state.ms && ms === r.ms) counter = Math.max(this.state.counter, r.counter) + 1;
    else if (ms === this.state.ms) counter = this.state.counter + 1;
    else if (ms === r.ms) counter = r.counter + 1;
    this.state = { ms, counter, node: this.state.node };
  }

  get last(): HLC {
    return formatHlc(this.state);
  }
}

export function maxHlc(a: HLC | undefined, b: HLC | undefined): HLC | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}
