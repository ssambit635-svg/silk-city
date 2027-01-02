/*
 * Persistent player profile for Horizon X.
 *
 * One versioned JSON blob in localStorage: credits, owned cars, the active car,
 * the chosen livery/customisation for every car, the loaded race (for
 * "Continue"), the graphics preset, weather and audio settings.
 *
 * Written defensively: a corrupted or partial save can never stop the game
 * from booting — unknown fields are dropped, missing ones get defaults.
 */

export const SAVE_KEY = 'horizonx.profile.v1';

export type PaintId = 'red' | 'blue' | 'green' | 'amber' | 'white' | 'violet' | 'silver' | 'cyan';

export interface Customisation {
  paint: PaintId;
  wheel: string;
  wheelColour: string;
  spoiler: string;
  splitter: string;
  exhaust: string;
  decal: string;
  interior: string;
}

/** one owned car in the player's garage */
export interface GarageCar {
  key: string;
  /** chassis id — buying a car unlocks its tuning permanently */
  owned: boolean;
  custom: Customisation;
  /** purchased custom parts: "slot:option" ids */
  parts: string[];
  mileage: number;
}

export interface Profile {
  version: 1;
  credits: number;
  cars: Record<string, GarageCar>;
  activeCar: string;
  /** last event the player entered, so the menu can offer Continue */
  lastEvent: string | null;
  bestLap: number | null;
  bestSector: number | null;
  wins: number;
  settings: {
    quality: string;
    weather: string;
    music: boolean;
    sfx: boolean;
  };
  /** timestamp of the last save (ms) */
  savedAt: number;
}

export const DEFAULT_CUSTOM: Customisation = {
  paint: 'red',
  wheel: 'stock',
  wheelColour: 'silver',
  spoiler: 'stock',
  splitter: 'stock',
  exhaust: 'stock',
  decal: 'none',
  interior: 'stock',
};

export const STARTING_CREDITS = 45000;

function cloneCustom(c: Customisation): Customisation {
  return { ...c };
}

export function defaultProfile(): Profile {
  return {
    version: 1,
    credits: STARTING_CREDITS,
    cars: {},
    activeCar: 'stingray',
    lastEvent: null,
    bestLap: null,
    bestSector: null,
    wins: 0,
    settings: { quality: 'ultra', weather: 'golden', music: true, sfx: true },
    savedAt: 0,
  };
}

function storage(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    if (!s) return null;
    // a locked-down browser can throw on access
    const k = '__hx_probe';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}

function isPaint(v: unknown): v is PaintId {
  return typeof v === 'string' && ['red', 'blue', 'green', 'amber', 'white', 'violet', 'silver', 'cyan'].includes(v);
}

function sanitizeCustom(raw: unknown, fallback: PaintId): Customisation {
  const r = (raw ?? {}) as Partial<Customisation>;
  return {
    paint: isPaint(r.paint) ? r.paint : fallback,
    wheel: typeof r.wheel === 'string' ? r.wheel : DEFAULT_CUSTOM.wheel,
    wheelColour: typeof r.wheelColour === 'string' ? r.wheelColour : DEFAULT_CUSTOM.wheelColour,
    spoiler: typeof r.spoiler === 'string' ? r.spoiler : DEFAULT_CUSTOM.spoiler,
    splitter: typeof r.splitter === 'string' ? r.splitter : DEFAULT_CUSTOM.splitter,
    exhaust: typeof r.exhaust === 'string' ? r.exhaust : DEFAULT_CUSTOM.exhaust,
    decal: typeof r.decal === 'string' ? r.decal : DEFAULT_CUSTOM.decal,
    interior: typeof r.interior === 'string' ? r.interior : DEFAULT_CUSTOM.interior,
  };
}

/** merge any stored JSON on top of the defaults */
export function migrate(raw: unknown, cars: { key: string; paint: PaintId }[], owns: (key: string) => boolean): Profile {
  const base = defaultProfile();
  const r = (raw ?? {}) as Partial<Profile>;
  const out: Profile = base;

  if (typeof r.credits === 'number' && Number.isFinite(r.credits)) out.credits = Math.max(0, Math.round(r.credits));
  if (typeof r.activeCar === 'string' && cars.some((c) => c.key === r.activeCar)) out.activeCar = r.activeCar;
  if (typeof r.lastEvent === 'string') out.lastEvent = r.lastEvent;
  if (typeof r.bestLap === 'number' && Number.isFinite(r.bestLap)) out.bestLap = r.bestLap;
  if (typeof r.bestSector === 'number' && Number.isFinite(r.bestSector)) out.bestSector = r.bestSector;
  if (typeof r.wins === 'number' && Number.isFinite(r.wins)) out.wins = Math.max(0, Math.round(r.wins));
  if (typeof r.savedAt === 'number') out.savedAt = r.savedAt;

  if (r.settings && typeof r.settings === 'object') {
    const s = r.settings as Partial<Profile['settings']>;
    if (typeof s.quality === 'string') out.settings.quality = s.quality;
    if (typeof s.weather === 'string') out.settings.weather = s.weather;
    if (typeof s.music === 'boolean') out.settings.music = s.music;
    if (typeof s.sfx === 'boolean') out.settings.sfx = s.sfx;
  }

  for (const car of cars) {
    const stored = (r.cars ?? {})[car.key];
    const owned = stored ? stored.owned !== false : owns(car.key);
    out.cars[car.key] = {
      key: car.key,
      owned,
      custom: sanitizeCustom(stored?.custom, car.paint),
      parts: Array.isArray(stored?.parts) ? stored!.parts.filter((x): x is string => typeof x === 'string') : [],
      mileage: typeof stored?.mileage === 'number' && Number.isFinite(stored.mileage) ? Math.max(0, stored.mileage) : 0,
    };
  }
  // the starter car is always owned
  if (cars.length && out.cars[cars[0].key]) out.cars[cars[0].key].owned = true;
  if (cars.length && !out.cars[out.activeCar]?.owned) out.activeCar = cars[0].key;
  return out;
}

export class SaveStore {
  private profile: Profile;
  private listeners: ((p: Profile) => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.profile = defaultProfile();
  }

  /** load from localStorage (no-op outside the browser / when empty) */
  load(cars: { key: string; paint: PaintId }[], owns: (key: string) => boolean): Profile {
    const s = storage();
    if (!s) {
      this.profile = migrate(null, cars, owns);
      return this.profile;
    }
    let raw: unknown = null;
    try {
      const txt = s.getItem(SAVE_KEY);
      if (txt) raw = JSON.parse(txt);
    } catch {
      raw = null;
    }
    this.profile = migrate(raw, cars, owns);
    return this.profile;
  }

  get data(): Profile {
    return this.profile;
  }

  onChange(fn: (p: Profile) => void) {
    this.listeners.push(fn);
  }

  /** debounced write — one localStorage hit per burst of changes */
  save() {
    this.profile.savedAt = Date.now();
    const s = storage();
    if (!s) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      try {
        s.setItem(SAVE_KEY, JSON.stringify(this.profile));
      } catch {
        /* quota / private mode — the session still works, just not persisted */
      }
    }, 60);
  }

  /** write immediately and notify listeners */
  commit() {
    this.save();
    for (const fn of this.listeners) fn(this.profile);
  }

  addCredits(n: number) {
    this.profile.credits = Math.max(0, Math.round(this.profile.credits + n));
    this.commit();
  }

  spend(n: number): boolean {
    if (this.profile.credits < n) return false;
    this.profile.credits -= n;
    this.commit();
    return true;
  }

  owns(key: string): boolean {
    return !!this.profile.cars[key]?.owned;
  }

  own(key: string) {
    const c = this.profile.cars[key];
    if (c) c.owned = true;
    else this.profile.cars[key] = { key, owned: true, custom: cloneCustom(DEFAULT_CUSTOM), parts: [], mileage: 0 };
    this.commit();
  }

  custom(key: string): Customisation {
    const c = this.profile.cars[key];
    if (!c) {
      this.profile.cars[key] = { key, owned: false, custom: cloneCustom(DEFAULT_CUSTOM), parts: [], mileage: 0 };
      return this.profile.cars[key].custom;
    }
    return c.custom;
  }

  /** purchased part ids for a car, grouped by slot: "slot:option" */
  parts(key: string): string[] {
    return this.custom2(key).parts;
  }

  private custom2(key: string): GarageCar {
    let c = this.profile.cars[key];
    if (!c) {
      c = { key, owned: false, custom: cloneCustom(DEFAULT_CUSTOM), parts: [], mileage: 0 };
      this.profile.cars[key] = c;
    }
    return c;
  }

  /** buy a part with credits (returns false when unaffordable) */
  buyPart(key: string, slot: string, option: string, price: number): boolean {
    const id = `${slot}:${option}`;
    const car = this.custom2(key);
    if (car.parts.includes(id)) {
      this.setCustom(key, { [slot]: option } as Partial<Customisation>);
      return true;
    }
    if (this.profile.credits < price) return false;
    this.profile.credits -= price;
    car.parts.push(id);
    this.setCustom(key, { [slot]: option } as Partial<Customisation>);
    return true;
  }

  grantPart(key: string, slot: string, option: string) {
    const id = `${slot}:${option}`;
    const car = this.custom2(key);
    if (!car.parts.includes(id)) car.parts.push(id);
    this.commit();
  }

  /** buy a car with credits (unlock rules are enforced by the caller) */
  buyCar(key: string, price: number): boolean {
    if (this.owns(key)) return true;
    if (this.profile.credits < price) return false;
    this.profile.credits -= price;
    this.own(key);
    return true;
  }

  setCustom(key: string, patch: Partial<Customisation>) {
    const c = this.custom(key);
    Object.assign(c, patch);
    this.commit();
  }

  /** reset to a fresh profile (settings screen) */
  addWins(n = 1) {
    this.profile.wins = Math.max(0, this.profile.wins + n);
    this.commit();
  }

  wipe(cars: { key: string; paint: PaintId }[], owns: (key: string) => boolean) {
    this.profile = migrate(null, cars, owns);
    const s = storage();
    try {
      s?.removeItem(SAVE_KEY);
    } catch { /* ignore */ }
    this.commit();
  }
}
