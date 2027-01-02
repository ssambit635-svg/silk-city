import { CARS } from './config';
import { DEALERSHIP, EVENTS, CATEGORIES, dealershipCar, type DealershipCar, type RaceEvent } from './Catalog';
import { PARTS, SLOTS, partOption, physicsMods, type PartSlot } from './Customisation';
import type { Customisation, PaintId } from './Save';
import { SHOWROOM_PRESETS } from './Showroom';
import { QUALITY, QUALITY_ORDER } from './PostFx';

/*
 * Horizon X shell UI.
 *
 * The whole front-end (main menu, garage, customisation, dealership, events,
 * collection, settings) lives here as plain DOM driven from one place so the
 * game only has to hand over a small bridge object.
 *
 * Screens are a stack: the main menu is the root, each screen slides over it,
 * and the showroom (3D) stays behind everything so the car is always the hero.
 */

export interface ShellBridge {
  profile: {
    credits(): number;
    addCredits(n: number): void;
    owns(key: string): boolean;
    activeCar(): string;
    custom(key: string): Customisation;
    setCustom(key: string, patch: Partial<Customisation>): void;
    setActiveCar(key: string): void;
    buy(key: string): boolean;
    buyPart(key: string, slot: PartSlot, option: string): boolean;
    ownedParts(key: string): Record<string, string[]>;
    grantPart(key: string, slot: PartSlot, option: string): void;
    lastEvent(): string | null;
    setLastEvent(k: string | null): void;
    wins(): number;
    recordWin(): void;
    bestLap(): number | null;
    setBestLap(t: number): void;
    settings(): { quality: string; weather: string; music: boolean; sfx: boolean };
    setSetting(k: 'quality' | 'weather' | 'music' | 'sfx', v: string | boolean): void;
    wipe(): void;
  };
  previewCar(key: string): void;
  enterEvent(ev: RaceEvent): void;
  showroom(on: boolean): void;
  setLighting(i: number): void;
  lightingIndex(): number;
  setSpin(v: number): void;
  sfx(kind: 'click' | 'hover' | 'buy' | 'deny'): void;
  story(): Promise<void>;
}

type Screen = 'root' | 'garage' | 'customise' | 'events' | 'collection' | 'dealer' | 'settings';

function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

function money(n: number): string {
  return `₡ ${Math.round(n).toLocaleString('en-US')}`;
}

function timeStr(t: number | null): string {
  if (t === null || !Number.isFinite(t)) return '—';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

export class Shell {
  private bridge: ShellBridge;
  private root: HTMLElement;
  private panel: HTMLElement;
  private title: HTMLElement;
  private kicker: HTMLElement;
  private body: HTMLElement;
  private foot: HTMLElement;
  private creditsEl: HTMLElement;
  private carNameEl: HTMLElement;
  private carSubEl: HTMLElement;
  private screen: Screen = 'root';
  private open = true;
  private customSlot: PartSlot = 'paint';
  private dealerCat: string = 'ALL';
  private selectedCar = 'stingray';
  private busy = false;

  constructor(bridge: ShellBridge) {
    this.bridge = bridge;
    this.root = document.getElementById('shell')!;
    this.panel = document.getElementById('panel')!;
    this.title = document.getElementById('pn-title')!;
    this.kicker = document.getElementById('pn-kicker')!;
    this.body = document.getElementById('pn-body')!;
    this.foot = document.getElementById('pn-foot')!;
    this.creditsEl = document.getElementById('sh-credits')!;
    this.carNameEl = document.getElementById('sh-carname')!;
    this.carSubEl = document.getElementById('sh-carsub')!;

    this.selectedCar = bridge.profile.activeCar();

    // nav buttons
    for (const btn of Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-nav]'))) {
      btn.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.go(btn.dataset.nav as Screen);
      });
      btn.addEventListener('mouseenter', () => this.bridge.sfx('hover'));
    }
    document.getElementById('pn-close')?.addEventListener('click', () => this.closeScreen());

    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.code === 'Escape') {
        if (this.screen === 'root') return;
        e.preventDefault();
        this.closeScreen();
      }
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if (this.screen === 'root') {
          e.preventDefault();
          this.stepCar(e.code === 'ArrowRight' ? 1 : -1);
        }
      }
    });
    this.render();
  }

  get isOpen(): boolean {
    return this.open;
  }

  get currentScreen(): Screen {
    return this.screen;
  }

  /** hide the whole front-end (race starting) */
  hide() {
    this.open = false;
    this.root.classList.add('hidden');
    this.panel.classList.add('hidden');
  }

  /** bring the main menu back */
  show() {
    this.open = true;
    this.root.classList.remove('hidden');
    this.screen = 'root';
    this.panel.classList.add('hidden');
    this.render();
  }

  /** open a screen directly (used by "Continue"/results) */
  go(screen: Screen) {
    if (screen === 'root') return this.show();
    this.screen = screen;
    this.root.classList.add('hidden');
    this.panel.classList.remove('hidden');
    this.renderScreen();
  }

  closeScreen() {
    this.bridge.sfx('click');
    this.go('root');
  }

  private stepCar(dir: number) {
    // preview the next car the player owns
    const owned = CARS.filter((c) => this.bridge.profile.owns(c.key)).map((c) => c.key);
    if (!owned.length) return;
    const i = owned.indexOf(this.selectedCar);
    const next = owned[(i + dir + owned.length) % owned.length];
    this.previewCar(next);
  }

  /** show a car in the showroom (and make it the active one) */
  private previewCar(key: string) {
    this.selectedCar = key;
    this.bridge.profile.setActiveCar(key);
    this.bridge.previewCar(key);
    this.render();
    if (this.screen !== 'root') this.renderScreen();
  }

  /* ------------------------------------------------------------------ */
  /* main menu                                                           */
  /* ------------------------------------------------------------------ */

  private render() {
    if (!this.open) return;
    const p = this.bridge.profile;
    // the save profile owns the active car — mirror it so the hero card can
    // never show the previous car after a swap from anywhere in the game
    this.selectedCar = p.activeCar();
    this.creditsEl.textContent = money(p.credits());
    const car = CARS.find((c) => c.key === this.selectedCar) ?? CARS[0];
    this.carNameEl.textContent = car.label;
    this.carSubEl.textContent = car.sub;
    const cont = document.getElementById('nav-continue') as HTMLButtonElement | null;
    if (cont) {
      const ev = this.bridge.profile.lastEvent();
      const startBtn = document.getElementById('sh-start');
      if (startBtn) startBtn.textContent = ev ? 'RESUME SESSION' : 'START ENGINE';
    }
    const ownedDot = document.getElementById('owned-count');
    if (ownedDot) {
      const owned = CARS.filter((c) => p.owns(c.key)).length;
      ownedDot.textContent = `${owned} / ${CARS.length} OWNED`;
    }
  }

  /* ------------------------------------------------------------------ */
  /* panel screens                                                       */
  /* ------------------------------------------------------------------ */

  private renderScreen() {
    if (this.screen === 'root') return;
    this.renderCredits();
    switch (this.screen) {
      case 'garage': return this.renderGarage();
      case 'customise': return this.renderCustomise();
      case 'events': return this.renderEvents();
      case 'collection': return this.renderCollection();
      case 'dealer': return this.renderDealer();
      case 'settings': return this.renderSettings();
    }
  }

  /** brief on-screen confirmation so a click never feels dead */
  private toastTimer: number | null = null;
  private toast(msg: string) {
    let el = document.getElementById('pn-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pn-toast';
      this.panel.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      el!.classList.remove('show');
      this.toastTimer = null;
    }, 2200);
  }

  /* ---- GARAGE: lighting presets, specs, owned cars --------------------- */
  private renderGarage() {
    const p = this.bridge.profile;
    const key = this.selectedCar;
    const car = dealershipCar(key) ?? DEALERSHIP[0];
    const c = CARS.find((x) => x.key === key) ?? CARS[0];
    const custom = p.custom(key);
    const mods = physicsMods(custom);
    const power = Math.round(car.power * mods.powerMul);
    const weight = Math.round(car.weight * mods.massMul);
    const rating = Math.round(car.rating * (0.6 + mods.powerMul * 0.2 + mods.gripMul * 0.2));

    this.kicker.textContent = 'GARAGE';
    this.title.textContent = 'YOUR COLLECTION';
    this.body.innerHTML = `
      <div class="pn-grid">
        <div class="pn-col pn-col-car">
          <div class="stat-list">
            ${statRow('POWER', `${power} hp`)}
            ${statRow('TORQUE', `${car.torque} Nm`)}
            ${statRow('WEIGHT', `${weight} kg`)}
            ${statRow('0–100', `${car.zeroToHundred.toFixed(1)} s`)}
            ${statRow('TOP SPEED', `${car.topSpeed} km/h`)}
            ${statRow('DRIVETRAIN', car.drivetrain)}
            ${statRow('RATING', `${rating} / 100`)}
          </div>
          <div class="light-row" id="light-row"></div>
        </div>
        <div class="pn-col pn-col-list">
          <div class="list-title">OWNED VEHICLES</div>
          <div class="car-list" id="car-list"></div>
        </div>
      </div>`;

    // lighting presets
    const lightRow = this.body.querySelector('#light-row')!;
    SHOWROOM_PRESETS.forEach((lp, i) => {
      const b = h(`<button class="chip${i === this.bridge.lightingIndex() ? ' on' : ''}">${lp.label}</button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.bridge.setLighting(i);
        this.renderGarage();
        this.toast(`LIGHTING · ${lp.label}`);
      });
      lightRow.appendChild(b);
    });

    // owned car list
    const listEl = this.body.querySelector('#car-list')!;
    for (const carEntry of CARS) {
      if (!p.owns(carEntry.key)) continue;
      const d = dealershipCar(carEntry.key);
      const row = h(`<button class="car-list-row${carEntry.key === key ? ' on' : ''}">
        <span class="clr-name">${carEntry.label}</span>
        <span class="clr-sub">${carEntry.sub}</span>
        <span class="clr-power">${d?.power ?? 0} hp</span>
      </button>`);
      row.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.previewCar(carEntry.key);
      });
      listEl.appendChild(row);
    }

    this.foot.innerHTML = '';
    const customise = h(`<button class="pn-btn pn-primary">CUSTOMISE ▶</button>`);
    customise.addEventListener('click', () => this.go('customise'));
    const race = h(`<button class="pn-btn">RACE THIS CAR</button>`);
    race.addEventListener('click', () => {
      this.screen = 'root';
      this.bridge.enterEvent(EVENTS[0]);
    });
    this.foot.append(customise, race);
    void c;
  }

  /* ---- CUSTOMISATION: slots + options + live preview ------------------- */
  private renderCustomise() {
    const p = this.bridge.profile;
    const key = this.selectedCar;
    const custom = p.custom(key);
    const owned = p.ownedParts(key);
    const mods = physicsMods(custom);

    this.kicker.textContent = 'CUSTOMISATION';
    this.title.textContent = CARS.find((c) => c.key === key)?.label ?? 'CAR';
    this.body.innerHTML = `
      <div class="cust-wrap">
        <div class="slot-tabs" id="slot-tabs"></div>
        <div class="slot-body" id="slot-body"></div>
        <div class="cust-summary" id="cust-summary"></div>
      </div>`;

    const tabs = this.body.querySelector('#slot-tabs')!;
    for (const s of SLOTS) {
      const b = h(`<button class="slot-tab${s.slot === this.customSlot ? ' on' : ''}">
        <span class="st-icon">${s.icon}</span><span class="st-label">${s.label}</span>
      </button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.customSlot = s.slot;
        this.renderCustomise();
      });
      tabs.appendChild(b);
    }

    const slotBody = this.body.querySelector('#slot-body')!;
    const slotDef = SLOTS.find((s) => s.slot === this.customSlot)!;
    slotBody.innerHTML = `<div class="slot-note">${slotDef.note}</div>`;
    const options = PARTS[this.customSlot];
    const current = (custom as unknown as Record<string, string>)[this.customSlot];
    for (const o of options) {
      const isOwned = o.price === 0 || (owned[this.customSlot] ?? []).includes(o.key) || this.customSlot === 'paint';
      const on = o.key === current;
      const card = h(`<button class="opt-card${on ? ' on' : ''}">
        <span class="opt-title">${o.label}</span>
        <span class="opt-blurb">${o.blurb}</span>
        <span class="opt-price">${this.customSlot === 'paint' ? 'INCLUDED' : o.price === 0 ? 'STOCK' : isOwned ? 'OWNED' : money(o.price)}</span>
      </button>`);
      card.addEventListener('click', () => {
        if (!isOwned) {
          // buy the part first
          if (!this.bridge.profile.buyPart(key, this.customSlot, o.key)) {
            this.bridge.sfx('deny');
            return;
          }
          this.bridge.profile.grantPart(key, this.customSlot, o.key);
        }
        this.bridge.sfx('click');
        this.bridge.profile.setCustom(key, { [this.customSlot]: o.key } as Partial<Customisation>);
        this.bridge.previewCar(key);
        this.renderCustomise();
        this.toast(`${o.label} FITTED`);
      });
      slotBody.appendChild(card);
    }

    const summary = this.body.querySelector('#cust-summary')!;
    summary.innerHTML = `
      <span>POWER <b>×${mods.powerMul.toFixed(2)}</b></span>
      <span>GRIP <b>×${mods.gripMul.toFixed(2)}</b></span>
      <span>MASS <b>×${mods.massMul.toFixed(2)}</b></span>
      <span>DRAG <b>×${mods.dragMul.toFixed(2)}</b></span>`;

    this.foot.innerHTML = '';
    const done = h(`<button class="pn-btn pn-primary">DONE</button>`);
    done.addEventListener('click', () => this.closeScreen());
    this.foot.append(done);
  }

  /* ---- EVENTS ---------------------------------------------------------- */
  private renderEvents() {
    const p = this.bridge.profile;
    const wins = p.wins();
    this.kicker.textContent = 'EVENTS';
    this.title.textContent = 'CHAMPIONSHIP';
    this.body.innerHTML = `<div class="event-grid" id="event-grid"></div>`;
    const grid = this.body.querySelector('#event-grid')!;
    for (const ev of EVENTS) {
      const locked = wins < ev.unlockWins;
      const card = h(`<button class="event-card${locked ? ' locked' : ''}">
        <span class="ev-round">${ev.round}</span>
        <span class="ev-name">${ev.name}</span>
        <span class="ev-blurb">${ev.blurb}</span>
        <span class="ev-meta"><span>${ev.laps} LAPS</span><span>${ev.opponents} RIVALS</span><span>${money(ev.prize)}</span></span>
        ${locked ? `<span class="ev-lock">LOCKED · ${ev.unlockWins - wins} MORE WIN${ev.unlockWins - wins === 1 ? '' : 'S'}</span>` : ''}
      </button>`);
      if (!locked) {
        card.addEventListener('click', () => {
          this.bridge.sfx('click');
          this.bridge.profile.setLastEvent(ev.key);
          this.bridge.enterEvent(ev);
        });
      }
      grid.appendChild(card);
    }
    this.foot.innerHTML = '';
    const back = h(`<button class="pn-btn">BACK</button>`);
    back.addEventListener('click', () => this.closeScreen());
    this.foot.append(back);
  }

  /* ---- CAR COLLECTION -------------------------------------------------- */
  private renderCollection() {
    const p = this.bridge.profile;
    const wins = p.wins();
    const activeKey = p.activeCar();
    this.kicker.textContent = 'CAR COLLECTION';
    this.title.textContent = 'GARAGE INVENTORY';
    this.body.innerHTML = `<div class="coll-grid" id="coll-grid"></div>`;
    const grid = this.body.querySelector('#coll-grid')!;
    for (const d of DEALERSHIP) {
      const owned = p.owns(d.key);
      const locked = wins < d.unlockWins;
      // the inventory is read-only: it never spends credits, it sends you to
      // the dealership to buy — so a stray click can't empty the wallet
      const state = owned
        ? (d.key === activeKey ? 'ACTIVE CAR' : 'DRIVE THIS CAR')
        : locked ? `LOCKED · ${d.unlockWins - wins} WINS` : `BUY IN DEALERSHIP · ${money(d.price)}`;
      const card = h(`<button class="coll-card${owned ? '' : ' locked'}${d.key === activeKey ? ' on' : ''}">
        <span class="cc-cat">${d.category}</span>
        <span class="cc-name">${d.label}</span>
        <span class="cc-sub">${d.sub}</span>
        <span class="cc-stats">
          <span>${d.power} hp</span><span>${d.weight} kg</span><span>${d.topSpeed} km/h</span>
        </span>
        <span class="cc-state">${state}</span>
      </button>`);
      card.addEventListener('click', () => {
        if (owned) {
          this.bridge.sfx('click');
          this.previewCar(d.key);
          this.toast(`${d.label} · NOW YOUR ACTIVE CAR`);
          return;
        }
        // unowned: never charge here, go and buy it with the full dealer flow
        this.bridge.sfx('click');
        this.go('dealer');
        this.toast(locked
          ? `LOCKED · WIN ${d.unlockWins} ROUND${d.unlockWins === 1 ? '' : 'S'} TO UNLOCK ${d.label}`
          : `${d.label} · ${money(d.price)} IN THE DEALERSHIP`);
      });
      grid.appendChild(card);
    }
    this.foot.innerHTML = '';
    const dealer = h(`<button class="pn-btn pn-primary">OPEN DEALERSHIP ▶</button>`);
    dealer.addEventListener('click', () => this.go('dealer'));
    const back = h(`<button class="pn-btn">BACK</button>`);
    back.addEventListener('click', () => this.closeScreen());
    this.foot.append(dealer, back);
  }

  /* ---- DEALERSHIP ------------------------------------------------------ */
  private renderDealer() {
    const p = this.bridge.profile;
    const wins = p.wins();
    this.kicker.textContent = 'DEALERSHIP';
    this.title.textContent = 'HORIZON MOTORWORKS';
    this.body.innerHTML = `
      <div class="dealer-cats" id="dealer-cats"></div>
      <div class="dealer-grid" id="dealer-grid"></div>`;
    const cats = this.body.querySelector('#dealer-cats')!;
    for (const c of CATEGORIES) {
      const b = h(`<button class="chip${c === this.dealerCat ? ' on' : ''}">${c}</button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.dealerCat = c;
        this.renderDealer();
      });
      cats.appendChild(b);
    }
    const grid = this.body.querySelector('#dealer-grid')!;
    for (const d of DEALERSHIP) {
      if (this.dealerCat !== 'ALL' && d.category !== this.dealerCat) continue;
      const owned = p.owns(d.key);
      const locked = wins < d.unlockWins;
      const card = h(`<button class="dealer-card${owned ? ' owned' : ''}${locked ? ' locked' : ''}">
        <span class="dc-cat">${d.category}</span>
        <span class="dc-name">${d.label}</span>
        <span class="dc-sub">${d.sub}</span>
        <span class="dc-desc">${d.description}</span>
        <span class="dc-stats">
          <span><b>${d.power}</b> hp</span><span><b>${d.torque}</b> Nm</span>
          <span><b>${d.weight}</b> kg</span><span><b>${d.zeroToHundred.toFixed(1)}</b> s</span>
          <span><b>${d.topSpeed}</b> km/h</span><span><b>${d.rating}</b> rating</span>
        </span>
        <span class="dc-price">${owned ? 'OWNED' : locked ? `LOCKED · ${d.unlockWins - wins} WINS` : money(d.price)}</span>
      </button>`);
      card.addEventListener('mouseenter', () => {
        if (!this.busy) this.bridge.previewCar(d.key);
      });
      card.addEventListener('click', () => {
        if (owned) {
          this.bridge.sfx('click');
          this.previewCar(d.key);
          return;
        }
        if (locked) {
          this.bridge.sfx('deny');
          this.toast(`LOCKED · WIN ${d.unlockWins} ROUND${d.unlockWins === 1 ? '' : 'S'} TO UNLOCK`);
          return;
        }
        if (this.bridge.profile.buy(d.key)) {
          this.bridge.sfx('buy');
          this.previewCar(d.key);
          this.renderDealer();
          this.renderCredits();
          this.toast(`${d.label} ADDED TO YOUR GARAGE`);
        } else {
          this.bridge.sfx('deny');
          this.toast(`NOT ENOUGH CREDITS · NEED ${money(d.price)}`);
        }
      });
      grid.appendChild(card);
    }
    this.foot.innerHTML = '';
    this.renderCredits();
    const back = h(`<button class="pn-btn">BACK</button>`);
    back.addEventListener('click', () => this.closeScreen());
    this.foot.append(back);
  }

  private renderCredits() {
    this.creditsEl.textContent = money(this.bridge.profile.credits());
    const el = document.getElementById('pn-credits');
    if (el) el.textContent = money(this.bridge.profile.credits());
  }

  /* ---- SETTINGS -------------------------------------------------------- */
  private renderSettings() {
    const s = this.bridge.profile.settings();
    this.kicker.textContent = 'SETTINGS';
    this.title.textContent = 'OPTIONS';
    this.body.innerHTML = `
      <div class="set-wrap">
        <div class="set-block">
          <div class="set-title">GRAPHICS PRESET</div>
          <div class="chip-row" id="set-quality"></div>
        </div>
        <div class="set-block">
          <div class="set-title">WEATHER</div>
          <div class="chip-row" id="set-weather"></div>
        </div>
        <div class="set-block">
          <div class="set-title">AUDIO</div>
          <div class="chip-row" id="set-audio"></div>
        </div>
        <div class="set-block">
          <div class="set-title">PROFILE</div>
          <div class="set-meta">
            <span>BEST LAP <b>${timeStr(this.bridge.profile.bestLap())}</b></span>
            <span>WINS <b>${this.bridge.profile.wins()}</b></span>
          </div>
          <div class="chip-row" id="set-wipe"></div>
        </div>
      </div>`;

    const qRow = this.body.querySelector('#set-quality')!;
    for (const q of QUALITY_ORDER) {
      const b = h(`<button class="chip${s.quality === q ? ' on' : ''}">${QUALITY[q].label}</button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.bridge.profile.setSetting('quality', q);
        this.bridge.previewCar(this.selectedCar);
        this.renderSettings();
      });
      qRow.appendChild(b);
    }
    const wRow = this.body.querySelector('#set-weather')!;
    for (const w of ['golden', 'day', 'overcast', 'rain', 'night', 'winter']) {
      const b = h(`<button class="chip${s.weather === w ? ' on' : ''}">${w.toUpperCase()}</button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.bridge.profile.setSetting('weather', w);
        this.renderSettings();
      });
      wRow.appendChild(b);
    }
    const aRow = this.body.querySelector('#set-audio')!;
    for (const [k, label] of [['music', 'MUSIC'], ['sfx', 'ENGINE + SFX']] as const) {
      const on = !!s[k];
      const b = h(`<button class="chip${on ? ' on' : ''}">${label}: ${on ? 'ON' : 'OFF'}</button>`);
      b.addEventListener('click', () => {
        this.bridge.sfx('click');
        this.bridge.profile.setSetting(k, !on);
        this.renderSettings();
      });
      aRow.appendChild(b);
    }
    const wRow2 = this.body.querySelector('#set-wipe')!;
    const wipe = h(`<button class="chip danger">RESET SAVE</button>`);
    wipe.addEventListener('click', () => {
      if (wipe.dataset.armed === '1') {
        this.bridge.profile.wipe();
        this.bridge.sfx('click');
        this.previewCar('stingray');
        this.renderSettings();
        this.renderCredits();
      } else {
        wipe.dataset.armed = '1';
        wipe.textContent = 'CONFIRM RESET?';
      }
    });
    wRow2.appendChild(wipe);
    const wipe2 = h(`<button class="chip">START OVER</button>`);
    wipe2.style.display = 'none';
    wRow2.appendChild(wipe2);

    this.foot.innerHTML = '';
    const back = h(`<button class="pn-btn">BACK</button>`);
    back.addEventListener('click', () => this.closeScreen());
    this.foot.append(back);
  }

  /* ---- helpers --------------------------------------------------------- */

  /** called when a purchase or event changes money or ownership */
  refresh() {
    if (!this.open) return;
    this.render();
    if (this.screen !== 'root') this.renderScreen();
  }

  /** the race results came back: award prize money + count the win */
  award(prize: number, won: boolean, lap: number | null) {
    const p = this.bridge.profile;
    p.addCredits(prize);
    if (won) p.recordWin();
    if (lap !== null) p.setBestLap(lap);
  }

  /** garage card spec helper */
  carOf(key: string) {
    return dealershipCar(key);
  }
}

function statRow(label: string, value: string): string {
  return `<div class="stat-row"><span>${label}</span><b>${value}</b></div>`;
}

export function pendingPaint(key: string): PaintId {
  const c = CARS.find((x) => x.key === key);
  return (c?.paint ?? 'red') as PaintId;
}

export { partOption };
export type { DealershipCar, RaceEvent };
