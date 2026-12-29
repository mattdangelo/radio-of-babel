// The alphabet of the radio: what a tune is made of.
//
// Time is measured in ticks of 1/48 of a whole note, so that both straight
// sixteenths (3 ticks) and triplet eighths (4 ticks) are whole numbers.

export const TICKS_PER_WHOLE = 48;

/** Every note or rest lasts one of these many ticks. */
export const DURATIONS = [3, 4, 6, 9, 12, 18, 24, 36, 48] as const;

export interface Meter {
  name: string;
  /** Ticks in one bar. */
  ticks: number;
  /** Ticks in one beat, for accompaniment. */
  beat: number;
  /** Seconds per bar at a relaxed playing speed. */
  barSeconds: number;
}

export const METERS: readonly Meter[] = [
  { name: "4/4", ticks: 48, beat: 12, barSeconds: 1.9 },
  { name: "2/4", ticks: 24, beat: 12, barSeconds: 1.0 },
  { name: "3/4", ticks: 36, beat: 12, barSeconds: 1.6 },
  { name: "6/8", ticks: 36, beat: 18, barSeconds: 1.25 },
  { name: "9/8", ticks: 54, beat: 18, barSeconds: 1.85 },
];

/** A tune on the radio is always this many bars long. */
export const BARS = 16;

/**
 * Before writing a new bar, the tune may instead repeat an earlier one.
 * Token 0 means "a new bar"; token i means "repeat the bar COPY_BACK[i-1] bars ago".
 */
export const COPY_BACK = [1, 2, 4, 8] as const;
export const COPY_TOKENS = COPY_BACK.length + 1;

/** Normalized pitches are MIDI numbers in a key with no sharps or flats. */
export interface PitchRange {
  min: number;
  max: number;
}

/** Number of distinct pitches, plus one for the rest. */
export function pitchSlots(range: PitchRange): number {
  return range.max - range.min + 2;
}

export function eventCount(range: PitchRange): number {
  return pitchSlots(range) * DURATIONS.length;
}

/** An event is one note or rest: pitch slot 0 is a rest, slot i is pitch min+i-1. */
export function makeEvent(range: PitchRange, pitch: number | null, durIndex: number): number {
  const slot = pitch === null ? 0 : pitch - range.min + 1;
  return slot * DURATIONS.length + durIndex;
}

export function eventPitch(range: PitchRange, event: number): number | null {
  const slot = Math.floor(event / DURATIONS.length);
  return slot === 0 ? null : range.min + slot - 1;
}

export function eventDurIndex(event: number): number {
  return event % DURATIONS.length;
}

export function eventTicks(event: number): number {
  return DURATIONS[eventDurIndex(event)];
}

/** fillable[r]: can r ticks be filled exactly with DURATIONS? */
export const FILLABLE: readonly boolean[] = (() => {
  const max = 4 * TICKS_PER_WHOLE; // room for long tied notes before splitting
  const ok = [true];
  for (let r = 1; r <= max; r++) ok.push(DURATIONS.some((d) => d <= r && ok[r - d]));
  return ok;
})();

/** Split a length in ticks into DURATIONS, longest first; null if impossible. */
export function splitTicks(ticks: number): number[] | null {
  const out: number[] = [];
  let rest = ticks;
  while (rest > 0) {
    const d = [...DURATIONS].reverse().find((x) => x <= rest && FILLABLE[rest - x]);
    if (d === undefined) return null;
    out.push(d);
    rest -= d;
  }
  return out;
}
