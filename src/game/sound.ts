/** Small synthesised sound set, no audio files. */
export class Sound {
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private eng!: { o: OscillatorNode; o2: OscillatorNode; f: BiquadFilterNode; g: GainNode };
  private sir!: { o: OscillatorNode; g: GainNode };
  private skid!: GainNode;
  private noise!: AudioBuffer;

  resume() {
    try {
      if (!this.ctx) this.build();
      void this.ctx?.resume();
    } catch { this.ctx = null; }
  }
  private build() {
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(c.destination);
    const f = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), o2 = c.createOscillator();
    f.type = 'lowpass'; f.frequency.value = 400; g.gain.value = 0;
    o.type = 'sawtooth'; o2.type = 'square';
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.master);
    o.start(); o2.start();
    this.eng = { o, o2, f, g };
    const so = c.createOscillator(), sg = c.createGain();
    so.type = 'triangle'; sg.gain.value = 0;
    so.connect(sg); sg.connect(this.master); so.start();
    this.sir = { o: so, g: sg };
    this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = c.createBufferSource(), bp = c.createBiquadFilter();
    this.skid = c.createGain();
    n.buffer = this.noise; n.loop = true; bp.type = 'bandpass'; bp.frequency.value = 1500; bp.Q.value = 5; this.skid.gain.value = 0;
    n.connect(bp); bp.connect(this.skid); this.skid.connect(this.master); n.start();
  }
  toggle() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.03);
  }
  quiet() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const g of [this.eng.g, this.sir.g, this.skid]) g.gain.setTargetAtTime(0, t, 0.05);
  }
  close() { void this.ctx?.close(); this.ctx = null; }
  engine(speed: number, gas: number, slide: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (speed < 0) { this.eng.g.gain.setTargetAtTime(0, t, 0.1); this.skid.gain.setTargetAtTime(0, t, 0.05); return; }
    const gear = Math.min(4, Math.floor(speed / 10)), rev = (speed - gear * 10) / 10;
    const f = 46 + Math.min(1.3, rev) * 52 + gear * 9 + gas * 8;
    this.eng.o.frequency.setTargetAtTime(f, t, 0.06);
    this.eng.o2.frequency.setTargetAtTime(f * 0.502, t, 0.06);
    this.eng.f.frequency.setTargetAtTime(260 + gas * 420 + speed * 9, t, 0.08);
    this.eng.g.gain.setTargetAtTime(0.1 + gas * 0.07, t, 0.08);
    this.skid.gain.setTargetAtTime(slide ? 0.28 : 0, t, 0.05);
  }
  siren(level: number, time: number) {
    if (!this.ctx) return;
    this.sir.o.frequency.value = 760 + Math.sin(time * 3.2) * 260;
    this.sir.g.gain.setTargetAtTime(level * 0.09, this.ctx.currentTime, 0.1);
  }
  private tone(f: number, at: number, len: number, type: OscillatorType, vol: number, to = f) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + len);
  }
  crash(v: number) {
    if (!this.ctx) return;
    const n = this.ctx.createBufferSource(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter(), t = this.ctx.currentTime;
    n.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = 900 + v * 1800;
    g.gain.setValueAtTime(v * 0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    n.connect(f); f.connect(g); g.connect(this.master); n.start(t, Math.random() * 0.4, 0.45);
    this.tone(95, 0, 0.25, 'sine', v * 0.6, 38);
  }
  coin() { this.tone(880, 0, 0.09, 'triangle', 0.22); this.tone(1320, 0.07, 0.16, 'triangle', 0.22); }
  chime(n: number) { for (let k = 0; k <= n; k++) this.tone([440, 554, 659, 880][k], k * 0.1, 0.3, 'triangle', 0.24); }
  fail() { this.tone(330, 0, 0.3, 'triangle', 0.25, 260); this.tone(247, 0.25, 0.55, 'triangle', 0.25, 160); }
  horn() { this.tone(370, 0, 0.45, 'sawtooth', 0.1); this.tone(466, 0, 0.45, 'sawtooth', 0.1); }
  door() { this.tone(140, 0, 0.1, 'square', 0.12, 60); }
}
