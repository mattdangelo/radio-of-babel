// Things derived from a song without using any of its address: the mode it is
// in, chords to accompany it, its voice and tempo, and names for the dial.
// Because they are worked out from the notes, they add nothing to the address.

import type { Model } from "./model.ts";
import { playedPitch, type Choice, type Song, type Walker } from "./song.ts";
import { COPY_BACK, DURATIONS, METERS, eventPitch, eventTicks } from "./vocab.ts";

const SHARP_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLAT_NAMES = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];

/** Semitones from the normalized key to the key the song plays in (-6..5). */
export function keyOffset(key: number): number {
  return ((key + 6) % 12) - 6;
}

/** Note names suited to a song's key (flats for flat keys). */
export function noteNames(key: number): string[] {
  const major = ((key % 12) + 12) % 12; // the major key sharing the signature
  return [5, 10, 3, 8, 1].includes(major) ? FLAT_NAMES : SHARP_NAMES;
}

export function pitchName(midi: number, key: number, octave = true): string {
  const name = noteNames(key)[((midi % 12) + 12) % 12];
  return octave ? `${name}${Math.floor(midi / 12) - 1}` : name;
}

const MODES: Record<number, string> = { 0: "major", 9: "minor", 2: "dorian", 7: "mixolydian", 4: "phrygian", 5: "lydian" };

/** The pitch class (normalized) a song comes home to: its last note. */
export function homeClass(model: Model, song: Song): number {
  const notes = song.bars.flat();
  for (let i = notes.length - 1; i >= 0; i--) {
    const p = eventPitch(model.data.pitch, notes[i]);
    if (p !== null) {
      const pc = p % 12;
      return pc in MODES ? pc : 0;
    }
  }
  return 0;
}

/** For example "D dorian". */
export function keyName(model: Model, song: Song): string {
  const home = homeClass(model, song);
  return `${pitchName(home + keyOffset(song.key) + 120, song.key, false)} ${MODES[home]}`;
}

export interface Chord {
  /** Ticks from the start of the song. */
  start: number;
  ticks: number;
  /** Played pitch class of the root. */
  root: number;
  minor: boolean;
}

// Chords available in the normalized key (no sharps or flats), plus two
// borrowed majors for the raised notes common in minor and dorian tunes.
const CHORDS = [
  { root: 0, minor: false }, { root: 7, minor: false }, { root: 5, minor: false }, { root: 9, minor: true },
  { root: 2, minor: true }, { root: 4, minor: true }, { root: 4, minor: false }, { root: 2, minor: false },
];
const HOME_CHORD: Record<number, number> = { 0: 0, 9: 3, 2: 4, 7: 1, 4: 5, 5: 2 };

function tones(c: { root: number; minor: boolean }): number[] {
  return [c.root, (c.root + (c.minor ? 3 : 4)) % 12, (c.root + 7) % 12];
}

/** Pick a chord for each half bar (4/4) or bar (other meters) that fits the melody. */
export function harmonize(model: Model, song: Song): Chord[] {
  const meter = METERS[song.meter];
  const span = meter.ticks === 48 ? 24 : meter.ticks;
  const home = homeClass(model, song);
  const notes: { start: number; ticks: number; pc: number | null }[] = [];
  let t = 0;
  for (const bar of song.bars) {
    for (const e of bar) {
      const p = eventPitch(model.data.pitch, e);
      notes.push({ start: t, ticks: eventTicks(e), pc: p === null ? null : p % 12 });
      t += eventTicks(e);
    }
  }
  const total = t;
  const chords: Chord[] = [];
  let prev = HOME_CHORD[home];
  for (let start = 0; start < total; start += span) {
    const last = start + span >= total;
    let best = HOME_CHORD[home];
    if (!last) {
      let bestScore = -Infinity;
      CHORDS.forEach((c, i) => {
        const ts = tones(c);
        let score = i === HOME_CHORD[home] ? 1 : 0;
        if (i === prev) score += 0.5;
        if (i >= 6) score -= 2; // borrowed chords only when the melody asks for them
        for (const n of notes) {
          const a = Math.max(n.start, start);
          const b = Math.min(n.start + n.ticks, start + span);
          if (b <= a || n.pc === null) continue;
          const strong = n.start === start ? 2 : (n.start - start) % meter.beat === 0 ? 1.5 : 1;
          score += ts.includes(n.pc) ? (b - a) * strong : -(b - a) * strong * 0.6;
        }
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      });
    }
    prev = best;
    const c = CHORDS[best];
    chords.push({ start, ticks: span, root: (((c.root + keyOffset(song.key)) % 12) + 12) % 12, minor: c.minor });
  }
  return chords;
}

export function chordName(c: Chord, key: number): string {
  return pitchName(c.root + 120, key, false) + (c.minor ? "m" : "");
}

/** A simple stable hash of a string. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const VOICES = ["fiddle", "whistle", "harp", "accordion"] as const;
export type Voice = (typeof VOICES)[number];

/** Each station's voice and tempo come from its address. */
export function stationSound(address: string, song: Song): { voice: Voice; secondsPerTick: number } {
  const h = hash(address);
  const meter = METERS[song.meter];
  const factor = 0.9 + ((h >>> 8) % 1000) / 1000 * 0.2;
  return { voice: VOICES[h % VOICES.length], secondsPerTick: (meter.barSeconds * factor) / meter.ticks };
}

const DURATION_NAMES: Record<number, string> = {
  3: "sixteenth", 4: "triplet", 6: "eighth", 9: "dotted eighth", 12: "quarter",
  18: "dotted quarter", 24: "half", 36: "dotted half", 48: "whole",
};

/** A short label for one option of a choice, for the dial. */
export function symbolLabel(model: Model, walker: Walker, choice: Choice, symbol: number): string {
  if (choice.kind === "meter") return METERS[symbol].name;
  if (choice.kind === "key") return `key ${pitchName(keyOffset(symbol) + 120, symbol, false)}`;
  if (choice.kind === "copy") {
    if (symbol === 0) return "new bar";
    return `repeat bar ${walker.bars.length - COPY_BACK[symbol - 1] + 1}`;
  }
  const song = { meter: walker.meter, key: walker.key, bars: [] };
  const p = playedPitch(model, song, symbol);
  const d = DURATION_NAMES[DURATIONS[symbol % DURATIONS.length]];
  return `${p === null ? "rest" : pitchName(p, walker.key)} ${d}`;
}

/** What a choice is deciding, for example "note 2 of bar 3". */
export function choiceLabel(walker: Walker, choice: Choice): string {
  if (choice.kind === "meter") return "the time signature";
  if (choice.kind === "key") return "the key";
  if (choice.kind === "copy") return `whether bar ${walker.bars.length + 1} is new or a repeat`;
  return `note ${(walker.current?.length ?? 0) + 1} of bar ${walker.bars.length + 1}`;
}
