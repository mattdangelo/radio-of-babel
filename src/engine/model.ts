// The model says how likely each next choice is, given what came before.
// It is built from counts of what real folk tunes do (see scripts/train.ts),
// blended across several context lengths with Witten-Bell smoothing.
//
// Everything here uses only + - * / on numbers, which JavaScript defines
// exactly (IEEE 754), so every browser computes the same probabilities and
// every address plays the same tune everywhere.

import { COPY_TOKENS, METERS, eventCount, type PitchRange } from "./vocab.ts";

/** One context's counts: [total, distinct, symbol, count, symbol, count, ...]. */
export type ContextCounts = number[];

export interface ModelData {
  edition: number;
  pitch: PitchRange;
  meterCounts: number[];
  /** copyCounts[bar][token] */
  copyCounts: number[][];
  /** Event contexts from least to most specific; see Model.eventProbs. */
  levels: Record<string, ContextCounts>[];
}

export interface EventContext {
  meter: number;
  bar: number;
  /** Ticks since the start of the bar. */
  pos: number;
  /** The previous two events, -1 at the start of the tune. */
  prev1: number;
  prev2: number;
}

/** Bars that open (0), close (2) or sit inside (1) an eight-bar phrase. */
export function phraseFlag(bar: number): number {
  const b = bar % 8;
  return b === 0 ? 0 : b === 7 ? 2 : 1;
}

/** The context keys for each level, least specific first. */
export function contextKeys(c: EventContext): string[] {
  const f = phraseFlag(c.bar);
  return [
    `${c.meter}`,
    `${f}|${c.meter}|${c.pos}`,
    `${f}|${c.meter}|${c.pos}|${c.prev1}`,
    `${c.meter}|${c.pos}|${c.prev1}|${c.prev2}`,
  ];
}

export class Model {
  readonly data: ModelData;
  readonly events: number;

  constructor(data: ModelData) {
    this.data = data;
    this.events = eventCount(data.pitch);
  }

  /** Probability of each event (note or rest) coming next. */
  eventProbs(c: EventContext): Float64Array {
    const n = this.events;
    const p = new Float64Array(n).fill(1 / n);
    const keys = contextKeys(c);
    for (let level = 0; level < keys.length; level++) {
      const counts = this.data.levels[level][keys[level]];
      if (!counts) continue;
      const total = counts[0];
      const distinct = counts[1];
      const denom = total + distinct;
      for (let e = 0; e < n; e++) p[e] = (distinct * p[e]) / denom;
      for (let i = 2; i < counts.length; i += 2) p[counts[i]] += counts[i + 1] / denom;
    }
    return p;
  }

  /** Probability of a new bar or of each kind of repeat at this bar. */
  copyProbs(bar: number): Float64Array {
    return laplace(this.data.copyCounts[bar] ?? new Array(COPY_TOKENS).fill(0));
  }

  meterProbs(): Float64Array {
    return laplace(this.data.meterCounts.slice(0, METERS.length));
  }
}

function laplace(counts: number[]): Float64Array {
  let total = 0;
  for (const c of counts) total += c + 1;
  return Float64Array.from(counts, (c) => (c + 1) / total);
}
