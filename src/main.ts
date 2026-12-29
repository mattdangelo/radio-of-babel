import data from "./engine/model.json";
import { AbcError, Radio, formatAddress, parseAddress, type Position, type Station } from "./engine/index.ts";
import { keyName, stationSound } from "./engine/describe.ts";
import { METERS } from "./engine/vocab.ts";
import { playedPitch } from "./engine/song.ts";
import { DEFAULT_VOLUME, Player } from "./audio/synth.ts";
import { drawDial, type DialView } from "./ui/dial.ts";
import { drawRoll } from "./ui/roll.ts";
import { EXAMPLES } from "./examples.ts";

const radio = new Radio(data);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dial = $<HTMLCanvasElement>("dial");
const roll = $<HTMLCanvasElement>("roll");
const addressInput = $<HTMLInputElement>("address");
const playButton = $<HTMLButtonElement>("play");
const fidelityInput = $<HTMLInputElement>("fidelity");
const volumeInput = $<HTMLInputElement>("volume");

// Drawn icons rather than text glyphs, which fonts draw at very different sizes.
const PLAY_LABEL = `<svg class="icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.2 10.8 6 2.5 10.8z"/></svg>Play`;
const STOP_LABEL = `<svg class="icon" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.1" y="2.1" width="7.8" height="7.8" rx="0.8"/></svg>Stop`;

let fidelity = 10;
let view: DialView = { pos: radio.randomPosition(), zoom: 0 };
let station: Station;
let player: Player | null = null;
let playing = false;
/** The station being played, as stationKey() gives it, or null. */
let playingKey: string | null = null;

/**
 * What identifies a tune: its address together with the fidelity. The same
 * address read at another fidelity is another tune.
 */
function stationKey(): string {
  return `${fidelity}/${station.address}`;
}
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
  return a ? a.match(/.{1,4}/g)!.join(" ") : "0";
}

/** The line above the dial: what the slices choose, and how much of the dial is in view. */
function showCaption(choosing: string): void {
  $("choosing").textContent = `Slices at this zoom choose ${choosing}`;
  $("window").innerHTML = `Window: 2<sup>−${Math.round(view.zoom)}</sup> of the dial`;
}

/** Whether the address holds text the user has typed but not yet tuned to. */
let editingAddress = false;

/** Show the address on one line, shrinking the font (down to 60%) to fit it. */
function showAddress(text: string): void {
  if (editingAddress) return; // don't overwrite what is being typed
  const el = addressInput;
  el.value = text;
  el.title = text;
  el.style.fontSize = "";
  const fit = el.clientWidth / el.scrollWidth;
  if (fit < 1) el.style.fontSize = `${Math.max(0.6, fit * 0.98) * 1.05}rem`;
}

function render(): void {
  if (flight) return renderSweep(); // for example, a resize in the middle of a sweep
  const info = drawDial(dial, radio, station, view);
  showCaption(info.choosing);
  showAddress(groupAddress(station.address));
  $("bits").textContent = `${station.position.bits} bit address`;
  const song = station.song;
  $("key").textContent = keyName(radio.model, song);
  $("meter").textContent = METERS[song.meter].name;
  $("voice").textContent = stationSound(station.address, song).voice;
  $("share").innerHTML = `1 in 2<sup>${Math.round(station.bits)}</sup>`;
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
  if (playing && stationKey() !== playingKey) startPlaying();
}

function startPlaying(): void {
  if (!player) return;
  playingKey = stationKey();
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
  player.setStatic(0.8, 30);
  setTimeout(() => player?.setStatic(0), ms);
}

/** While tuning, each station the needle crosses bleeds through the static for a moment. */
let lastHeard = "";
function hearCrossing(): void {
  if (!playing || !player || stationKey() === lastHeard) return;
  lastHeard = stationKey();
  const first = station.song.bars.flat().map((e) => playedPitch(radio.model, station.song, e)).find((p) => p !== null);
  if (first != null) player.blip(first);
}

// ---- Seeking: sweep the needle across the band like an old tuner ----

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let flight = 0; // id of the running sweep, 0 when none

const easeInOut = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);
const easeOut = (p: number) => 1 - (1 - p) ** 3;

/** The address to show throughout a sweep, or null to show each station passed. */
let heldAddress: string | null = null;

/** One frame of a sweep: the dial and the readout only, the card stays dimmed. */
function renderSweep(): void {
  station = radio.tuneAt(view.pos, fidelity);
  const info = drawDial(dial, radio, station, view);
  showCaption(info.choosing);
  showAddress(groupAddress(heldAddress ?? station.address));
  $("bits").textContent = "seeking…";
}

function setSweeping(on: boolean): void {
  document.body.classList.toggle("sweeping", on);
}

/** Stop a sweep where it is, for example when the user grabs the dial. */
function cancelSweep(): void {
  if (!flight) return;
  flight = 0;
  setSweeping(false);
  view = { ...view, zoom: Math.round(view.zoom) };
  player?.setStatic(0);
  retune(true);
}

/**
 * Sweep from the current station to a target: zoom out, travel, zoom back in,
 * settle. The readout scans through the stations passed, unless given an address to hold.
 */
function sweepTo(target: Position, hold: string | null = null): void {
  cancelSweep();
  heldAddress = hold;
  addressInput.classList.toggle("held", hold !== null);
  if (reducedMotion.matches) {
    view = { ...view, pos: target };
    staticBurst();
    retune(true);
    return;
  }
  const id = ++flight;
  const from = view.pos;
  const zoom = view.zoom;
  const S = Math.max(from.bits, target.bits, zoom + 40);
  const a = from.value << BigInt(S - from.bits);
  const b = target.value << BigInt(S - target.bits);
  const at = (u: number) => a + ((b - a) * BigInt(Math.round(u * 2 ** 30))) / (1n << 30n);

  const outMs = zoom > 0 ? 250 + Math.min(350, zoom * 4) : 0;
  const panMs = 750;
  const settleMs = 360;
  const total = 2 * outMs + panMs + settleMs;

  if (playing && player) {
    player.stop();
    playingKey = null;
  }
  setSweeping(true);
  if (hold !== null) showAddress(groupAddress(hold)); // now, not a frame later
  const start = performance.now();
  const distance = Math.abs(Number((b - a) >> BigInt(S - 24)) / 2 ** 24); // fraction of the dial
  let prevU = 0;
  let prevZ = zoom;
  const frame = (now: number) => {
    if (flight !== id) return;
    // rAF timestamps can be a little earlier than the start time.
    const t = Math.max(0, now - start);
    let u: number;
    let z: number;
    let wobble = 0;
    if (outMs > 0 && t < outMs) {
      u = 0;
      z = zoom * (1 - easeOut(t / outMs));
    } else if (t < outMs + panMs) {
      u = easeInOut((t - outMs) / panMs);
      z = 0;
    } else if (outMs > 0 && t < 2 * outMs + panMs) {
      u = 1;
      z = zoom * easeOut((t - outMs - panMs) / outMs);
    } else {
      // The needle overshoots a little and settles, in fractions of the window.
      const p = Math.min(1, (t - 2 * outMs - panMs) / settleMs);
      u = 1;
      z = zoom;
      wobble = 0.035 * Math.exp(-5 * p) * Math.sin(Math.PI * 2.5 * p) * (1 - p);
    }
    let value = at(u);
    if (wobble) value += BigInt(Math.round(wobble * 2 ** 30)) << BigInt(S - zoom - 30);
    const max = (1n << BigInt(S)) - 1n;
    value = value < 0n ? 0n : value > max ? max : value;
    view = { pos: { value, bits: S }, zoom: z };
    renderSweep();
    // Static swells in the middle of the sweep and dies away as it locks on;
    // how fast the dial face moves drives the whistles.
    const motion = Math.abs(u - prevU) * distance * dial.clientWidth + Math.abs(z - prevZ) * 25 + Math.abs(wobble) * 400;
    prevU = u;
    prevZ = z;
    if (playing) {
      player?.setStatic(t < total - settleMs ? 0.35 + 0.65 * Math.sin((Math.PI * t) / (total - settleMs)) : 0, motion);
      hearCrossing();
    }

    if (t < total) {
      requestAnimationFrame(frame);
      return;
    }
    flight = 0;
    setSweeping(false);
    player?.setStatic(0);
    view = { pos: target, zoom };
    retune(true);
  };
  requestAnimationFrame(frame);
}

const ERROR_GLOW = { edge: "#ff9a85", halo: "rgba(255, 90, 65, 0.6)" };
/** The brass of the buttons and links (--brass-2), for things that are worth noticing but not wrong. */
const NOTICE_GLOW = { edge: "#e0b464", halo: "rgba(224, 180, 100, 0.6)" };

/** Draw attention to a box: a glow that fades, and a shake along with its message. */
function flag(box: HTMLElement, { edge, halo }: typeof ERROR_GLOW, message?: HTMLElement): void {
  const glow = { borderColor: edge, boxShadow: `0 0 0 1px ${edge}, 0 0 18px 2px ${halo}` };
  box.animate([glow, { ...glow, offset: 0.35 }, {}], { duration: 1200, easing: "ease-out" });
  if (reducedMotion.matches) return;
  const shake = [0, -7, 6, -5, 4, -2, 0].map((x) => ({ transform: `translateX(${x}px)` }));
  for (const el of message ? [box, message] : [box]) el.animate(shake, { duration: 400, easing: "ease-in-out" });
}

// ---- Typing an address: Enter tunes to it, Escape or leaving the field puts it back ----

/** The box around the address, which also holds its messages. */
const readout = addressInput.closest<HTMLElement>(".readout")!;

function setAddressError(message: string | null): void {
  addressInput.setAttribute("aria-invalid", String(message !== null));
  $("bits").classList.toggle("error", message !== null);
  $("bits").textContent = message ?? `${station.position.bits} bit address`;
}

/** Say something beside the address for a moment, where the bit count is. */
let noticeTimer = 0;
function addressNotice(message: string): void {
  setAddressError(null);
  $("bits").textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    if ($("bits").textContent === message) setAddressError(null);
  }, 2000);
}

/** Whether letters typed after this text could make no difference to the tune. */
function isAddressComplete(text: string): boolean {
  try {
    return radio.isComplete(text, fidelity);
  } catch {
    return false; // not an address: Enter says what is wrong with it
  }
}

// Refuse letters typed after an address that is already complete. Pasting is
// let through, and trimmed on Enter.
let beforeTyping = "";
addressInput.addEventListener("beforeinput", (e) => {
  beforeTyping = addressInput.value;
  if (e.inputType !== "insertText" || !e.data?.replace(/[\s-]/g, "")) return;
  if (!isAddressComplete(addressInput.value.slice(0, addressInput.selectionStart ?? 0))) return;
  e.preventDefault();
  addressNotice("Address complete");
});

addressInput.addEventListener("input", (e) => {
  // Phone keyboards compose text, which can't be refused, only taken back out.
  const caret = addressInput.selectionStart ?? 0;
  if (
    (e as InputEvent).inputType === "insertCompositionText" &&
    addressInput.value.length > beforeTyping.length &&
    isAddressComplete(addressInput.value.slice(0, caret - 1))
  ) {
    addressInput.value = beforeTyping;
    addressInput.setSelectionRange(caret - 1, caret - 1);
    addressNotice("Address complete");
    return;
  }
  editingAddress = true;
  cancelSweep();
  setAddressError(null);
});

addressInput.addEventListener("blur", () => {
  if (!editingAddress) return;
  editingAddress = false;
  setAddressError(null);
  render();
});

addressInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") addressInput.blur();
  if (e.key !== "Enter") return;
  let target: Position;
  try {
    target = parseAddress(addressInput.value);
  } catch (err) {
    setAddressError((err as Error).message);
    flag(readout, ERROR_GLOW);
    return;
  }
  const edited = editingAddress;
  const changed = formatAddress(target) !== station.address || target.bits !== station.address.length * 5;
  addressInput.blur();
  // An emptied field means no change, not the start of the dial (which is 0).
  if (!edited || target.bits === 0) return;
  const { address } = radio.tuneAt(target, fidelity);
  // The address is already known, so it stays put while the needle travels.
  if (address !== station.address) sweepTo(target, address);
  else if (changed) {
    addressNotice("Same tune, shortest address");
    flag(readout, NOTICE_GLOW);
  }
});

// Dragging the dial face.
let dragX: number | null = null;
let pending = false;
dial.addEventListener("pointerdown", (e) => {
  cancelSweep();
  dial.setPointerCapture(e.pointerId);
  dragX = e.clientX;
});
dial.addEventListener("pointermove", (e) => {
  if (dragX === null) return;
  const dx = e.clientX - dragX;
  dragX = e.clientX;
  if (dx === 0) return;
  nudge(dx);
  if (playing) player?.setStatic(Math.min(1, 0.3 + Math.abs(dx) / 25), dx);
  if (!pending) {
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      retune(false);
      hearCrossing();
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
    cancelSweep();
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
  cancelSweep();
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

$("zoom-in").addEventListener("click", () => {
  cancelSweep();
  zoomBy(2);
});
$("zoom-out").addEventListener("click", () => {
  cancelSweep();
  zoomBy(-2);
});

$("seek").addEventListener("click", () => {
  sweepTo(radio.randomPosition());
});

fidelityInput.addEventListener("input", () => {
  cancelSweep();
  fidelity = Number(fidelityInput.value);
  staticBurst(180);
  retune(false);
  scheduleFinal();
});

// ---- Volume: a personal setting, kept in this browser rather than in links ----

const VOLUME_KEY = "radio-of-babel:volume";
let volume = DEFAULT_VOLUME;
try {
  const saved = Number(localStorage.getItem(VOLUME_KEY));
  if (localStorage.getItem(VOLUME_KEY) !== null && saved >= 0 && saved <= 10) volume = saved;
} catch {
  // Storage can be unavailable (private browsing); keep the default.
}
volumeInput.value = String(volume);
$("volume-value").textContent = String(volume);

volumeInput.addEventListener("input", () => {
  volume = Number(volumeInput.value);
  $("volume-value").textContent = String(volume);
  player?.setVolume(volume);
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
  } catch {
    // Not saved; it still applies now.
  }
});

/** Turn the radio on or off. Must run inside a click, which browsers require to start audio. */
function setPlaying(on: boolean): void {
  if (!player) {
    player = new Player();
    player.setVolume(volume);
  }
  void player.resume();
  playing = on;
  playButton.innerHTML = playing ? STOP_LABEL : PLAY_LABEL;
  if (playing) {
    if (!flight) startPlaying(); // a sweep in progress starts the tune when it lands
  } else {
    player.stop();
    playingKey = null;
    render();
  }
}

playButton.addEventListener("click", () => setPlaying(!playing));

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
    // Already on it (and not mid-sweep): no need to sweep anywhere.
    const alreadyThere = !flight && found.address === station.address;
    if (!alreadyThere) sweepTo(found.position);
    // Tuning to a tune means wanting to hear it: switch the radio on, so the
    // sweep has its static and the tune starts when the needle lands. (Started
    // after the sweep, so the old station doesn't play for a moment first.)
    if (!playing) setPlaying(true);
    const name = found.title ? `“${found.title}”` : "That tune";
    out.textContent =
      `${name} is at ${groupAddress(found.address)}: a ${found.position.bits} bit address.` +
      (fidelity > 0 ? ` With the model off (fidelity 0) it would need ${uniform.position.bits} bits.` : "");
  } catch (err) {
    out.classList.add("error");
    out.textContent = err instanceof AbcError ? `Couldn't read that tune: ${err.message}` : `Couldn't read that tune`;
    flag($("abc"), ERROR_GLOW, out);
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
