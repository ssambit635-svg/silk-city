/* DOM HUD — speed, gear, lap/position race tower, messages, debug. */

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e;
}

export class HUD {
  private speedEl = el('speed');
  private gearEl = el('gear');
  private rpmEl = el('rpm');
  private lapEl = el('lap');
  private posEl = el('pos');
  private timeEl = el('time');
  private msgEl = el('msg');
  private debugEl = el('debug');
  private nitroEl = el('nitro');
  private nitroWrapEl = el('nitrowrap');
  private msgUntil = 0;
  private time = 0;
  /** last written values — the DOM is only touched when a value really changed */
  private lastSpeed = -1;
  private lastGear = '';
  private lastRpm = -1;
  private lastNitro = -1;
  private lastNitroOn = false;
  private lastLap = '';
  private lastPos = '';
  private lastTime = '';

  /** the front-end shell owns the menu now; this just bows the race HUD out */
  showMenu(show: boolean) {
    document.body.classList.toggle('menu', show);
  }

  setSpeed(kmh: number, gear: string, rpm: number) {
    // Writing textContent every frame forces a style recalculation and a paint
    // of the HUD layer on every frame even when nothing visible changed (a car
    // sitting at 0 km/h, a gear that is always 'D'). Only touch the DOM on a
    // real change — at speed this is still ~60 writes/s, at rest it is zero.
    const s = Math.round(kmh);
    if (s !== this.lastSpeed) { this.lastSpeed = s; this.speedEl.textContent = String(s); }
    if (gear !== this.lastGear) { this.lastGear = gear; this.gearEl.textContent = gear; }
    const r = Math.round(Math.max(0, Math.min(1, rpm)) * 100);
    if (r !== this.lastRpm) { this.lastRpm = r; this.rpmEl.style.width = `${r}%`; }
  }

  /** show / hide the end-of-race results panel */
  setResults(html: string | null) {
    const el = document.getElementById('results');
    if (!el) return;
    if (html === null) {
      el.classList.add('hidden');
      el.innerHTML = '';
    } else {
      el.innerHTML = html;
      el.classList.remove('hidden');
    }
  }

  setNitro(amount: number, active: boolean) {
    const pct = Math.round(Math.max(0, Math.min(1, amount)) * 100);
    if (pct !== this.lastNitro) { this.lastNitro = pct; this.nitroEl.style.width = `${pct}%`; }
    if (active !== this.lastNitroOn) {
      this.lastNitroOn = active;
      this.nitroWrapEl.classList.toggle('active', active);
    }
  }

  setRace(lap: number, totalLaps: number, position: number, totalCars: number) {
    const lapText = `LAP ${Math.min(lap, totalLaps)} / ${totalLaps}`;
    if (lapText !== this.lastLap) { this.lastLap = lapText; this.lapEl.textContent = lapText; }
    const posText = `P${position} / ${totalCars}`;
    if (posText !== this.lastPos) { this.lastPos = posText; this.posEl.textContent = posText; }
  }

  setTime(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    const text = `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
    if (text !== this.lastTime) { this.lastTime = text; this.timeEl.textContent = text; }
  }

  message(text: string, dur = 2.2) {
    this.msgEl.textContent = text;
    this.msgEl.style.opacity = '1';
    this.msgUntil = this.time + dur;
  }

  setDebug(text: string | null) {
    if (text === null) this.debugEl.classList.add('hidden');
    else {
      this.debugEl.classList.remove('hidden');
      this.debugEl.textContent = text;
    }
  }

  update(dt: number) {
    this.time += dt;
    if (this.msgUntil && this.time > this.msgUntil) {
      this.msgEl.style.opacity = '0';
      this.msgUntil = 0;
    }
  }
}
