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

  /** the front-end shell owns the menu now; this just bows the race HUD out */
  showMenu(show: boolean) {
    document.body.classList.toggle('menu', show);
  }

  setSpeed(kmh: number, gear: string, rpm: number) {
    this.speedEl.textContent = String(Math.round(kmh));
    this.gearEl.textContent = gear;
    this.rpmEl.style.width = `${Math.round(rpm * 100)}%`;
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
    this.nitroEl.style.width = `${Math.round(Math.max(0, Math.min(1, amount)) * 100)}%`;
    this.nitroWrapEl.classList.toggle('active', active);
  }

  setRace(lap: number, totalLaps: number, position: number, totalCars: number) {
    this.lapEl.textContent = `LAP ${Math.min(lap, totalLaps)} / ${totalLaps}`;
    this.posEl.textContent = `P${position} / ${totalCars}`;
  }

  setTime(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    this.timeEl.textContent = `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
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
