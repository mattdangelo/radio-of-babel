import data from "./engine/model.json";
import { AbcError, Radio, parseAddress, type Station } from "./engine/index.ts";
import { keyName, stationSound } from "./engine/describe.ts";
import { METERS } from "./engine/vocab.ts";
import { Player } from "./audio/synth.ts";
import { drawDial, type DialView } from "./ui/dial.ts";
import { drawRoll } from "./ui/roll.ts";
import { EXAMPLES } from "./examples.ts";

const radio = new Radio(data);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dial = $<HTMLCanvasElement>("dial");
const roll = $<HTMLCanvasElement>("roll");
const playButton = $<HTMLButtonElement>("play");
const fidelityInput = $<HTMLInputElement>("fidelity");

let fidelity = 10;
let view: DialView = { pos: radio.randomPosition(), zoom: 0 };
let station: Station;
let player: Player | null = null;
let playing = false;
let playingAddress: string | null = null;
let frame = 0;

// ---- State from the URL: #edition/address/fidelity ----

function readHash(): boolean {
  const m = /^#(\d+)\/([0-9A-Za-z]*)\/(\d+)$/.exec(location.hash);
  if (!m || Number(m[1]) !== radio.edition) return false;
  try {
    view = { pos: parseAddress(m[2]), zoom: 0 };
  } catch {
    return false;
  }
  fidelity = Math.min(10, Math.max(0, Number(m[3])));
  fidelityInput.value = String(fidelity);
  return true;
}

function writeHash(): void {
  history.replaceState(null, "", `#${radio.edition}/${station.address}/${fidelity}`);
}

// ---- Rendering ----

function groupAddress(a: string): string {
  return a ? a.match(/.{1,4}/g)!.join(" ") : "0 (the very start of the dial)";
}

/** Show the address on one line, shrinking the font (down to 60%) to fit it. */
function showAddress(text: string): void {
  const el = $("address");
  el.textContent = text;
  el.title = text;
  el.style.fontSize = "";
  const fit = el.clientWidth / el.scrollWidth;
  if (fit < 1) el.style.fontSize = `${Math.max(0.6, fit * 0.98) * 1.05}rem`;
}

function render(): void {
  const info = drawDial(dial, radio, station, view);
  $("choosing").textContent = `Slices at this zoom choose: ${info.choosing}`;
  showAddress(groupAddress(station.address));
  $("bits").textContent = `${station.position.bits}-bit address`;
  const song = station.song;
  $("key").textContent = keyName(radio.model, song);
  $("meter").textContent = METERS[song.meter].name;
  $("voice").textContent = stationSound(station.address, song).voice;
  const tenPower = Math.round(station.bits * Math.LOG10E * Math.LN2);
  $("share").textContent = `1 in 2^${Math.round(station.bits)} (about 10^${tenPower})`;
  $("fidelity-value").textContent = String(fidelity);
  if (!playing) drawRoll(roll, radio, station, null);
}

function animate(): void {
  cancelAnimationFrame(frame);
  const tick = () => {
    const cur = player?.current;
    let playhead: number | null = null;
    if (cur && playing) {
      const t = (player!.ctx.currentTime - cur.startTime) / cur.secondsPerTick;
      if (t >= 0 && t < cur.totalTicks) playhead = t;
    }
    drawRoll(roll, radio, station, playhead);
    if (playing) frame = requestAnimationFrame(tick);
  };
  tick();
}

// ---- Tuning ----

function retune(final: boolean): void {
  station = radio.tuneAt(view.pos, fidelity);
  render();
  if (!final) return;
  writeHash();
  if (playing && station.address !== playingAddress) startPlaying();
}

function startPlaying(): void {
  if (!player) return;
  playingAddress = station.address;
  player.play(radio.model, station.song, station.address);
  animate();
}

/** Move the needle by a number of pixels of the dial. */
function nudge(dxPx: number): void {
  const W = dial.clientWidth || 1;
  const S = Math.max(view.pos.bits, view.zoom + 40);
  const step = BigInt(Math.round((-dxPx / W) * 2 ** 40)) << BigInt(S - view.zoom - 40);
  let v = (view.pos.value << BigInt(S - view.pos.bits)) + step;
  const max = (1n << BigInt(S)) - 1n;
  if (v < 0n) v = 0n;
  if (v > max) v = max;
  view = { ...view, pos: { value: v, bits: S } };
}

function maxZoom(): number {
  return Math.ceil(station.bits) + 6;
}

function zoomBy(dz: number): void {
  view = { ...view, zoom: Math.min(maxZoom(), Math.max(0, view.zoom + dz)) };
  render();
}

function staticBurst(ms = 260): void {
  if (!player || !playing) return;
  player.setStatic(0.8);
  setTimeout(() => player?.setStatic(0), ms);
}

// Dragging the dial face.
let dragX: number | null = null;
let pending = false;
dial.addEventListener("pointerdown", (e) => {
  dial.setPointerCapture(e.pointerId);
  dragX = e.clientX;
});
dial.addEventListener("pointermove", (e) => {
  if (dragX === null) return;
  const dx = e.clientX - dragX;
  dragX = e.clientX;
  if (dx === 0) return;
  nudge(dx);
  if (playing) player?.setStatic(Math.min(1, Math.abs(dx) / 25));
  if (!pending) {
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      retune(false);
    });
  }
});
const endDrag = () => {
  if (dragX === null) return;
  dragX = null;
  player?.setStatic(0);
  retune(true);
};
dial.addEventListener("pointerup", endDrag);
dial.addEventListener("pointercancel", endDrag);

let wheelAcc = 0;
dial.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      nudge(-e.deltaX);
      retune(false);
      scheduleFinal();
      return;
    }
    wheelAcc += e.deltaY;
    while (Math.abs(wheelAcc) >= 50) {
      zoomBy(wheelAcc < 0 ? 1 : -1);
      wheelAcc -= Math.sign(wheelAcc) * 50;
    }
  },
  { passive: false },
);

let finalTimer = 0;
function scheduleFinal(): void {
  clearTimeout(finalTimer);
  finalTimer = window.setTimeout(() => retune(true), 350);
}

dial.addEventListener("keydown", (e) => {
  const W = dial.clientWidth;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    nudge((e.key === "ArrowLeft" ? 1 : -1) * (e.shiftKey ? W / 4 : W / 40));
    retune(false);
    scheduleFinal();
  } else if (e.key === "+" || e.key === "=" || e.key === "ArrowUp") {
    e.preventDefault();
    zoomBy(1);
  } else if (e.key === "-" || e.key === "ArrowDown") {
    e.preventDefault();
    zoomBy(-1);
  }
});

$("zoom-in").addEventListener("click", () => zoomBy(2));
$("zoom-out").addEventListener("click", () => zoomBy(-2));

$("seek").addEventListener("click", () => {
  view = { ...view, pos: radio.randomPosition() };
  staticBurst();
  retune(true);
});

fidelityInput.addEventListener("input", () => {
  fidelity = Number(fidelityInput.value);
  staticBurst(180);
  retune(false);
  scheduleFinal();
});

playButton.addEventListener("click", async () => {
  if (!player) player = new Player();
  await player.resume();
  playing = !playing;
  playButton.textContent = playing ? "■ Stop" : "▶ Play";
  if (playing) startPlaying();
  else {
    player.stop();
    playingAddress = null;
    render();
  }
});

$("copy").addEventListener("click", async () => {
  const b = $<HTMLButtonElement>("copy");
  try {
    await navigator.clipboard.writeText(location.href);
    b.textContent = "Copied";
  } catch {
    b.textContent = "Copy failed";
  }
  setTimeout(() => (b.textContent = "Copy link"), 1500);
});

// ---- Finding a tune ----

const examples = $<HTMLSelectElement>("examples");
for (const ex of EXAMPLES) examples.add(new Option(ex.title, ex.title));
examples.addEventListener("change", () => {
  const ex = EXAMPLES.find((x) => x.title === examples.value);
  if (ex) $<HTMLTextAreaElement>("abc").value = ex.abc;
});

$("find").addEventListener("click", () => {
  const out = $("find-result");
  const abc = $<HTMLTextAreaElement>("abc").value;
  out.classList.remove("error");
  try {
    const found = radio.findAbc(abc, fidelity);
    const uniform = radio.findAbc(abc, 0);
    view = { ...view, pos: found.position };
    staticBurst();
    retune(true);
    const name = found.title ? `“${found.title}”` : "That tune";
    out.textContent =
      `${name} is at ${groupAddress(found.address)}: a ${found.position.bits}-bit address.` +
      (fidelity > 0 ? ` With the model off (fidelity 0) it would need ${uniform.position.bits} bits.` : "");
  } catch (err) {
    out.classList.add("error");
    out.textContent = err instanceof AbcError ? `Couldn't read that tune: ${err.message}.` : `Couldn't read that tune.`;
  }
});

// ---- Start ----

readHash();
retune(false);
writeHash();
window.addEventListener("resize", render);
window.addEventListener("hashchange", () => {
  if (location.hash !== `#${radio.edition}/${station.address}/${fidelity}` && readHash()) retune(true);
});
