/*
 * Debug overlay: fps, speed, mounted state, position. Toggle with ` (backquote).
 * Dev key V toggles foot positions + planted-foot drift (Phase 1.17).
 */
export interface DebugStats {
  fps: number;
  preset?: string; // quality preset name, shown next to fps
  frameMs?: number; // frame time in ms
  drawCalls?: number;
  chunks?: number; // loaded outer chunks
  houses?: number; // timber houses built in the villages (Phase 1.20)
  grounded?: boolean; // player feet on ground (Phase 1.21)
  collisHits?: number; // collider pushes last frame
  falls?: number; // fall-through respawns this session
  boundsHit?: boolean; // clamped by world bound last frame
  instances?: number; // visible instances (chunks + grass pool)
  postMs?: number; // cinematic chain cost (ms); undefined = post off
  postLabel?: string;
  speed: number; // m/s
  mounted: boolean;
  gait: string; // on-foot gait label or horse gait
  x: number;
  y: number;
  z: number;
  footDebug?: string; // foot positions + planted drift (dev key V)
}

export class DebugOverlay {
  private el: HTMLElement;
  visible = true;

  constructor(el: HTMLElement) {
    this.el = el;
    this.render({
      fps: 0,
      speed: 0,
      mounted: false,
      gait: 'on foot',
      x: 0,
      y: 0,
      z: 0,
    });
  }

  toggle() {
    this.visible = !this.visible;
    this.el.classList.toggle('hidden', !this.visible);
  }

  render(s: DebugStats) {
    if (!this.visible) return;
    const kmh = Math.round(s.speed * 3.6);
    this.el.innerHTML =
      `<b>WIND ISLE</b> · debug \`<b>\`</b> to hide · <b>P</b> quality\n` +
      `FPS      <b>${Math.round(s.fps)}</b>${s.preset ? ` · <b>${s.preset}</b>` : ''}${s.frameMs !== undefined ? ` · ${s.frameMs.toFixed(1)} ms` : ''}\n` +
      (s.drawCalls !== undefined ? `DRAW     calls <b>${s.drawCalls}</b>\n` : '') +
      (s.postMs !== undefined ? `POST     <b>${s.postLabel ?? 'grade+bloom'}</b> ${s.postMs.toFixed(1)} ms\n` : '') +
      (s.chunks !== undefined ? `CHUNKS   loaded <b>${s.chunks}</b> · instances <b>${(s.instances ?? 0).toLocaleString('en-US')}</b>\n` : '') +
      (s.houses !== undefined ? `HOUSES   built <b>${s.houses}</b>\n` : '') +
      (s.grounded !== undefined ? `GROUND   <b>${s.grounded ? 'yes' : 'no'}</b> · collis hits <b>${s.collisHits ?? 0}</b> · falls <b>${s.falls ?? 0}</b>${s.boundsHit ? ' · <b>BOUND CLAMP</b>' : ''}\n` : '') +
      `STATE    <b>${s.mounted ? 'RIDING' : 'ON FOOT'}</b> · ${s.gait}\n` +
      `SPEED    <b>${s.speed.toFixed(1)} m/s</b> (${kmh} km/h)\n` +
      (s.footDebug ? `${s.footDebug}\n` : '') +
      `POS      x ${s.x.toFixed(1)} · y ${s.y.toFixed(1)} · z ${s.z.toFixed(1)}`;
  }
}
