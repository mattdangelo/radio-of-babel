// The tune as a piano roll: two lines of eight bars, repeats marked, chords
// above, and a playhead.

import type { Radio, Station } from "../engine/index.ts";
import { chordName, harmonize } from "../engine/describe.ts";
import { COPY_BACK, METERS, eventTicks, playedPitch } from "../engine/index.ts";

export function copiedFrom(station: Station): (number | null)[] {
  return station.steps
    .filter((s) => s.choice.kind === "copy")
    .map((s) => (s.symbol === 0 ? null : s.walker.bars.length - COPY_BACK[s.symbol - 1]));
}

export function drawRoll(canvas: HTMLCanvasElement, radio: Radio, station: Station, playheadTick: number | null): void {
  const dpr = window.devicePixelRatio || 1;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);

  const song = station.song;
  const model = radio.model;
  const barTicks = METERS[song.meter].ticks;
  const pitches = song.bars.flat().map((e) => playedPitch(model, song, e)).filter((p): p is number => p !== null);
  const lo = Math.min(...pitches) - 1;
  const hi = Math.max(...pitches) + 1;
  const rowH = H / 2;
  const chordH = 16;
  const pad = 6;
  const barW = W / 8;
  const yOf = (p: number, row: number) => row * rowH + chordH + pad + ((hi - p) / (hi - lo)) * (rowH - chordH - 2 * pad);
  const copies = copiedFrom(station);

  g.font = "11px 'Iowan Old Style', Georgia, serif";
  g.textBaseline = "middle";
  for (let i = 0; i < 16; i++) {
    const row = i >> 3;
    const x0 = (i % 8) * barW;
    const y0 = row * rowH;
    if (copies[i] !== null) {
      g.fillStyle = "rgba(201, 164, 92, 0.08)";
      g.fillRect(x0, y0 + chordH, barW, rowH - chordH);
      g.fillStyle = "rgba(201, 164, 92, 0.6)";
      g.textAlign = "right";
      g.fillText(`= bar ${copies[i]! + 1}`, x0 + barW - 4, y0 + rowH - 8);
    }
    g.strokeStyle = "rgba(239, 228, 203, 0.14)";
    g.beginPath();
    g.moveTo(x0 + 0.5, y0 + chordH);
    g.lineTo(x0 + 0.5, y0 + rowH - 2);
    g.stroke();
    g.fillStyle = "rgba(239, 228, 203, 0.35)";
    g.textAlign = "left";
    g.fillText(String(i + 1), x0 + 4, y0 + rowH - 8);
  }

  // Chords.
  g.fillStyle = "rgba(239, 228, 203, 0.55)";
  g.textAlign = "left";
  let prevName = "";
  for (const c of harmonize(model, song)) {
    const bar = Math.floor(c.start / barTicks);
    const name = chordName(c, song.key);
    if (name === prevName) continue;
    prevName = name;
    const x = (bar % 8) * barW + ((c.start % barTicks) / barTicks) * barW + 4;
    g.fillText(name, x, (bar >> 3) * rowH + chordH / 2 + 2);
  }

  // Notes.
  let tick = 0;
  for (let i = 0; i < 16; i++) {
    const row = i >> 3;
    for (const e of song.bars[i]) {
      const t = eventTicks(e);
      const p = playedPitch(model, song, e);
      if (p !== null) {
        const x = (i % 8) * barW + ((tick % barTicks) / barTicks) * barW;
        const w = (t / barTicks) * barW - 1.5;
        const active = playheadTick !== null && playheadTick >= tick && playheadTick < tick + t;
        g.fillStyle = active ? "#ffd27a" : copies[i] !== null ? "rgba(224, 180, 100, 0.55)" : "#e0b464";
        const y = yOf(p, row);
        g.fillRect(x + 1, y - 2.5, Math.max(1.5, w), 5);
      }
      tick += t;
    }
  }

  if (playheadTick !== null) {
    const bar = Math.floor(playheadTick / barTicks);
    if (bar < 16) {
      const x = (bar % 8) * barW + ((playheadTick % barTicks) / barTicks) * barW;
      g.strokeStyle = "rgba(196, 40, 24, 0.8)";
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x, (bar >> 3) * rowH + chordH);
      g.lineTo(x, (bar >> 3) * rowH + rowH - 2);
      g.stroke();
    }
  }
}
