import { AudioEngine, POWERTRAINS, gearState, type PowertrainProfile, type EngineInput } from './game/AudioEngine';

/*
 * Audio comparison page: renders each powertrain with the game's own
 * synthesiser inside an OfflineAudioContext and hands back a WAV blob, so the
 * four engine configurations can be compared side by side without driving.
 */

const CLIP_SECONDS = 9;

/** a synthetic lap-ette: idle, launch, run up through the gears, lift off */
function driveScript(p: PowertrainProfile, t: number): EngineInput {
  const x = t / CLIP_SECONDS;
  // speed ramps 0 -> top, holds, then drops
  let speed01: number;
  if (x < 0.08) speed01 = 0.02;
  else if (x < 0.82) speed01 = 0.02 + ((x - 0.08) / 0.74) * 0.96;
  else speed01 = 0.98 - ((x - 0.82) / 0.18) * 0.55;
  const throttle = x < 0.08 ? 0.12 : x < 0.82 ? 1 : 0.05;
  const speed = speed01 * p.topSpeed;
  const gs = gearState(p, speed);
  return {
    rpm: Math.max(0.1, gs.rpm),
    speed01,
    throttle,
    gear: gs.gear,
    boosting: x > 0.55 && x < 0.75,
    drifting: false,
    offTrack: false,
    speed,
  };
}

async function renderClip(p: PowertrainProfile): Promise<Blob> {
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, sr * CLIP_SECONDS, sr);
  const eng = new AudioEngine(p);
  eng.ensure(ctx);

  // step the synthesiser the way the game does: 60 Hz of control updates
  const step = 1 / 60;
  let gear = 0;
  for (let t = 0; t < CLIP_SECONDS; t += step) {
    const input = driveScript(p, t);
    if (input.gear !== gear) { eng.shift(input.gear > gear); gear = input.gear; }
    // the synthesiser schedules against ctx.currentTime, which an offline
    // context keeps at 0 — feed it the script time instead
    const probe = eng as unknown as { ctx: BaseAudioContext };
    Object.defineProperty(probe.ctx, 'currentTime', { get: () => t, configurable: true });
    eng.update(step, input);
  }

  const buf = await ctx.startRendering();
  return encodeWav(buf);
}

function encodeWav(buf: AudioBuffer): Blob {
  const numCh = buf.numberOfChannels;
  const len = buf.length;
  const out = new ArrayBuffer(44 + len * numCh * 2);
  const view = new DataView(out);
  const w = (off: number, str: string) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); view.setUint32(4, 36 + len * numCh * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, numCh, true);
  view.setUint32(24, buf.sampleRate, true); view.setUint32(28, buf.sampleRate * numCh * 2, true);
  view.setUint16(32, numCh * 2, true); view.setUint16(34, 16, true);
  w(36, 'data'); view.setUint32(40, len * numCh * 2, true);
  let off = 44;
  const chans: Float32Array[] = [];
  for (let c = 0; c < numCh; c++) chans.push(buf.getChannelData(c));
  let peak = 0;
  for (let i = 0; i < len; i++) for (let c = 0; c < numCh; c++) peak = Math.max(peak, Math.abs(chans[c][i]));
  const norm = peak > 0 ? 0.85 / peak : 1;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i] * norm));
      view.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

const rows = document.getElementById('rows')!;
const ids = Object.keys(POWERTRAINS);
const list: { p: PowertrainProfile; url: string; blob: Blob }[] = [];

for (const id of ids) {
  const p = POWERTRAINS[id];
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `
    <div class="name">${p.label}<small>${p.cyl * 2} cyl · ${p.idleRpm}–${p.redlineRpm} rpm · ${p.induction.toUpperCase()}</small></div>
    <button disabled>RENDER</button>
    <audio controls preload="none"></audio>
    <div class="status">pending</div>`;
  rows.appendChild(row);
  const btn = row.querySelector('button')!;
  const audio = row.querySelector('audio')!;
  const status = row.querySelector('.status')!;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    status.textContent = 'rendering…';
    const blob = await renderClip(p);
    const url = URL.createObjectURL(blob);
    audio.src = url;
    status.textContent = `${(blob.size / 1024).toFixed(0)} kB`;
    list.push({ p, url, blob });
    await audio.play().catch(() => { /* user gesture */ });
  });
  // auto-render so a headless capture can pick the clips up immediately
  void renderClip(p).then((blob) => {
    const url = URL.createObjectURL(blob);
    audio.src = url;
    btn.disabled = false;
    status.textContent = `${(blob.size / 1024).toFixed(0)} kB`;
    list.push({ p, url, blob });
    (window as unknown as {  AUDIO_CLIPS?: unknown }).AUDIO_CLIPS = list.map((c) => ({
      id: c.p.id, label: c.p.label, url: c.url, size: c.blob.size,
    }));
  });
}
