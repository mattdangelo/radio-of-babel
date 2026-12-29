// A tune on the radio is a sequence of choices: the meter, the key, then for
// each of 16 bars either "repeat bar n" or a new bar of notes. A Walker
// presents those choices one at a time, each with integer frequencies that
// sum to TOTAL; the arithmetic coder turns them into slices of the dial.
//
// The rules make every distinct tune reachable in exactly one way:
// - a repeat is offered only if it would give a bar no earlier repeat gives;
// - a new bar may not end up identical to a bar a repeat would give;
// - a note may not leave a gap in the bar that no notes could fill.

import type { Model } from "./model.ts";
import type { Note, Tune } from "./abc.ts";
import {
  BARS, COPY_BACK, COPY_TOKENS, DURATIONS, FILLABLE, METERS,
  eventPitch, eventTicks, makeEvent,
} from "./vocab.ts";

export const TOTAL_BITS = 16;
export const TOTAL = 1 << TOTAL_BITS;
export const KEYS = 12;

export interface Song {
  meter: number;
  /** Semitones (0-11) from the normalized key to the key it plays in. */
  key: number;
  /** Each bar as a list of events. */
  bars: number[][];
}

export type ChoiceKind = "meter" | "key" | "copy" | "event";

export interface Choice {
  kind: ChoiceKind;
  /** Frequency of each symbol; 0 means not allowed here. Sums to TOTAL. */
  freqs: Uint32Array;
}

/**
 * Turn probabilities into integer frequencies summing to TOTAL. Every allowed
 * symbol gets at least 1, so every tune stays somewhere on the dial.
 * fidelity (0-10) blends the model with a uniform choice: at 0 every allowed
 * symbol is equally likely, which is the original Library of Babel.
 */
export function toFreqs(p: Float64Array, allowed: Uint8Array, fidelity: number): Uint32Array {
  const n = p.length;
  let count = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    if (allowed[i]) {
      count++;
      sum += p[i];
    }
  }
  const freqs = new Uint32Array(n);
  if (count === 0) throw new Error("no allowed symbols");
  const w = fidelity / 10;
  const budget = TOTAL - count;
  let used = 0;
  let best = -1;
  let bestQ = -1;
  for (let i = 0; i < n; i++) {
    if (!allowed[i]) continue;
    const q = sum > 0 ? (w * p[i]) / sum + (1 - w) / count : 1 / count;
    const f = 1 + Math.floor(q * budget);
    freqs[i] = f;
    used += f;
    if (q > bestQ) {
      bestQ = q;
      best = i;
    }
  }
  if (used > TOTAL) throw new Error("frequencies overflow");
  freqs[best] += TOTAL - used;
  return freqs;
}

function sameBar(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class Walker {
  readonly model: Model;
  readonly fidelity: number;
  meter = -1;
  key = -1;
  bars: number[][] = [];
  /** The bar being written, or null between bars. */
  current: number[] | null = null;
  ticks = 0;
  history: number[] = [];

  constructor(model: Model, fidelity: number) {
    this.model = model;
    this.fidelity = fidelity;
  }

  clone(): Walker {
    const w = new Walker(this.model, this.fidelity);
    w.meter = this.meter;
    w.key = this.key;
    w.bars = this.bars.slice();
    w.current = this.current ? this.current.slice() : null;
    w.ticks = this.ticks;
    w.history = this.history.slice();
    return w;
  }

  get done(): boolean {
    return this.bars.length === BARS;
  }

  kind(): ChoiceKind {
    if (this.meter < 0) return "meter";
    if (this.key < 0) return "key";
    return this.current ? "event" : "copy";
  }

  /** Copy tokens allowed at the current bar. */
  copyAllowed(): Uint8Array {
    const allowed = new Uint8Array(COPY_TOKENS);
    allowed[0] = 1;
    const i = this.bars.length;
    const offered: number[][] = [];
    COPY_BACK.forEach((back, t) => {
      if (i - back < 0) return;
      const bar = this.bars[i - back];
      if (offered.some((o) => sameBar(o, bar))) return;
      offered.push(bar);
      allowed[t + 1] = 1;
    });
    return allowed;
  }

  choice(): Choice {
    const kind = this.kind();
    if (kind === "meter") {
      return { kind, freqs: toFreqs(this.model.meterProbs(), new Uint8Array(METERS.length).fill(1), this.fidelity) };
    }
    if (kind === "key") {
      const p = new Float64Array(KEYS).fill(1 / KEYS);
      return { kind, freqs: toFreqs(p, new Uint8Array(KEYS).fill(1), this.fidelity) };
    }
    if (kind === "copy") {
      return { kind, freqs: toFreqs(this.model.copyProbs(this.bars.length), this.copyAllowed(), this.fidelity) };
    }
    const n = this.model.events;
    const remaining = METERS[this.meter].ticks - this.ticks;
    const allowed = new Uint8Array(n);
    const bar = this.bars.length;
    const repeats = COPY_BACK.filter((b) => bar - b >= 0).map((b) => this.bars[bar - b]);
    for (let e = 0; e < n; e++) {
      const d = eventTicks(e);
      if (d > remaining || !FILLABLE[remaining - d]) continue;
      if (d === remaining) {
        const finished = [...this.current!, e];
        if (repeats.some((r) => sameBar(r, finished))) continue;
      }
      allowed[e] = 1;
    }
    const h = this.history;
    const p = this.model.eventProbs({
      meter: this.meter,
      bar,
      pos: this.ticks,
      prev1: h.length > 0 ? h[h.length - 1] : -1,
      prev2: h.length > 1 ? h[h.length - 2] : -1,
    });
    return { kind, freqs: toFreqs(p, allowed, this.fidelity) };
  }

  apply(symbol: number): void {
    const kind = this.kind();
    if (kind === "meter") this.meter = symbol;
    else if (kind === "key") this.key = symbol;
    else if (kind === "copy") {
      if (symbol === 0) {
        this.current = [];
        this.ticks = 0;
      } else {
        const bar = this.bars[this.bars.length - COPY_BACK[symbol - 1]];
        this.bars.push(bar);
        this.history.push(...bar);
      }
    } else {
      this.current!.push(symbol);
      this.history.push(symbol);
      this.ticks += eventTicks(symbol);
      if (this.ticks === METERS[this.meter].ticks) {
        this.bars.push(this.current!);
        this.current = null;
      }
    }
  }

  song(): Song {
    if (!this.done) throw new Error("tune not finished");
    return { meter: this.meter, key: this.key, bars: this.bars };
  }
}

/** The choices that spell out a song, in order. Throws if the song is not a valid tune. */
export function songSymbols(model: Model, song: Song): number[] {
  const w = new Walker(model, 10);
  const out: number[] = [];
  const take = (s: number) => {
    out.push(s);
    w.apply(s);
  };
  take(song.meter);
  take(song.key);
  for (let i = 0; i < BARS; i++) {
    const bar = song.bars[i];
    const allowed = w.copyAllowed();
    let token = 0;
    COPY_BACK.forEach((back, t) => {
      if (token === 0 && allowed[t + 1] && sameBar(w.bars[i - back], bar)) token = t + 1;
    });
    take(token);
    if (token === 0) for (const e of bar) take(e);
  }
  return out;
}

/**
 * Turn a parsed tune into a radio song: first 16 bars (filling out a shorter
 * tune), pitches folded into range. key is the semitone shift that takes the
 * normalized tune back to the key it was written in.
 */
export function tuneToSong(model: Model, tune: Tune): Song {
  const range = model.data.pitch;
  const fold = (p: number) => {
    while (p < range.min) p += 12;
    while (p > range.max) p -= 12;
    return p;
  };
  const toEvents = (bar: Note[]) =>
    bar.map((n) => makeEvent(range, n.pitch === null ? null : fold(n.pitch), (DURATIONS as readonly number[]).indexOf(n.ticks)));
  // A short tune is repeated whole as often as it fits, then its last bars
  // fill the rest, so the song always ends on the tune's real ending.
  const n = tune.bars.length;
  const whole = n >= BARS ? BARS : Math.floor(BARS / n) * n;
  const bars: number[][] = [];
  for (let i = 0; i < BARS; i++) bars.push(toEvents(tune.bars[i < whole ? i % n : n - (BARS - whole) + (i - whole)]));
  return { meter: tune.meter, key: ((-tune.shift % 12) + 12) % 12, bars };
}

/** Playing pitch (MIDI) of an event in a song, or null for a rest. */
export function playedPitch(model: Model, song: Song, event: number): number | null {
  const p = eventPitch(model.data.pitch, event);
  return p === null ? null : p + (((song.key + 6) % 12) - 6);
}
