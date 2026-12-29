// Radio static for tuning between stations, built from the parts real
// tuning noise has:
//   hiss      pink and white noise through a small-speaker band, lightly overdriven
//   flutter   the hiss level wandering, like reception fading in and out
//   crackle   sparse clicks and pops
//   whistle   the heterodyne squeal of passing a carrier: its pitch falls to
//             nothing at the carrier and rises again after, following the dial
//   blips     a moment of each station the needle crosses, bleeding through

export class RadioStatic {
  private ctx: AudioContext;
  private out: AudioNode;
  private nodes: {
    level: GainNode;
    sources: AudioScheduledSourceNode[];
    whistle: OscillatorNode;
    whistleGain: GainNode;
  } | null = null;
  private teardown: number | null = null;
  /** Position along a run of imaginary carriers, advanced by dial motion. */
  private phase = Math.random();
  private lastBlip = 0;
  private hiss: AudioBuffer;
  private crackle: AudioBuffer;
  private flutter: AudioBuffer;

  constructor(ctx: AudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.out = out;
    const rate = ctx.sampleRate;

    // Hiss: mostly pink noise (Paul Kellet's filter) with some white on top.
    this.hiss = ctx.createBuffer(1, Math.floor(rate * 3.1), rate);
    const h = this.hiss.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < h.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
      h[i] = pink * 0.75 + w * 0.25;
    }

    // Crackle: a few dozen clicks a second, most faint, some loud.
    this.crackle = ctx.createBuffer(1, Math.floor(rate * 3.7), rate);
    const c = this.crackle.getChannelData(0);
    for (let i = 0; i < c.length; ) {
      i += Math.floor(rate * (0.004 + Math.random() * 0.06));
      const amp = Math.random() ** 3 * (Math.random() < 0.5 ? -1 : 1);
      const len = Math.floor(rate * (0.0005 + Math.random() * 0.003));
      for (let j = 0; j < len && i + j < c.length; j++) {
        c[i + j] += amp * Math.exp(-j / (len / 4)) * (Math.random() * 0.6 + 0.4);
      }
    }

    // Flutter: a smoothed random walk between about 0.35 and 1.
    this.flutter = ctx.createBuffer(1, Math.floor(rate * 4.3), rate);
    const f = this.flutter.getChannelData(0);
    let v = 0.7;
    let target = 0.7;
    for (let i = 0; i < f.length; i++) {
      if (i % Math.floor(rate / 14) === 0) target = 0.35 + Math.random() * 0.65;
      v += (target - v) * 0.0009;
      f[i] = v;
    }
  }

  private start(): NonNullable<RadioStatic["nodes"]> {
    const ctx = this.ctx;
    const level = ctx.createGain();
    level.gain.value = 0;
    // A small speaker: no deep bass, no sparkle, a bit of a honk around 1.5 kHz.
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 350;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 4500;
    const honk = ctx.createBiquadFilter();
    honk.type = "peaking";
    honk.frequency.value = 1500;
    honk.gain.value = 5;
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 511.5) - 1) * 2.2);
    drive.curve = curve;
    hp.connect(lp).connect(honk).connect(drive).connect(level).connect(this.out);

    const loop = (buf: AudioBuffer) => {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.loop = true;
      s.loopStart = 0;
      s.start(ctx.currentTime, Math.random() * buf.duration);
      return s;
    };

    // Hiss, with its level wandering under the flutter.
    const hiss = loop(this.hiss);
    const flutterGain = ctx.createGain();
    flutterGain.gain.value = 0;
    const flutter = loop(this.flutter);
    flutter.connect(flutterGain.gain);
    const hissLevel = ctx.createGain();
    hissLevel.gain.value = 0.9;
    hiss.connect(flutterGain).connect(hissLevel).connect(hp);

    const crackle = loop(this.crackle);
    const crackleLevel = ctx.createGain();
    crackleLevel.gain.value = 0.8;
    crackle.connect(crackleLevel).connect(hp);

    const whistle = ctx.createOscillator();
    whistle.type = "sine";
    whistle.frequency.value = 1200;
    const whistleGain = ctx.createGain();
    whistleGain.gain.value = 0;
    whistle.connect(whistleGain).connect(honk);
    whistle.start();

    return { level, sources: [hiss, flutter, crackle, whistle], whistle, whistleGain };
  }

  /**
   * Set the static level (0 to 1). motion is how far the dial moved since the
   * last call, in pixels; it drives the whistles.
   */
  set(level: number, motion = 0): void {
    const t = this.ctx.currentTime;
    if (level <= 0) {
      if (!this.nodes) return;
      this.nodes.level.gain.setTargetAtTime(0, t, 0.06);
      this.nodes.whistleGain.gain.setTargetAtTime(0, t, 0.04);
      // Keep the nodes a little while in case tuning carries on.
      if (this.teardown === null) {
        this.teardown = window.setTimeout(() => {
          this.teardown = null;
          if (!this.nodes) return;
          for (const s of this.nodes.sources) s.stop();
          this.nodes.level.disconnect();
          this.nodes = null;
        }, 1500);
      }
      return;
    }
    if (this.teardown !== null) {
      clearTimeout(this.teardown);
      this.teardown = null;
    }
    this.nodes ??= this.start();
    const n = this.nodes;
    n.level.gain.setTargetAtTime(0.28 * level, t, 0.04);

    // Carriers every ~140 px of motion. Near one the beat note drops toward
    // zero and gets louder; between them it is high and faint.
    this.phase += Math.abs(motion) / 140;
    const d = Math.abs((this.phase % 1) - 0.5) * 2; // 0 at a carrier, 1 halfway between
    const moving = Math.min(1, Math.abs(motion) / 6);
    n.whistle.frequency.setTargetAtTime(60 + 3400 * d * d, t, 0.03);
    n.whistleGain.gain.setTargetAtTime(0.22 * moving * (1 - d) ** 2, t, 0.03);
  }

  /** A brief taste of a station the needle is crossing. */
  blip(frequency: number): void {
    if (!this.nodes) return;
    const t = this.ctx.currentTime;
    if (t - this.lastBlip < 0.07) return;
    this.lastBlip = t;
    const o = this.ctx.createOscillator();
    o.type = "square";
    o.frequency.value = frequency;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1100;
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    const len = 0.06 + Math.random() * 0.08;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.01);
    g.gain.setTargetAtTime(0, t + len, 0.02);
    o.connect(bp).connect(g).connect(this.nodes.level);
    o.start(t);
    o.stop(t + len + 0.15);
  }
}
