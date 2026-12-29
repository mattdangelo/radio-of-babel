// A small ABC notation reader: enough for folk tunes like the Nottingham
// database and tunes people paste in. It keeps the melody only, plays each
// part once (first endings are skipped), and returns whole bars.
//
// Pitches are normalized: the tune is transposed so its key signature has no
// sharps or flats (G major becomes C major, E minor becomes A minor).

import { METERS, TICKS_PER_WHOLE, splitTicks } from "./vocab.ts";

export interface Note {
  /** Normalized MIDI pitch, or null for a rest. */
  pitch: number | null;
  ticks: number;
}

export interface Tune {
  title: string;
  /** Index into METERS. */
  meter: number;
  /** Complete bars, every note a length from DURATIONS. */
  bars: Note[][];
  /** Semitones added to the written pitches to normalize them. */
  shift: number;
}

export class AbcError extends Error {}

const LETTER_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_SHARPS: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7,
  F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
};
const MODE_OFFSET: Record<string, number> = {
  "": 0, maj: 0, ion: 0, m: -3, min: -3, aeo: -3, dor: -2, mix: -1, phr: -4, lyd: 1, loc: -5,
};
const SHARP_ORDER = "FCGDAEB";

/** Sharps (positive) or flats (negative) in the signature of an ABC key field. */
export function keySharps(field: string): number {
  const k = field.trim().split(/\s+/)[0] ?? "";
  if (k === "" || k.toLowerCase() === "none") return 0;
  const m = /^([A-G])([#b]?)([A-Za-z]*)$/.exec(k);
  if (!m) throw new AbcError(`unsupported key "${k}"`);
  const tonic = m[1] + m[2];
  const mode = m[3].toLowerCase().slice(0, 3);
  const base = MAJOR_SHARPS[tonic];
  const offset = MODE_OFFSET[mode === "m" ? "m" : mode];
  if (base === undefined || offset === undefined) throw new AbcError(`unsupported key "${k}"`);
  return base + offset;
}

/** Semitone change per letter implied by a key signature. */
function signature(sharps: number): Record<string, number> {
  const sig: Record<string, number> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (sharps > 0) for (const l of SHARP_ORDER.slice(0, sharps)) sig[l] = 1;
  if (sharps < 0) for (const l of [...SHARP_ORDER].reverse().slice(0, -sharps)) sig[l] = -1;
  return sig;
}

function parseMeter(field: string): number {
  let v = field.trim();
  if (v === "C") v = "4/4";
  if (v === "C|" || v === "2/2") v = "4/4";
  const i = METERS.findIndex((m) => m.name === v);
  if (i < 0) throw new AbcError(`unsupported meter "${v}"`);
  return i;
}

function meterValue(field: string): number {
  const v = field.trim();
  if (v === "C" || v === "C|") return 1;
  const m = /^(\d+)\/(\d+)$/.exec(v);
  return m ? Number(m[1]) / Number(m[2]) : 1;
}

function parseFraction(field: string): number {
  const m = /^\s*(\d+)\/(\d+)/.exec(field);
  if (!m) throw new AbcError(`bad note length "${field}"`);
  return Number(m[1]) / Number(m[2]);
}

/** Split a file of tunes (each starting with an X: line) into separate tunes. */
export function splitTunes(text: string): string[] {
  const parts = text.split(/^(?=X:)/m).filter((p) => /^X:/m.test(p));
  return parts.length ? parts : [text];
}

interface RawNote {
  pitch: number | null;
  ticks: number;
  tiedFromPrev: boolean;
}

/**
 * Parse one tune. Header fields may be missing: a pasted fragment with no
 * M: or K: is read as 4/4 in C.
 */
export function parseTune(text: string): Tune {
  let title = "";
  let unitField = "";
  let meter = -1;
  let unit = 0;
  let sharps = 0;
  // The header runs until the K: field or the first line of music.
  let inHeader = true;

  const setMeter = (f: string) => {
    meter = parseMeter(f);
    if (!unitField) unit = meterValue(f) < 0.75 ? 1 / 16 : 1 / 8;
  };
  const setUnit = (f: string) => {
    unitField = f;
    unit = parseFraction(f);
  };

  // Lines are processed in order so that fields in the body take effect where they appear.
  type Item = { kind: "music"; text: string } | { kind: "field"; key: string; value: string };
  const items: Item[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/%.*$/, "");
    const field = /^([A-Za-z]):(.*)$/.exec(line);
    if (field) {
      const [, key, value] = field;
      if (inHeader) {
        if (key === "T" && !title) title = value.trim();
        if (key === "M") setMeter(value);
        if (key === "L") setUnit(value);
        if (key === "K") {
          sharps = keySharps(value);
          inHeader = false;
        }
      } else {
        items.push({ kind: "field", key, value });
      }
      continue;
    }
    if (inHeader && line.trim() === "") continue;
    inHeader = false;
    if (line.trim()) items.push({ kind: "music", text: line });
  }
  if (meter < 0) setMeter("4/4");
  if (!unit) unit = 1 / 8;
  const firstSharps = sharps;

  const bars: RawNote[][] = [];
  let acc: RawNote[] = [];
  let accTicks = 0;
  let accidentals: Record<string, number> = {};
  let skipping = false;
  let anyNote = false;
  let stopped = false;
  let tie = false;
  let tuplet: { left: number; p: number; q: number } | null = null;
  let broken: { factor: number } | null = null;

  const barTicks = () => METERS[meter].ticks;

  const endBar = () => {
    accidentals = {};
    if (skipping) return;
    if (accTicks === barTicks()) {
      bars.push(acc);
      acc = [];
      accTicks = 0;
    } else if (accTicks > barTicks() || (bars.length === 0 && accTicks > 0)) {
      // Too long, or the pickup before the first bar: drop it.
      acc = [];
      accTicks = 0;
    }
    // Shorter than a bar: keep it, the next bar may complete it (an ending plus a pickup).
  };

  const pushNote = (pitch: number | null, ticksExact: number) => {
    anyNote = true;
    if (skipping) {
      tie = false;
      return;
    }
    let ticks = ticksExact;
    if (tuplet) {
      ticks = (ticks * tuplet.q) / tuplet.p;
      if (--tuplet.left === 0) tuplet = null;
    }
    if (broken) {
      ticks *= 2 - broken.factor;
      broken = null;
    }
    if (!Number.isInteger(ticks)) throw new AbcError("note length too short");
    acc.push({ pitch, ticks, tiedFromPrev: tie });
    accTicks += ticks;
    tie = false;
  };

  for (const item of items) {
    if (stopped) break;
    if (item.kind === "field") {
      const { key, value } = item;
      if (key === "K") sharps = keySharps(value);
      else if (key === "L") setUnit(value);
      else if (key === "M") {
        if (anyNote) {
          if (parseMeter(value) !== meter) stopped = true;
        } else setMeter(value);
      }
      continue;
    }
    const s = item.text;
    let i = 0;
    const sig = () => signature(sharps);
    while (i < s.length && !stopped) {
      const c = s[i];
      if (c === '"') {
        const j = s.indexOf('"', i + 1);
        i = j < 0 ? s.length : j + 1;
      } else if (c === "!" || c === "+") {
        const j = s.indexOf(c, i + 1);
        i = j < 0 ? s.length : j + 1;
      } else if (c === "{") {
        const j = s.indexOf("}", i + 1);
        i = j < 0 ? s.length : j + 1;
      } else if (c === "(" && /\d/.test(s[i + 1] ?? "")) {
        const m = /^\((\d)(?::(\d)?)?(?::(\d))?/.exec(s.slice(i))!;
        const p = Number(m[1]);
        const q = m[2] ? Number(m[2]) : p === 3 ? 2 : p === 2 ? 3 : p === 4 ? 3 : 0;
        if (!q) throw new AbcError(`unsupported tuplet (${p}`);
        tuplet = { left: m[3] ? Number(m[3]) : p, p, q };
        i += m[0].length;
      } else if (c === "[" && /[A-Za-z]:/.test(s.slice(i + 1, i + 3))) {
        const j = s.indexOf("]", i);
        const f = s.slice(i + 1, j < 0 ? s.length : j);
        const key = f[0];
        const value = f.slice(2);
        if (key === "K") sharps = keySharps(value);
        else if (key === "L") setUnit(value);
        else if (key === "M" && anyNote && parseMeter(value) !== meter) stopped = true;
        i = j < 0 ? s.length : j + 1;
      } else if (c === "[" && /\d/.test(s[i + 1] ?? "")) {
        const m = /^\[(\d)[\d,\-]*/.exec(s.slice(i))!;
        skipping = m[1] === "1";
        i += m[0].length;
      } else if (c === "|" || c === ":" || (c === "[" && s[i + 1] === "|") || c === "]") {
        const m = /^[|:\[\]]+/.exec(s.slice(i))!;
        const bar = m[0];
        i += bar.length;
        endBar();
        const ending = /^\d[\d,\-]*/.exec(s.slice(i));
        if (ending) {
          // "|1" or ":|2": first endings are skipped, later endings are played.
          skipping = ending[0][0] === "1";
          i += ending[0].length;
        } else if (/\|\||\|\]|\[\||\|:|::/.test(bar)) {
          // End of a part or start of a repeat: anything skipped is over.
          skipping = false;
        }
      } else if (c === "-") {
        tie = true;
        i++;
      } else if (c === ">" || c === "<") {
        // Broken rhythm: lengthen the previous note by half, shorten the next.
        const last = acc[acc.length - 1];
        const factor = c === ">" ? 1.5 : 0.5;
        if (last && !skipping) {
          last.ticks *= factor;
          accTicks += last.ticks - last.ticks / factor;
        }
        broken = { factor };
        i++;
      } else if (/[\^_=A-Ga-gzxZ\[]/.test(c)) {
        // A note, a rest, or a chord (we keep its top note).
        let chord = false;
        let j = i;
        if (c === "[") {
          chord = true;
          j++;
        }
        let best: { pitch: number | null; len: number } | null = null;
        do {
          while (chord && /[\s\-]/.test(s[j] ?? "")) j++;
          const m = /^(\^{1,2}|_{1,2}|=)?([A-Ga-gzxZ])([',]*)(\d*(?:\/+\d*)*)/.exec(s.slice(j));
          if (!m) {
            if (chord && s[j] === "]") break;
            throw new AbcError(`can't read "${s.slice(j, j + 8)}"`);
          }
          const [whole, accStr, letter, octaves, lenStr] = m;
          j += whole.length;
          if (letter === "Z") throw new AbcError("multi-bar rests are not supported");
          const len = parseLength(lenStr);
          let pitch: number | null = null;
          if (letter !== "z" && letter !== "x") {
            const upper = letter.toUpperCase();
            let midi = 60 + LETTER_SEMITONES[upper] + (letter === upper ? 0 : 12);
            for (const o of octaves) midi += o === "'" ? 12 : -12;
            const slot = `${upper}${midi}`;
            if (accStr) {
              accidentals[slot] = accStr === "=" ? 0 : (accStr[0] === "^" ? 1 : -1) * accStr.length;
            }
            midi += accidentals[slot] ?? sig()[upper];
            pitch = midi;
          }
          if (!best || (pitch !== null && (best.pitch === null || pitch > best.pitch))) best = { pitch, len };
        } while (chord && s[j] !== "]" && j < s.length);
        if (chord) {
          j++; // the closing ]
          const lm = /^\d*(?:\/+\d*)*/.exec(s.slice(j))!;
          if (best && lm[0]) best.len *= parseLength(lm[0]);
          j += lm[0].length;
        }
        if (best) pushNote(best.pitch, unit * best.len * TICKS_PER_WHOLE);
        i = j;
      } else {
        i++; // spaces, slurs, decorations, line continuations
      }
    }
  }
  endBar();

  return finish(title, meter, bars, firstSharps);
}

function parseLength(s: string): number {
  if (!s) return 1;
  const m = /^(\d*)((?:\/+\d*)*)$/.exec(s);
  if (!m) throw new AbcError(`bad length "${s}"`);
  let v = m[1] ? Number(m[1]) : 1;
  for (const part of m[2].match(/\/+\d*/g) ?? []) {
    const slashes = /^\/+/.exec(part)![0].length;
    const d = part.slice(slashes);
    v /= d ? Number(d) * 2 ** (slashes - 1) : 2 ** slashes;
  }
  return v;
}

function finish(title: string, meter: number, raw: RawNote[][], sharps: number): Tune {
  // Merge tied notes within a bar, then split every length into DURATIONS.
  const bars: Note[][] = [];
  for (const bar of raw) {
    const merged: { pitch: number | null; ticks: number }[] = [];
    for (const n of bar) {
      const prev = merged[merged.length - 1];
      if (n.tiedFromPrev && prev && prev.pitch === n.pitch) prev.ticks += n.ticks;
      else merged.push({ pitch: n.pitch, ticks: n.ticks });
    }
    const out: Note[] = [];
    for (const n of merged) {
      if (!Number.isInteger(n.ticks)) throw new AbcError("note length too short");
      const parts = splitTicks(n.ticks);
      if (!parts) throw new AbcError("unsupported note length");
      for (const t of parts) out.push({ pitch: n.pitch, ticks: t });
    }
    bars.push(out);
  }
  if (bars.length === 0) throw new AbcError("no complete bars");

  // Transpose to no sharps or flats, choosing the octave that keeps the tune near C5.
  const base = (((-7 * sharps) % 12) + 12) % 12; // 0..11
  const pitches = bars.flat().flatMap((n) => (n.pitch === null ? [] : [n.pitch])).sort((a, b) => a - b);
  const median = pitches.length ? pitches[pitches.length >> 1] : 72;
  let shift = base;
  for (const s of [base - 12, base, base + 12]) if (Math.abs(median + s - 72) < Math.abs(median + shift - 72)) shift = s;
  for (const bar of bars) for (const n of bar) if (n.pitch !== null) n.pitch += shift;

  return { title, meter, bars, shift };
}
