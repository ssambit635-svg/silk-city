/* Synthesized engine + wind + checkpoint chime. WebAudio only, guarded. */

export class AudioSys {
  private ctx: AudioContext | null = null;
  private osc: OscillatorNode | null = null;
  private oscGain: GainNode | null = null;
  private noiseSrc: AudioBufferSourceNode | null = null;
  private noiseGain: GainNode | null = null;
  private musicNodes: AudioNode[] = [];
  private musicGain: GainNode | null = null;
  private musicTimer: number | null = null;
  private musicOn = true;
  /** SFX master (engine, wind, crash, nitro, UI) — the options screen toggle */
  private sfxOn = true;
  private musicStep = 0;

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        // engine: sawtooth + lowpass
        this.osc = this.ctx.createOscillator();
        this.osc.type = 'sawtooth';
        this.osc.frequency.value = 55;
        const filt = this.ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 900;
        this.oscGain = this.ctx.createGain();
        this.oscGain.gain.value = 0.0;
        this.osc.connect(filt).connect(this.oscGain).connect(this.ctx.destination);
        this.osc.start();
        // wind noise
        const len = this.ctx.sampleRate;
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this.noiseSrc = this.ctx.createBufferSource();
        this.noiseSrc.buffer = buf;
        this.noiseSrc.loop = true;
        const nf = this.ctx.createBiquadFilter();
        nf.type = 'bandpass';
        nf.frequency.value = 600;
        this.noiseGain = this.ctx.createGain();
        this.noiseGain.gain.value = 0.0;
        this.noiseSrc.connect(nf).connect(this.noiseGain).connect(this.ctx.destination);
        this.noiseSrc.start();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch { /* silent */ }
  }

  /** simple procedural synthwave loop: bass + arpeggio + soft kick */
  startMusic() {
    if (!this.ctx || this.musicTimer !== null) return;
    try {
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.0;
      this.musicGain.connect(this.ctx.destination);
      // slow fade in
      this.musicGain.gain.setTargetAtTime(this.musicOn ? 0.075 : 0, this.ctx.currentTime, 1.2);
      const bassNotes = [55, 55, 65.4, 49];      // A, A, C, G
      const arpNotes = [220, 261.6, 329.6, 392, 329.6, 261.6];
      const stepMs = 260;
      const tick = () => {
        if (!this.ctx || !this.musicGain) return;
        const t = this.ctx.currentTime;
        const step = this.musicStep++;
        // bass every 2 steps
        if (step % 2 === 0) {
          const f = bassNotes[(step / 2) % bassNotes.length];
          const o = this.ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.value = f;
          const lp = this.ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 240;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
          o.connect(lp).connect(g).connect(this.musicGain);
          o.start(t);
          o.stop(t + 0.5);
        }
        // arpeggio every step
        const af = arpNotes[step % arpNotes.length];
        const ao = this.ctx.createOscillator();
        ao.type = 'triangle';
        ao.frequency.value = af;
        const ag = this.ctx.createGain();
        ag.gain.setValueAtTime(0.0001, t);
        ag.gain.exponentialRampToValueAtTime(0.16, t + 0.01);
        ag.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        ao.connect(ag).connect(this.musicGain);
        ao.start(t);
        ao.stop(t + 0.24);
        // soft kick on the bar
        if (step % 4 === 0) {
          const k = this.ctx.createOscillator();
          k.type = 'sine';
          k.frequency.setValueAtTime(120, t);
          k.frequency.exponentialRampToValueAtTime(45, t + 0.12);
          const kg = this.ctx.createGain();
          kg.gain.setValueAtTime(0.5, t);
          kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
          k.connect(kg).connect(this.musicGain);
          k.start(t);
          k.stop(t + 0.2);
        }
      };
      tick();
      this.musicTimer = window.setInterval(tick, stepMs);
    } catch { /* ignore */ }
  }

  /** mute / unmute the music bed (engine + nitro stay on) */
  /** settings screen: hard on/off for the music bed */
  setMusicEnabled(on: boolean) {
    if (on && !this.musicOn) this.toggleMusic();
    else if (!on && this.musicOn) this.toggleMusic();
  }

  /**
   * settings screen: the "ENGINE + SFX" chip.
   *
   * Before this, `settings.sfx` was written to the profile and never read
   * anywhere in `src/`, so the chip flipped state and changed nothing. It now
   * gates the engine bed and every one-shot effect.
   */
  setSfxEnabled(on: boolean) {
    this.sfxOn = on;
    if (!on) {
      try {
        const t = this.ctx?.currentTime ?? 0;
        this.oscGain?.gain.setTargetAtTime(0, t, 0.05);
        this.noiseGain?.gain.setTargetAtTime(0, t, 0.05);
      } catch { /* ignore */ }
    }
  }

  get sfxEnabled(): boolean { return this.sfxOn; }

  toggleMusic(): boolean {
    this.musicOn = !this.musicOn;
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicOn ? 0.075 : 0, this.ctx.currentTime, 0.3);
    }
    return this.musicOn;
  }

  stopMusic() {
    if (this.musicTimer !== null) { window.clearInterval(this.musicTimer); this.musicTimer = null; }
    if (this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
  }

  update(rpm: number, speed01: number, throttle: number) {
    if (!this.ctx || !this.osc || !this.oscGain || !this.noiseGain) return;
    if (!this.sfxOn) { this.oscGain.gain.value = 0; this.noiseGain.gain.value = 0; return; }
    try {
      const t = this.ctx.currentTime;
      this.osc.frequency.setTargetAtTime(50 + rpm * 220 + throttle * 30, t, 0.05);
      this.oscGain.gain.setTargetAtTime(0.05 + rpm * 0.1 + throttle * 0.05, t, 0.08);
      this.noiseGain.gain.setTargetAtTime(speed01 * 0.06, t, 0.15);
    } catch { /* ignore */ }
  }

  crash(severity: number) {
    if (!this.ctx || !this.sfxOn) return;
    try {
      const t = this.ctx.currentTime;
      const len = Math.floor(this.ctx.sampleRate * 0.25);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 900 + severity * 600;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.25 + severity * 0.45, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      src.connect(f).connect(g).connect(this.ctx.destination);
      src.start(t);
      // thud
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
      const og = this.ctx.createGain();
      og.gain.setValueAtTime(0.3 + severity * 0.4, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      o.connect(og).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + 0.25);
    } catch { /* ignore */ }
  }

  /** nitro: rising whoosh + airy hiss */
  nitro() {
    if (!this.ctx || !this.sfxOn) return;
    try {
      const t = this.ctx.currentTime;
      // rising sweep
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(90, t);
      o.frequency.exponentialRampToValueAtTime(320, t + 0.45);
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(300, t);
      f.frequency.exponentialRampToValueAtTime(1800, t + 0.4);
      f.Q.value = 3;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      o.connect(f).connect(g).connect(this.ctx.destination);
      o.start(t);
      o.stop(t + 0.75);
      // hiss tail
      const len = Math.floor(this.ctx.sampleRate * 0.7);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const hf = this.ctx.createBiquadFilter();
      hf.type = 'highpass';
      hf.frequency.value = 1200;
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(0.12, t);
      hg.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      src.connect(hf).connect(hg).connect(this.ctx.destination);
      src.start(t);
    } catch { /* ignore */ }
  }

  chime() {
    if (!this.ctx || !this.sfxOn) return;
    try {
      const t = this.ctx.currentTime;
      for (const [f, d] of [[660, 0], [880, 0.09], [1320, 0.18]] as const) {
        const o = this.ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.18, t + d);
        g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.25);
        o.connect(g).connect(this.ctx.destination);
        o.start(t + d);
        o.stop(t + d + 0.3);
      }
    } catch { /* ignore */ }
  }

  win() {
    if (!this.ctx || !this.sfxOn) return;
    try {
      const t = this.ctx.currentTime;
      for (const [f, d] of [[523, 0], [659, 0.12], [784, 0.24], [1046, 0.36]] as const) {
        const o = this.ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.2, t + d);
        g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.4);
        o.connect(g).connect(this.ctx.destination);
        o.start(t + d);
        o.stop(t + d + 0.45);
      }
    } catch { /* ignore */ }
  }
}
