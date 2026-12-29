// The dial is the interval [0, 1). Each choice in a tune splits the current
// slice of the dial in proportion to the choice frequencies, so a tune owns a
// slice whose width is exactly its probability. Because every frequency table
// sums to 2^16, every slice boundary is a binary fraction and all of this is
// exact BigInt arithmetic: no rounding, no limit on how far you can zoom.
//
// A position on the dial is a binary fraction X / 2^bits.
// An address is the shortest binary fraction inside a tune's slice, written
// in Crockford base 32: one address per tune, never more than about one bit
// longer than the tune's information content, -log2 P(tune).

import { TOTAL_BITS, Walker, type Choice } from "./song.ts";

/** A slice of the dial: [low, low + width) / 2^scale. */
export interface Slice {
  low: bigint;
  width: bigint;
  scale: number;
}

export interface Position {
  value: bigint;
  bits: number;
}

export const FULL: Slice = { low: 0n, width: 1n, scale: 0 };

export function cumulative(freqs: Uint32Array): Uint32Array {
  const cum = new Uint32Array(freqs.length + 1);
  for (let i = 0; i < freqs.length; i++) cum[i + 1] = cum[i] + freqs[i];
  return cum;
}

/** The part of a slice that a symbol takes. */
export function narrow(s: Slice, cum: Uint32Array, symbol: number): Slice {
  const f = cum[symbol + 1] - cum[symbol];
  if (f === 0) throw new Error("symbol not allowed here");
  return {
    low: (s.low << BigInt(TOTAL_BITS)) + s.width * BigInt(cum[symbol]),
    width: s.width * BigInt(f),
    scale: s.scale + TOTAL_BITS,
  };
}

/** Which symbol of a choice a dial position falls in. */
export function symbolAt(s: Slice, cum: Uint32Array, x: Position): number {
  // q = floor((x - low) * TOTAL / width), all at a common scale.
  const num = ((x.value << BigInt(s.scale)) - (s.low << BigInt(x.bits))) << BigInt(TOTAL_BITS);
  const den = s.width << BigInt(x.bits);
  if (num < 0n || num >= den << BigInt(TOTAL_BITS)) throw new Error("position outside slice");
  const q = Number(num / den);
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= q) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface Step {
  choice: Choice;
  symbol: number;
  /** The slice before this choice was made. */
  before: Slice;
  /** The walker before this choice was made. */
  walker: Walker;
}

/** Read the tune at a dial position, keeping every step for the dial display. */
export function readAt(start: Walker, x: Position): { walker: Walker; slice: Slice; steps: Step[] } {
  const w = start.clone();
  let slice = FULL;
  const steps: Step[] = [];
  while (!w.done) {
    const choice = w.choice();
    const cum = cumulative(choice.freqs);
    const symbol = symbolAt(slice, cum, x);
    steps.push({ choice, symbol, before: slice, walker: w.clone() });
    slice = narrow(slice, cum, symbol);
    w.apply(symbol);
  }
  return { walker: w, slice, steps };
}

/** The slice of the dial that a sequence of choices owns. */
export function sliceOf(start: Walker, symbols: readonly number[]): Slice {
  const w = start.clone();
  let slice = FULL;
  for (const s of symbols) {
    slice = narrow(slice, cumulative(w.choice().freqs), s);
    w.apply(s);
  }
  if (!w.done) throw new Error("symbols do not make a whole tune");
  return slice;
}

/** The shortest binary fraction in a slice. */
export function shortest(s: Slice): Position {
  const fits = (k: number): bigint | null => {
    const shift = BigInt(s.scale - k);
    const m = (s.low + (1n << shift) - 1n) >> shift;
    return m << shift < s.low + s.width ? m : null;
  };
  let lo = 0;
  let hi = s.scale;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid) !== null) hi = mid;
    else lo = mid + 1;
  }
  return { value: fits(lo)!, bits: lo };
}

/** Width of a slice in bits: -log2(width). */
export function sliceBits(s: Slice): number {
  const len = s.width.toString(2).length;
  const top = Number(s.width >> BigInt(Math.max(0, len - 53)));
  return s.scale - (Math.log2(top) + Math.max(0, len - 53));
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function formatAddress(x: Position): string {
  const pad = (5 - (x.bits % 5)) % 5;
  const total = x.bits + pad;
  const v = x.value << BigInt(pad);
  let out = "";
  for (let i = total - 5; i >= 0; i -= 5) out += ALPHABET[Number((v >> BigInt(i)) & 31n)];
  return out.replace(/0+$/, "");
}

export function parseAddress(text: string): Position {
  const clean = text.trim().toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  let value = 0n;
  for (const c of clean) {
    const d = ALPHABET.indexOf(c);
    if (d < 0) throw new Error(`"${c}" is not in an address`);
    value = (value << 5n) | BigInt(d);
  }
  return { value, bits: clean.length * 5 };
}
