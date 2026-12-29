// Builds src/engine/model.json from the Nottingham tunes in data/nottingham.
// Run `npm run fetch-data` first.
//
// Retraining changes the map of the dial, so every address would play a
// different tune: bump EDITION when you do it on purpose.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseTune, splitTunes, type Tune } from "../src/engine/abc.ts";
import { Model, contextKeys, type ModelData } from "../src/engine/model.ts";
import { Walker, songSymbols, tuneToSong } from "../src/engine/song.ts";
import { BARS, COPY_TOKENS, METERS } from "../src/engine/vocab.ts";

const EDITION = 1;
const DIR = "data/nottingham";

const tunes: Tune[] = [];
let failed = 0;
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".abc")).sort()) {
  for (const text of splitTunes(readFileSync(`${DIR}/${file}`, "utf8"))) {
    try {
      const t = parseTune(text);
      if (t.bars.length >= 8) tunes.push(t);
    } catch {
      failed++;
    }
  }
}

// Pitch range: cover 99.8% of notes, then drop tunes that stray outside it.
const pitches = tunes.flatMap((t) => t.bars.flat().flatMap((n) => (n.pitch === null ? [] : [n.pitch]))).sort((a, b) => a - b);
const pitch = {
  min: pitches[Math.floor(pitches.length * 0.001)],
  max: pitches[Math.floor(pitches.length * 0.999)],
};
const inRange = tunes.filter((t) =>
  t.bars.slice(0, BARS).every((b) => b.every((n) => n.pitch === null || (n.pitch >= pitch.min && n.pitch <= pitch.max))),
);

const data: ModelData = {
  edition: EDITION,
  pitch,
  meterCounts: new Array(METERS.length).fill(0),
  copyCounts: Array.from({ length: BARS }, () => new Array(COPY_TOKENS).fill(0)),
  levels: [{}, {}, {}, {}],
};
const model = new Model(data);
const levelMaps = data.levels.map(() => new Map<string, Map<number, number>>());

for (const tune of inRange) {
  data.meterCounts[tune.meter]++;
  // Only the bars the tune really has: a short tune is not looped for training.
  const real = Math.min(BARS, tune.bars.length);
  const song = tuneToSong(model, tune);
  const symbols = songSymbols(model, song);
  const w = new Walker(model, 10);
  for (const s of symbols) {
    if (w.bars.length >= real) break;
    const kind = w.kind();
    if (kind === "copy") data.copyCounts[w.bars.length][s]++;
    if (kind === "event") {
      const h = w.history;
      const keys = contextKeys({
        meter: w.meter,
        bar: w.bars.length,
        pos: w.ticks,
        prev1: h.length > 0 ? h[h.length - 1] : -1,
        prev2: h.length > 1 ? h[h.length - 2] : -1,
      });
      keys.forEach((key, level) => {
        const m = levelMaps[level].get(key) ?? new Map<number, number>();
        m.set(s, (m.get(s) ?? 0) + 1);
        levelMaps[level].set(key, m);
      });
    }
    w.apply(s);
  }
}

levelMaps.forEach((map, level) => {
  for (const key of [...map.keys()].sort()) {
    const m = map.get(key)!;
    const entries = [...m.entries()].sort((a, b) => a[0] - b[0]);
    const total = entries.reduce((s, [, c]) => s + c, 0);
    data.levels[level][key] = [total, entries.length, ...entries.flat()];
  }
});

writeFileSync("src/engine/model.json", JSON.stringify(data));
console.log(
  `${inRange.length} tunes used (${tunes.length - inRange.length} out of range, ${failed} unreadable); ` +
    `pitches ${pitch.min}-${pitch.max}; contexts ${data.levels.map((l) => Object.keys(l).length).join("/")}`,
);
