/*
 * Synthesized sound effects — WebAudio only, zero audio files.
 * Context created lazily on the first user gesture (pointer lock / click).
 * Every call is guarded: audio can never break the game.
 */

export class AudioSys {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambientOn = false;
  private echoIn: GainNode | null = null; // reverb-ish feedback-delay send

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.5;
        this.master.connect(this.ctx.destination);
        // cheap spacious reverb: feedback delay network fed in parallel
        this.echoIn = this.ctx.createGain();
        this.echoIn.gain.value = 1;
        const dly = this.ctx.createDelay(1);
        dly.delayTime.value = 0.16;
        const fb = this.ctx.createGain();
        fb.gain.value = 0.34;
        const damp = this.ctx.createBiquadFilter();
        damp.type = 'lowpass';
        damp.frequency.value = 1700;
        const wet = this.ctx.createGain();
        wet.gain.value = 0.3;
        this.echoIn.connect(dly);
        dly.connect(damp).connect(fb).connect(dly);
        dly.connect(wet).connect(this.master);
        // shared 1s white-noise buffer
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      /* audio unavailable — game continues silently */
    }
  }

  private noise(dur: number, filterType: BiquadFilterType, freq: number, freqEnd: number, gain: number, delay = 0) {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.setValueAtTime(freq, t0);
      f.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 20), t0 + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gain, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      src.connect(f).connect(g).connect(this.master);
      if (this.echoIn) g.connect(this.echoIn);
      src.start(t0);
      src.stop(t0 + dur + 0.05);
    } catch { /* ignore */ }
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0) {
    if (!this.ctx || !this.master) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f0, t0);
      o.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t0 + dur);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gain, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      o.connect(g).connect(this.master);
      if (this.echoIn) g.connect(this.echoIn);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    } catch { /* ignore */ }
  }

  shootRifle() {
    this.noise(0.05, 'highpass', 2500, 1200, 0.55); // crack transient
    this.noise(0.16, 'highpass', 900, 300, 0.7); // body
    this.tone('sine', 170, 42, 0.16, 0.85);
    this.tone('square', 1300, 900, 0.04, 0.14, 0.1); // mechanism clack (pump)
  }
  shootBow() {
    // string twang + arrow whoosh
    this.tone('triangle', 240, 65, 0.17, 0.55);
    this.noise(0.07, 'bandpass', 800, 400, 0.3);
    this.noise(0.16, 'bandpass', 500, 2600, 0.16, 0.03);
  }
  arrowLoose(vol = 0.3) {
    this.tone('triangle', 220, 80, 0.14, 0.4 * vol);
    this.noise(0.12, 'bandpass', 600, 2000, 0.12 * vol, 0.02);
  }
  drawCreak() {
    this.noise(0.09, 'bandpass', 500 + Math.random() * 500, 700, 0.07);
  }
  hitWall() {
    this.noise(0.07, 'lowpass', 700, 250, 0.3);
    this.tone('sine', 120, 70, 0.06, 0.25);
  }
  swing() {
    this.noise(0.16, 'bandpass', 500, 1600, 0.22);
  }
  swingLight() {
    this.noise(0.11, 'bandpass', 600, 2100, 0.2);
  }
  swingHeavy() {
    this.noise(0.2, 'bandpass', 350, 1500, 0.32);
    this.tone('triangle', 180, 70, 0.16, 0.16);
  }
  swingSpin() {
    this.noise(0.3, 'bandpass', 500, 2400, 0.28);
    this.noise(0.22, 'bandpass', 1400, 3000, 0.13, 0.08);
  }
  chargeFull() {
    this.tone('sine', 1560, 1560, 0.12, 0.11);
    this.noise(0.06, 'highpass', 3200, 4200, 0.07);
  }
  reload() {
    this.tone('square', 700, 500, 0.05, 0.12);
    this.tone('square', 900, 600, 0.05, 0.14, 0.35);
    this.noise(0.06, 'bandpass', 1400, 900, 0.18, 0.9);
  }
  dryClick() {
    this.tone('square', 500, 300, 0.05, 0.12);
  }
  hitFlesh() {
    this.tone('sine', 150, 70, 0.08, 0.5);
    this.noise(0.05, 'lowpass', 600, 200, 0.25);
  }
  headshot() {
    this.noise(0.04, 'highpass', 3000, 2000, 0.45); // skull crack snap
    this.tone('square', 1350, 1200, 0.07, 0.3);
    this.tone('square', 2050, 1800, 0.09, 0.22, 0.05);
  }
  botDie() {
    this.tone('sawtooth', 230, 55, 0.28, 0.35);
    this.tone('sine', 120, 45, 0.22, 0.4); // wet thump
    this.noise(0.18, 'lowpass', 500, 120, 0.3);
  }
  hurt() {
    this.tone('sine', 95, 45, 0.16, 0.7);
    this.noise(0.1, 'lowpass', 400, 150, 0.3);
  }
  buy() {
    this.tone('sine', 880, 880, 0.08, 0.25);
    this.tone('sine', 1320, 1320, 0.12, 0.25, 0.08);
  }
  denied() {
    this.tone('square', 180, 140, 0.12, 0.2);
  }
  waveHorn() {
    this.tone('sawtooth', 98, 98, 1.1, 0.35);
    this.tone('sawtooth', 147, 147, 1.1, 0.22, 0.05);
    this.tone('sine', 49, 49, 1.1, 0.3);
  }
  waveClear() {
    this.tone('sine', 523, 523, 0.12, 0.22);
    this.tone('sine', 659, 659, 0.12, 0.22, 0.11);
    this.tone('sine', 784, 784, 0.2, 0.22, 0.22);
  }
  step() {
    this.noise(0.05, 'lowpass', 500, 250, 0.07);
  }
  jump() {
    this.noise(0.08, 'bandpass', 600, 900, 0.08);
  }

  explosion() {
    this.noise(0.5, 'lowpass', 900, 60, 0.9);
    this.tone('sine', 120, 30, 0.5, 0.9);
    this.noise(0.15, 'highpass', 2000, 800, 0.4);
  }
  bellHit() {
    this.tone('square', 1180, 1140, 0.4, 0.18);
    this.tone('square', 1760, 1700, 0.3, 0.1, 0.01);
    this.tone('sine', 590, 570, 0.5, 0.2);
  }
  drawStart() {
    this.noise(0.25, 'bandpass', 400, 700, 0.08);
  }
  pickup() {
    this.tone('sine', 660, 990, 0.1, 0.2);
  }

  private musicTimer: number | null = null;
  private musicStep = 0;
  private intensity = 0; // 0 calm .. 2 battle

  setIntensity(v: number) { this.intensity = v; }

  startMusic() {
    if (!this.ctx || !this.master || this.musicTimer !== null) return;
    const scale = [0, 3, 5, 7, 10, 12, 15]; // miyako-bushi-ish pentatonic offsets
    let deg = 2;
    const step = () => {
      if (!this.ctx || !this.master) return;
      const s = this.musicStep++ % 16;
      const battle = this.intensity >= 1;
      // taiko drum: beats 0 and 8 (battle: +4, +12 rolls)
      if (s === 0 || s === 8 || (battle && (s === 4 || s === 12))) {
        this.tone('sine', 95, 42, 0.35, battle ? 0.4 : 0.22);
        this.noise(0.08, 'lowpass', 500, 200, 0.12);
      }
      if (battle && s === 14) this.tone('sine', 80, 40, 0.2, 0.3);
      // koto pluck: random walk on the scale, ~45% of steps (busier in battle)
      if (Math.random() < (battle ? 0.65 : 0.4)) {
        deg += (Math.random() * 3 - 1) | 0;
        deg = Math.max(0, Math.min(scale.length - 1, deg));
        const f = 196 * Math.pow(2, scale[deg] / 12);
        this.tone('triangle', f, f * 0.99, 0.32, battle ? 0.13 : 0.09);
        this.tone('sine', f * 2, f * 2, 0.12, 0.04);
      }
    };
    try {
      this.musicTimer = window.setInterval(step, 340) as unknown as number;
    } catch { /* ignore */ }
  }

  startAmbient() {
    if (!this.ctx || !this.master || !this.noiseBuf || this.ambientOn) return;
    this.ambientOn = true;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 320;
      const g = this.ctx.createGain();
      g.gain.value = 0.045;
      // slow gust LFO on the gain
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 0.02;
      lfo.connect(lfoGain).connect(g.gain);
      src.connect(f).connect(g).connect(this.master);
      src.start();
      lfo.start();
    } catch { /* ignore */ }
  }

}
