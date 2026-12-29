// The tuning dial: a window onto [0, 1) centred on the needle. It shows the
// slices of the choice being made at this zoom, each as wide as that option is
// likely, with the options inside each slice as smaller ticks.

import {
  cumulative, type Position, type Radio, type Slice, type Station, type Step,
} from "../engine/index.ts";
import { choiceLabel, symbolLabel } from "../engine/describe.ts";
import { TOTAL_BITS } from "../engine/song.ts";

const FRAC_BITS = 30;

export interface DialView {
  pos: Position;
  /** The window is 2^-zoom of the dial wide. Fractional while animating. */
  zoom: number;
}

/** Where a boundary at value/2^scale falls in the window: 0 = left edge, 1 = right edge. */
function makeFrac(view: DialView) {
  const zi = Math.floor(view.zoom);
  const stretch = 2 ** (view.zoom - zi); // 1 to 2: the fractional part of the zoom
  const S = Math.max(view.pos.bits, zi + 24);
  // Half the window width, 2^-(zoom+1), at scale S.
  const half = BigInt(Math.round(2 ** 20 / stretch)) << BigInt(S - zi - 21);
  const left = (view.pos.value << BigInt(S - view.pos.bits)) - half;
  return (value: bigint, scale: number): number => {
    const num = (value << BigInt(S)) - (left << BigInt(scale));
    const shift = scale + S - zi - FRAC_BITS;
    const scaled = shift >= 0 ? num >> BigInt(shift) : num << BigInt(-shift);
    // Clamp before converting so far-away boundaries stay finite.
    const lim = 1n << BigInt(FRAC_BITS + 8);
    const c = scaled > lim ? lim : scaled < -lim ? -lim : scaled;
    return (Number(c) / 2 ** FRAC_BITS) * stretch;
  };
}

function covers(frac: (v: bigint, s: number) => number, s: Slice): boolean {
  return frac(s.low, s.scale) <= 0 && frac(s.low + s.width, s.scale) >= 1;
}

export interface DialInfo {
  /** What the slices at this zoom are choosing between. */
  choosing: string;
  /** True when the window sits inside a single station. */
  inside: boolean;
}

export function drawDial(canvas: HTMLCanvasElement, radio: Radio, station: Station, view: DialView): DialInfo {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = cssW;
  const H = cssH;
  const frac = makeFrac(view);
  const x = (v: bigint, s: number) => frac(v, s) * W;

  // Face of the dial.
  g.fillStyle = "#efe4cb";
  g.fillRect(0, 0, W, H);

  // Beyond the ends of the dial.
  const x0 = x(0n, 0);
  const x1 = x(1n, 0);
  g.fillStyle = "#2a231d";
  if (x0 > 0) g.fillRect(0, 0, x0, H);
  if (x1 < W) g.fillRect(x1, 0, W - x1, H);

  // The deepest choice whose slice holds the whole window.
  const steps = station.steps;
  let depth = 0;
  for (let d = 0; d < steps.length; d++) if (covers(frac, steps[d].before)) depth = d;
  const inside = covers(frac, station.slice);
  const info: DialInfo = { choosing: "", inside };

  const bandTop = 30;
  const bandBottom = H - 22;
  g.font = "12px 'Iowan Old Style', 'Palatino Linotype', Georgia, serif";
  g.textBaseline = "middle";
  g.textAlign = "center";

  if (inside) {
    g.fillStyle = "#e0c98f";
    g.fillRect(Math.max(0, x(station.slice.low, station.slice.scale)), bandTop, W, bandBottom - bandTop);
    g.fillStyle = "#4a3b2c";
    g.fillText("inside a single station — every point here plays this tune", W / 2, (bandTop + bandBottom) / 2 - 22);
    info.choosing = "nothing: zoomed inside one tune";
  } else {
    const step = steps[depth];
    info.choosing = choiceLabel(step.walker, step.choice);
    drawChildren(g, radio, step, x, W, bandTop, bandBottom, true);
  }

  // Scale along the bottom: the zoom as a power of two.
  g.fillStyle = "#6b5a46";
  g.textAlign = "left";
  // "window: 2⁻ⁿ of the dial", with the exponent raised and smaller.
  const mono = "ui-monospace, 'Cascadia Mono', Consolas, monospace";
  const exp = `−${Math.round(view.zoom)}`;
  let tx = 8;
  for (const [text, size, dy] of [["window: 2", 11, 0], [exp, 8, -4], [" of the dial", 11, 0]] as const) {
    g.font = `${size}px ${mono}`;
    g.fillText(text, tx, H - 10 + dy);
    tx += g.measureText(text).width;
  }

  // The needle.
  g.strokeStyle = "rgba(196, 40, 24, 0.25)";
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(W / 2, 0);
  g.lineTo(W / 2, H);
  g.stroke();
  g.strokeStyle = "#c42818";
  g.lineWidth = 2;
  g.stroke();
  return info;
}

function drawChildren(
  g: CanvasRenderingContext2D, radio: Radio, step: Step, x: (v: bigint, s: number) => number,
  W: number, top: number, bottom: number, major: boolean,
): void {
  const { before, choice, walker } = step;
  const cum = cumulative(choice.freqs);
  const scale = before.scale + TOTAL_BITS;
  const base = before.low << BigInt(TOTAL_BITS);
  let shade = 0;
  let drawnSubs = 0;
  for (let i = 0; i < choice.freqs.length; i++) {
    if (choice.freqs[i] === 0) continue;
    const a = x(base + before.width * BigInt(cum[i]), scale);
    const b = x(base + before.width * BigInt(cum[i + 1]), scale);
    shade++;
    if (b < 0 || a > W) continue;
    const width = b - a;
    const l = Math.max(0, a);
    const r = Math.min(W, b);
    if (major) {
      g.fillStyle = shade % 2 ? "rgba(120, 90, 50, 0.07)" : "rgba(120, 90, 50, 0.0)";
      if (a <= W / 2 && b > W / 2) g.fillStyle = "rgba(201, 150, 60, 0.28)";
      g.fillRect(l, top, r - l, bottom - top);
    }
    // Boundary tick.
    if (a >= 0 && a <= W) {
      g.strokeStyle = major ? "#3d3024" : "rgba(61, 48, 36, 0.45)";
      g.lineWidth = major ? 1.5 : 1;
      g.beginPath();
      g.moveTo(a, major ? top - 10 : bottom - 18);
      g.lineTo(a, bottom);
      g.stroke();
    }
    // Label, if the slice has room for it.
    const label = symbolLabel(radio.model, walker, choice, i);
    g.font = major ? "13px 'Iowan Old Style', 'Palatino Linotype', Georgia, serif" : "10px 'Iowan Old Style', Georgia, serif";
    const tw = g.measureText(label).width + 8;
    if (r - l > tw) {
      g.fillStyle = major ? "#2e241b" : "#6b5a46";
      g.textAlign = "center";
      const cx = Math.min(Math.max((l + r) / 2, l + tw / 2), r - tw / 2);
      g.fillText(label, cx, major ? top + 14 : bottom - 26);
    }
    // The options inside a wide slice, as small ticks.
    if (major && width > 70 && drawnSubs < 40) {
      drawnSubs++;
      const w2 = walker.clone();
      w2.apply(i);
      if (!w2.done) {
        const sub: Step = {
          choice: w2.choice(),
          symbol: -1,
          before: { low: base + before.width * BigInt(cum[i]), width: before.width * BigInt(choice.freqs[i]), scale },
          walker: w2,
        };
        drawChildren(g, radio, sub, x, W, top, bottom, false);
      }
    }
  }
}
