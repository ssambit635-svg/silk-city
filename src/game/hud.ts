/* DOM HUD — all elements pre-built in index.html. */

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e;
}

export class Hud {
  private crosshair = el('crosshair');
  private hitmarker = el('hitmarker');
  private hpwrap = el('hpwrap');
  private hpbar = el('hpbar');
  private hpnum = el('hpnum');
  private ammowrap = el('ammowrap');
  private wname = el('wname');
  private ammo = el('ammo');
  private pointsWrap = el('points');
  private pointsNum = el('pointsnum');
  private waveinfo = el('waveinfo');
  private wavenum = el('wavenum');
  private enemiesleft = el('enemiesleft');
  private bannerEl = el('banner');
  private bannerT = el('banner-t');
  private bannerS = el('banner-s');
  private promptEl = el('prompt');
  private reloadhint = el('reloadhint');
  private dmgvig = el('dmgvig');
  private debugEl = el('debug');
  private corewrap = el('corewrap');
  private corebar = el('corebar');
  private bombline = el('bombline');
  private dmgdir = el('dmgdir');

  private bannerUntil = 0;
  private hitUntil = 0;
  private dmgDirUntil = 0;
  private dmgOpacity = 0;
  private time = 0;
  private lastHp = 100;

  bind(id: string, fn: () => void) {
    el(id).addEventListener('click', fn);
  }

  showGameHud(v: boolean) {
    const o = v ? '1' : '0';
    this.crosshair.style.opacity = o;
    this.hpwrap.style.opacity = o;
    this.ammowrap.style.opacity = o;
    this.pointsWrap.style.opacity = o;
    this.waveinfo.style.opacity = o;
    this.corewrap.style.opacity = o;
    if (!v) this.setPrompt(null);
  }

  setHealth(hp: number, max: number) {
    this.lastHp = hp;
    const frac = Math.max(0, Math.min(1, hp / max));
    this.hpbar.style.width = `${frac * 100}%`;
    this.hpnum.textContent = String(Math.ceil(Math.max(0, hp)));
  }

  setPoints(n: number) {
    this.pointsNum.textContent = String(n);
  }

  setAmmo(text: string, weaponName: string) {
    this.wname.textContent = weaponName;
    this.ammo.innerHTML = text.length <= 3 && !text.includes('/')
      ? text
      : text.replace(/^(\d+)/, '<span style="font-size:40px">$1</span>');
  }

  setWave(wave: number, remaining: number, state: 'fight' | 'breather') {
    this.wavenum.textContent = wave > 0 ? `WAVE ${wave}` : '';
    this.enemiesleft.textContent =
      state === 'breather' ? 'SHRINE IS QUIET… FOR NOW' : `${remaining} ASHIGARU REMAIN`;
  }

  banner(title: string, sub = '', dur = 2.8) {
    this.bannerT.textContent = title;
    this.bannerS.textContent = sub;
    this.bannerEl.style.opacity = '1';
    this.bannerUntil = this.time + dur;
  }

  hitmarkerShow(headshot: boolean) {
    this.hitmarker.className = headshot ? 'headshot' : '';
    this.hitmarker.id = 'hitmarker';
    this.hitmarker.style.opacity = '1';
    this.hitUntil = this.time + 0.12;
  }

  damageFlash(strength: number) {
    this.dmgOpacity = Math.max(this.dmgOpacity, Math.min(1, strength));
  }

  setPrompt(html: string | null) {
    if (html) {
      this.promptEl.innerHTML = html;
      this.promptEl.style.opacity = '1';
    } else {
      this.promptEl.style.opacity = '0';
    }
  }

  setCore(frac: number, attacking: boolean) {
    this.corebar.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    this.corewrap.classList.toggle('attacking', attacking);
  }

  setBombs(n: number) {
    this.bombline.textContent = n > 0 ? `BOMBS ×${n} [F]` : '';
  }

  /** relAngle: 0 = attacker ahead, + = clockwise (right). */
  showDamageDir(relAngle: number) {
    this.dmgdir.style.transform = `rotate(${relAngle}rad)`;
    this.dmgdir.style.opacity = '1';
    this.dmgDirUntil = this.time + 0.85;
  }

  setReloading(v: boolean) {
    this.reloadhint.style.opacity = v ? '1' : '0';
  }

  setDebug(text: string | null) {
    if (text === null) {
      this.debugEl.classList.add('hidden');
    } else {
      this.debugEl.classList.remove('hidden');
      this.debugEl.textContent = text;
    }
  }

  showOverlay(id: 'menuov' | 'pauseov' | 'gameoverov' | null, stats?: string) {
    for (const o of ['menuov', 'pauseov', 'gameoverov'] as const) {
      el(o).classList.toggle('hidden', o !== id);
    }
    if (stats !== undefined) el('finalstats').innerHTML = stats;
  }

  update(dt: number) {
    this.time += dt;
    if (this.bannerUntil && this.time > this.bannerUntil) {
      this.bannerEl.style.opacity = '0';
      this.bannerUntil = 0;
    }
    if (this.dmgDirUntil && this.time > this.dmgDirUntil) {
      this.dmgdir.style.opacity = '0';
      this.dmgDirUntil = 0;
    }
    if (this.hitUntil && this.time > this.hitUntil) {
      this.hitmarker.style.opacity = '0';
      this.hitUntil = 0;
    }
    this.dmgOpacity = Math.max(0, this.dmgOpacity - dt * 1.4);
    let o = this.dmgOpacity;
    if (this.lastHp > 0 && this.lastHp < 35) {
      o = Math.max(o, 0.28 + 0.12 * Math.sin(this.time * 5));
    }
    this.dmgvig.style.opacity = String(o);
  }
}
