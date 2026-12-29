// Plays a station through the Web Audio API: melody, bass and chords, a
// little room reverb, and a burst of static while the dial is turning.

import type { Model } from "../engine/model.ts";
import { harmonize, stationSound, type Voice } from "../engine/describe.ts";
import { playedPitch, type Song } from "../engine/song.ts";
import { METERS, eventTicks } from "../engine/vocab.ts";

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export interface Playing {
  startTime: number;
  secondsPerTick: number;
  totalTicks: number;
  voice: Voice;
}

export class Player {
  readonly ctx: AudioContext;
  private master: GainNode;
  private wet: GainNode;
  private song: GainNode | null = null;
  private loopTimer: number | null = null;
  private staticNode: { src: AudioBufferSourceNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private noise: AudioBuffer;
  current: Playing | null = null;

  constructor() {
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    const reverb = this.ctx.createConvolver();
    reverb.buffer = this.impulse(2.2);
    this.wet = this.ctx.createGain();
    this.wet.gain.value = 0.22;
    this.wet.connect(reverb).connect(this.master);
    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  private impulse(seconds: number): AudioBuffer {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    return buf;
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  /** Play a station, looping, until stop() or another play(). */
  play(model: Model, song: Song, address: string): Playing {
    this.stop();
    const { voice, secondsPerTick } = stationSound(address, song);
    const out = this.ctx.createGain();
    out.connect(this.master);
    out.connect(this.wet);
    this.song = out;
    const totalTicks = song.bars.length * METERS[song.meter].ticks;
    const gap = METERS[song.meter].ticks * secondsPerTick; // a bar's rest before looping
    const schedule = (start: number) => {
      this.schedule(model, song, voice, secondsPerTick, start, out);
      this.current = { startTime: start, secondsPerTick, totalTicks, voice };
      const next = start + totalTicks * secondsPerTick + gap;
      this.loopTimer = window.setTimeout(() => {
        if (this.song === out) schedule(next);
      }, (next - this.ctx.currentTime - 1) * 1000);
    };
    schedule(this.ctx.currentTime + 0.12);
    return this.current!;
  }

  stop(): void {
    if (this.loopTimer !== null) clearTimeout(this.loopTimer);
    this.loopTimer = null;
    const old = this.song;
    this.song = null;
    this.current = null;
    if (old) {
      const t = this.ctx.currentTime;
      old.gain.setValueAtTime(old.gain.value, t);
      old.gain.linearRampToValueAtTime(0, t + 0.08);
      setTimeout(() => old.disconnect(), 4000);
    }
  }

  /** Static while tuning; level 0 to 1. */
  setStatic(level: number): void {
    const t = this.ctx.currentTime;
    if (level <= 0) {
      if (this.staticNode) {
        const s = this.staticNode;
        s.gain.gain.setTargetAtTime(0, t, 0.05);
        setTimeout(() => s.src.stop(), 400);
        this.staticNode = null;
      }
      return;
    }
    if (!this.staticNode) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 0.7;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      src.start();
      this.staticNode = { src, gain, filter };
    }
    const s = this.staticNode;
    s.gain.gain.setTargetAtTime(0.05 + 0.12 * level, t, 0.03);
    s.filter.frequency.setTargetAtTime(600 + Math.random() * 2400, t, 0.05);
  }

  private schedule(model: Model, song: Song, voice: Voice, spt: number, t0: number, out: AudioNode): void {
    let tick = 0;
    const notes = song.bars.flat();
    for (let i = 0; i < notes.length; i++) {
      const e = notes[i];
      const ticks = eventTicks(e);
      const p = playedPitch(model, song, e);
      if (p !== null) this.note(voice, p, t0 + tick * spt, ticks * spt, out);
      tick += ticks;
    }
    // Accompaniment: bass on the strong beats, chords on the others.
    const meter = METERS[song.meter];
    for (const c of harmonize(model, song)) {
      for (let b = 0; b < c.ticks; b += meter.beat) {
        const at = t0 + (c.start + b) * spt;
        const strong = b === 0 || (meter.ticks === 48 && b === 24);
        const beat = meter.beat * spt;
        if (strong) this.bass(36 + c.root + (c.root > 7 ? -12 : 0), at, beat * 0.9, out);
        else this.chord(c.root, c.minor, at, beat * 0.5, out);
      }
    }
  }

  private env(at: number, dur: number, peak: number, attack: number, release: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + attack);
    g.gain.setValueAtTime(peak, Math.max(at + attack, at + dur - release));
    g.gain.linearRampToValueAtTime(0, at + dur + release);
    return g;
  }

  private note(voice: Voice, midi: number, at: number, dur: number, out: AudioNode): void {
    const ctx = this.ctx;
    const f = hz(midi);
    const end = at + dur + 1.6;
    if (voice === "harp") {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.22, at + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, at + 1.5);
      for (const [mult, type, level] of [[1, "triangle", 1], [2, "sine", 0.3]] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f * mult;
        const lg = ctx.createGain();
        lg.gain.value = level;
        o.connect(lg).connect(g);
        o.start(at);
        o.stop(end);
      }
      g.connect(out);
      return;
    }
    const g =
      voice === "fiddle" ? this.env(at, dur, 0.09, 0.03, 0.06)
      : voice === "whistle" ? this.env(at, dur, 0.16, 0.02, 0.04)
      : this.env(at, dur, 0.07, 0.015, 0.05);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = voice === "fiddle" ? 3200 : voice === "whistle" ? 5000 : 2400;
    filter.connect(g).connect(out);
    const oscs: OscillatorNode[] = [];
    if (voice === "fiddle") {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      oscs.push(o);
    } else if (voice === "whistle") {
      const o = ctx.createOscillator();
      o.type = "sine";
      const o2 = ctx.createOscillator();
      o2.type = "triangle";
      o2.detune.value = 1200;
      const g2 = ctx.createGain();
      g2.gain.value = 0.08;
      o2.connect(g2).connect(filter);
      o2.frequency.value = f;
      o2.start(at);
      o2.stop(end);
      oscs.push(o);
    } else {
      for (const cents of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "square";
        o.detune.value = cents;
        oscs.push(o);
      }
    }
    // A touch of vibrato on longer notes.
    let lfo: OscillatorNode | null = null;
    if (voice !== "accordion" && dur > 0.25) {
      lfo = ctx.createOscillator();
      lfo.frequency.value = 5.5;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, at);
      depth.gain.linearRampToValueAtTime(voice === "fiddle" ? 14 : 8, at + Math.min(0.4, dur));
      lfo.connect(depth);
      for (const o of oscs) depth.connect(o.detune);
      lfo.start(at);
      lfo.stop(end);
    }
    for (const o of oscs) {
      o.frequency.value = f;
      o.connect(filter);
      o.start(at);
      o.stop(end);
    }
  }

  private bass(midi: number, at: number, dur: number, out: AudioNode): void {
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = hz(midi);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.2, at + 0.01);
    g.gain.exponentialRampToValueAtTime(0.01, at + dur);
    o.connect(g).connect(out);
    o.start(at);
    o.stop(at + dur + 0.05);
  }

  private chord(root: number, minor: boolean, at: number, dur: number, out: AudioNode): void {
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1400;
    const g = this.env(at, dur, 0.035, 0.01, 0.08);
    filter.connect(g).connect(out);
    for (const iv of [0, minor ? 3 : 4, 7]) {
      const o = this.ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(55 + ((root + iv) % 12));
      o.connect(filter);
      o.start(at);
      o.stop(at + dur + 0.2);
    }
  }
}
