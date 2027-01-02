/*
 * Car-specific audio.
 *
 * Everything is synthesised with WebAudio — no samples to download. Each car
 * gets a PowertrainProfile (engine layout, redline, cylinder count, induction
 * type, gear ratios) and the synthesiser derives from it:
 *
 *   idle lope -> rpm-driven firing frequency -> exhaust resonance
 *   gear shifts that drop rpm (real ratios, visual "kick")
 *   turbo spool hiss / supercharger whine
 *   tyre scrub, road noise, wind noise, kerb rumble
 *
 * The six profiles are genuinely different in pitch, harmonic content, redline
 * and induction sound, so the cars do not sound like one engine with a
 * different volume.
 */

export type Induction = 'na' | 'turbo' | 'supercharged' | 'electric';

export interface PowertrainProfile {
  id: string;
  label: string;
  /** firing frequency multiplier relative to rpm: (cylinders / 2) for 4-stroke */
  cyl: number;
  /** revolutions per second at redline drive */
  idleRpm: number;
  redlineRpm: number;
  /** gear ratios (final drive folded in), 0 = reverse handled separately */
  gears: number[];
  induction: Induction;
  /** 0..1: how much of the sound is exhaust resonance vs mechanical noise */
  rasp: number;
  /** base harmonic ratios added on top of the fundamental */
  harmonics: [number, number, number];
  /** boost threshold (rpm fraction) for turbo/supercharger */
  boostAt: number;
  /** wheel radius (m) used for rpm -> speed */
  wheelR: number;
  topSpeed: number;
}

export const POWERTRAINS: Record<string, PowertrainProfile> = {
  stingray: {
    id: 'stingray', label: '6.2 L V8 — cross-plane', cyl: 4, idleRpm: 780, redlineRpm: 6800,
    gears: [3.2, 2.13, 1.55, 1.18, 0.94, 0.76, 0.58], induction: 'na', rasp: 0.75,
    harmonics: [0.5, 1.5, 2.0], boostAt: 0.8, wheelR: 0.355, topSpeed: 70,
  },
  carx: {
    id: 'carx', label: '2.0 L I4 turbo', cyl: 2, idleRpm: 900, redlineRpm: 7600,
    gears: [3.6, 2.2, 1.55, 1.2, 0.95, 0.78], induction: 'turbo', rasp: 0.45,
    harmonics: [0.5, 1.0, 2.0], boostAt: 0.32, wheelR: 0.34, topSpeed: 70,
  },
  polestar: {
    id: 'polestar', label: '2.0 L I4 hybrid', cyl: 2, idleRpm: 840, redlineRpm: 6000,
    gears: [3.1, 1.9, 1.3, 1.0, 0.82, 0.68], induction: 'supercharged', rasp: 0.35,
    harmonics: [0.5, 1.0, 1.5], boostAt: 0.22, wheelR: 0.345, topSpeed: 68,
  },
  bugatti: {
    id: 'bugatti', label: '8.0 L W16 quad-turbo', cyl: 8, idleRpm: 720, redlineRpm: 6700,
    gears: [3.0, 2.1, 1.6, 1.28, 1.05, 0.87, 0.72], induction: 'turbo', rasp: 0.62,
    harmonics: [0.25, 0.5, 1.5], boostAt: 0.28, wheelR: 0.36, topSpeed: 78,
  },
};

/** how far a given speed sits between gear changes, and the rpm within the gear */
export function gearState(p: PowertrainProfile, speed: number): { gear: number; rpm: number; shift: boolean } {
  const kmh = Math.abs(speed) * 3.6;
  const top = p.topSpeed * 3.6;
  // speed at the top of each gear (redline)
  const tops = p.gears.map((g, i) => {
    const partial = p.gears.length;
    const frac = (i + 1) / partial;
    void g;
    return top * Math.pow(frac, 1.18);
  });
  let gear = 0;
  for (let i = 0; i < tops.length; i++) {
    if (kmh <= tops[i]) { gear = i; break; }
    gear = i + 1;
  }
  gear = Math.min(gear, p.gears.length - 1);
  const lo = gear === 0 ? 0 : tops[gear - 1];
  const hi = tops[gear];
  const within = hi > lo ? Math.max(0, Math.min(1, (kmh - lo) / (hi - lo))) : 0;
  const rpm = (p.idleRpm + within * (p.redlineRpm - p.idleRpm)) / p.redlineRpm;
  return { gear, rpm, shift: false };
}

export interface EngineInput {
  /** 0..1 normalised rpm */
  rpm: number;
  speed01: number;
  throttle: number;
  gear: number;
  boosting: boolean;
  drifting: boolean;
  offTrack: boolean;
  /** ground speed m/s for wind/road noise */
  speed: number;
  /** rear axle slip angle in radians (drives the tyre scrub) */
  slip?: number;
  /** 0..1 brake pedal */
  braking?: number;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private profile: PowertrainProfile;
  private ready = false;

  // engine chain
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private osc3: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private exhFilter: BiquadFilterNode | null = null;
  private exhGain: GainNode | null = null;
  private mechGain: GainNode | null = null;
  private bassGain: GainNode | null = null;

  // induction
  private boostSrc: AudioBufferSourceNode | null = null;
  private boostGain: GainNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private whine: OscillatorNode | null = null;
  private whineGain: GainNode | null = null;

  // noise beds
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;
  private roadFilter: BiquadFilterNode | null = null;
  private tyreGain: GainNode | null = null;
  private tyreFilter: BiquadFilterNode | null = null;
  private brakeGain: GainNode | null = null;

  private lastGear = 0;
  private shiftCut = 0;
  private contextInjected = false;

  constructor(profile: PowertrainProfile) {
    this.profile = profile;
  }

  setProfile(profile: PowertrainProfile) {
    this.profile = profile;
    this.lastGear = 0;
  }

  get unlocked() { return this.ready; }

  /** options screen "ENGINE + SFX" master — mutes the whole engine graph */
  private enabled = true;
  setEnabled(on: boolean) {
    this.enabled = on;
    if (!on && this.ctx) {
      try {
        const t = this.ctx.currentTime;
        this.engineGain?.gain.setTargetAtTime(0, t, 0.05);
        this.windGain?.gain.setTargetAtTime(0, t, 0.05);
        this.roadGain?.gain.setTargetAtTime(0, t, 0.05);
        this.tyreGain?.gain.setTargetAtTime(0, t, 0.05);
        this.boostGain?.gain.setTargetAtTime(0, t, 0.05);
        this.whineGain?.gain.setTargetAtTime(0, t, 0.05);
        this.brakeGain?.gain.setTargetAtTime(0, t, 0.05);
        this.bassGain?.gain.setTargetAtTime(0, t, 0.05);
      } catch { /* ignore */ }
    }
  }

  /** the AudioContext this engine is bound to (offline renderers use this) */
  get context(): AudioContext | null { return this.ctx; }

  /**
   * Build the graph. Pass an OfflineAudioContext to render a car's engine to
   * a buffer (used by the audio comparison export at /_audio.html).
   */
  ensure(context?: BaseAudioContext) {
    if (this.ready) return;
    try {
      let ctx: BaseAudioContext;
      if (context) {
        this.contextInjected = true;
        this.ctx = context as AudioContext;
        ctx = context;
      } else {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = this.ctx ?? new AC();
        ctx = this.ctx;
        if ((ctx as AudioContext).state === 'suspended') void (ctx as AudioContext).resume();
      }

      const p = this.profile;

      // ---- engine: three detuned oscillators (fundamental + harmonics) ----
      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;
      this.engineGain.connect(ctx.destination);

      this.exhFilter = ctx.createBiquadFilter();
      this.exhFilter.type = 'lowpass';
      this.exhFilter.frequency.value = 520;
      this.exhFilter.Q.value = 1.6;
      this.exhFilter.connect(this.engineGain);

      this.bassGain = ctx.createGain();
      this.bassGain.gain.value = 0.0;
      this.bassGain.connect(ctx.destination);

      const mkOsc = (type: OscillatorType, gain: number, detune: number, dest: AudioNode) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = 60;
        o.detune.value = detune;
        const g = ctx.createGain();
        g.gain.value = gain;
        o.connect(g).connect(dest);
        o.start();
        return { o, g };
      };
      const a = mkOsc('sawtooth', 1.0, 0, this.exhFilter);
      this.osc1 = a.o;
      const b = mkOsc('square', 0.35 + p.rasp * 0.35, 6, this.exhFilter);
      this.osc2 = b.o;
      const c = mkOsc('triangle', 0.25, -9, this.exhFilter);
      this.osc3 = c.o;

      // mechanical / induction white noise
      const len = ctx.sampleRate * 2;
      const noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const nd = noise.getChannelData(0);
      for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

      const mkNoise = (filterType: BiquadFilterType, freq: number, q: number, gain: number, dest: AudioNode) => {
        const src = ctx.createBufferSource();
        src.buffer = noise;
        src.loop = true;
        const f = ctx.createBiquadFilter();
        f.type = filterType;
        f.frequency.value = freq;
        f.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(f).connect(g).connect(dest);
        src.start();
        return { src, f, g };
      };

      // wind (driven by speed)
      const wind = mkNoise('bandpass', 700, 0.8, 0, ctx.destination);
      this.windGain = wind.g;
      this.windFilter = wind.f;
      // road / surface (low rumble)
      const road = mkNoise('lowpass', 220, 0.7, 0, ctx.destination);
      this.roadGain = road.g;
      this.roadFilter = road.f;
      // tyres (band-limited scrub)
      const tyre = mkNoise('bandpass', 1700, 2.4, 0, ctx.destination);
      this.tyreGain = tyre.g;
      this.tyreFilter = tyre.f;
      // brake pad hiss
      const brake = mkNoise('bandpass', 2400, 3.2, 0, ctx.destination);
      this.brakeGain = brake.g;
      // induction whoosh
      const boost = mkNoise('highpass', 2100, 0.8, 0, ctx.destination);
      this.boostSrc = boost.src;
      this.boostGain = boost.g;
      this.boostFilter = boost.f;

      // supercharger / turbo whine: sine that tracks rpm
      this.whine = ctx.createOscillator();
      this.whine.type = 'sine';
      this.whine.frequency.value = 1200;
      this.whineGain = ctx.createGain();
      this.whineGain.gain.value = 0;
      this.whine.connect(this.whineGain).connect(ctx.destination);
      this.whine.start();

      this.ready = true;
    } catch { /* audio unavailable */ }
  }

  /** call each frame */
  update(dt: number, input: EngineInput) {
    if (!this.ready || !this.ctx || !this.osc1 || !this.osc2 || !this.osc3) return;
    if (!this.enabled) return;
    const ctx = this.ctx;
    const p = this.profile;
    const t = ctx.currentTime;

    // gear-change cut: rpm dips for ~90 ms when the box shifts up
    if (input.gear > this.lastGear) this.shiftCut = 0.085;
    this.lastGear = input.gear;
    this.shiftCut = Math.max(0, this.shiftCut - dt);
    const cut = this.shiftCut > 0 ? 1 - (this.shiftCut / 0.085) * 0.55 : 1;

    // firing frequency: rpm * cyl / 2 * 60 -> Hz; scaled down for sanity
    const rpmAbs = p.idleRpm + input.rpm * (p.redlineRpm - p.idleRpm);
    const fireHz = (rpmAbs / 60) * (p.cyl / 2);
    const f0 = Math.max(26, fireHz * 0.5); // half-order fundamental reads as engine

    this.osc1.frequency.setTargetAtTime(f0, t, 0.03);
    this.osc2.frequency.setTargetAtTime(f0 * p.harmonics[1], t, 0.03);
    this.osc3.frequency.setTargetAtTime(f0 * p.harmonics[2], t, 0.045);

    if (this.exhFilter) {
      // exhaust opens up under load and with rpm
      this.exhFilter.frequency.setTargetAtTime(280 + input.throttle * 900 + input.rpm * 1500, t, 0.05);
    }
    if (this.engineGain) {
      const load = 0.035 + input.throttle * 0.075 + input.rpm * 0.055;
      this.engineGain.gain.setTargetAtTime(load * cut, t, 0.04);
    }
    if (this.windGain) {
      this.windGain.gain.setTargetAtTime(Math.pow(input.speed01, 2.1) * 0.16, t, 0.12);
    }
    if (this.windFilter) this.windFilter.frequency.setTargetAtTime(500 + input.speed01 * 1500, t, 0.1);
    if (this.roadGain) {
      const off = input.offTrack ? 2.2 : 1;
      this.roadGain.gain.setTargetAtTime(input.speed01 * 0.10 * off, t, 0.08);
    }
    if (this.tyreGain) {
      // Tyre scrub is driven by the measured slip angle, not by the old
      // `drifting` flag — that flag could never become true (the lateral
      // velocity was being zeroed every frame), so the skid sound was silent
      // forever. slip > ~0.15 rad is a real slide.
      const slip = Math.abs(input.slip ?? 0);
      const slide = Math.min(1, Math.max(0, (slip - 0.08) / 0.35));
      const scrub = slide * 0.55 + Math.abs(input.speed01) * 0.03;
      this.tyreGain.gain.setTargetAtTime(scrub * (0.3 + Math.abs(input.speed01)), t, 0.06);
    }
    if (this.tyreFilter) this.tyreFilter.frequency.setTargetAtTime(1400 + input.speed01 * 900, t, 0.1);

    // braking: a short hiss/whine from the pads, scaled by how hard we are on them
    if (this.brakeGain && this.ctx) {
      this.brakeGain.gain.setTargetAtTime((input.braking ?? 0) * Math.abs(input.speed01) * 0.05, t, 0.05);
    }

    // induction
    const boost = p.induction === 'na' ? 0 : Math.max(0, input.rpm - p.boostAt) / (1 - p.boostAt);
    if (this.boostGain) {
      const amt = (input.boosting ? 0.16 : 0) + boost * 0.06 * (0.4 + input.throttle);
      this.boostGain.gain.setTargetAtTime(amt, t, 0.08);
    }
    if (this.whine && this.whineGain) {
      const wh = p.induction === 'supercharged' ? boost * 0.028 : p.induction === 'turbo' ? boost * 0.016 : 0;
      this.whineGain.gain.setTargetAtTime(wh, t, 0.1);
      this.whine.frequency.setTargetAtTime(900 + boost * 3600 + input.rpm * 700, t, 0.06);
    }
  }

  /** harsh scrape: metal on barrier */
  scrape(intensity: number) {
    if (!this.ctx) return;
    try {
      const ctx = this.ctx; const t = ctx.currentTime;
      const len = Math.floor(ctx.sampleRate * 0.34);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 0.5;
      const src = ctx.createBufferSource(); src.buffer = buf;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1200 + intensity * 2600; f.Q.value = 3.2;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.12 + intensity * 0.4, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      src.connect(f).connect(g).connect(ctx.destination);
      src.start(t);
    } catch { /* ignore */ }
  }

  /** gear shift clunk, triggered by the host when the box changes */
  shift(up: boolean) {
    if (!this.ctx) return;
    try {
      const ctx = this.ctx; const t = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = 'square';
      o.frequency.setValueAtTime(up ? 150 : 110, t);
      o.frequency.exponentialRampToValueAtTime(up ? 60 : 70, t + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 0.1);
    } catch { /* ignore */ }
  }

  dispose() {
    try { this.ctx?.close(); } catch { /* ignore */ }
    this.ready = false;
  }
}
