/* Shrinefall tuning — single source of truth. All units metres/seconds. */

export const ARENA_HALF = 28; // courtyard walls at ±28

export const PLAYER = {
  radius: 0.35,
  eyeHeight: 1.62,
  walkSpeed: 5.2,
  sprintSpeed: 7.4,
  jumpVel: 4.8,
  gravity: 12.5,
  maxHp: 100,
  regenDelay: 4, // s without damage before regen starts
  regenRate: 16, // hp/s
};

export type BotKind = 'ashigaru' | 'runner' | 'brute' | 'duelist' | 'archer';

export interface WaveCfg {
  count: number; // total heads
  hp: number; // ashigaru base hp (kinds multiply)
  speed: number;
  damage: number;
  kinds: Record<BotKind, number>;
}

/** Wave scaling + enemy composition — pure function, unit-tested. */
export function waveConfig(wave: number): WaveCfg {
  const total = 6 + wave * 3;
  const runners = wave >= 2 ? Math.floor(total * 0.25) : 0;
  const duelists = wave >= 3 ? Math.min(4, Math.floor(wave / 2)) : 0;
  const archers = wave >= 5 ? Math.min(4, 1 + Math.floor((wave - 5) / 2)) : 0;
  const brutes = wave >= 4 ? 1 + Math.floor((wave - 4) / 3) : 0;
  const ashigaru = Math.max(3, total - runners - duelists - archers - brutes);
  return {
    count: ashigaru + runners + duelists + archers + brutes,
    hp: 100 + (wave - 1) * 22,
    speed: Math.min(2.2 + wave * 0.08, 3.4),
    damage: 12 + Math.min(wave - 1, 6),
    kinds: { ashigaru, runner: runners, brute: brutes, duelist: duelists, archer: archers },
  };
}

export interface KindDef {
  hpMul: number;
  speedMul: number;
  dmgMul: number;
  scale: number;
  windup: number; // spear wind-up seconds
  attackRange: number;
  strikeRange: number;
  knockResist: number; // 0..1 damage taken by knockback
  torso: string;
}

export const KINDS: Record<BotKind, KindDef> = {
  ashigaru: { hpMul: 1, speedMul: 1, dmgMul: 1, scale: 1, windup: 0.45, attackRange: 2.0, strikeRange: 2.3, knockResist: 0, torso: '#33415e' },
  runner: { hpMul: 0.45, speedMul: 1.55, dmgMul: 0.7, scale: 0.92, windup: 0.18, attackRange: 1.8, strikeRange: 2.1, knockResist: -0.2, torso: '#6e3326' },
  brute: { hpMul: 4.2, speedMul: 0.62, dmgMul: 2.2, scale: 1.45, windup: 0.7, attackRange: 2.4, strikeRange: 3.0, knockResist: 0.75, torso: '#3a3348' },
  duelist: { hpMul: 1.1, speedMul: 1.25, dmgMul: 1.3, scale: 1.02, windup: 0.3, attackRange: 2.2, strikeRange: 2.5, knockResist: 0.1, torso: '#5a2f3f' },
  archer: { hpMul: 0.8, speedMul: 0.85, dmgMul: 0.85, scale: 0.98, windup: 1.1, attackRange: 18, strikeRange: 18, knockResist: 0, torso: '#3f4a3a' },
};

/** Shrine core (the bell) — Phase 2 objective. */
export const CORE = {
  maxHp: 300,
  targetX: 0,
  targetZ: -15.2, // ground point in front of the shrine porch where bell-strikers gather
  arriveDist: 1.6,
};

/** Throwable ashigaru bomb (F key). */
export const BOMB = {
  price: 300,
  maxCarry: 3,
  radius: 4.2,
  maxDamage: 220,
  fuse: 1.4,
};

/** Pure blast falloff: full damage at centre, 0 at edge. */
export function blastDamage(dist: number): number {
  const f = Math.max(0, 1 - dist / BOMB.radius);
  return Math.round(BOMB.maxDamage * f * f * 0.4 + BOMB.maxDamage * f * 0.6);
}

/** Bow limb bend (radians total across the limb) at a draw charge. */
export function limbBendRad(charge: number): number {
  const c = Math.max(0, Math.min(1, charge));
  return Math.pow(c, 1.15) * 0.9;
}

/** Player arrow speed (m/s) at a draw charge: lobbed tap → flat full draw. */
export function bowArrowSpeed(charge: number): number {
  const c = Math.max(0, Math.min(1, charge));
  return 16 + 26 * c;
}

/** Bow draw curve: quick-tap 0.45× → full draw 1× damage. */
export function bowDrawMul(charge: number): number {
  const c = Math.max(0, Math.min(1, charge));
  return 0.45 + 0.55 * c;
}

/** Pickup drop roll. rng() in [0,1). Brutes always drop health. */
export function rollDrop(rng: () => number, isBrute: boolean): 'health' | 'ammo' | null {
  if (isBrute) return 'health';
  const r = rng();
  if (r < 0.04) return 'health';
  if (r < 0.09) return 'ammo';
  return null;
}

export const WAVE = {
  intermission: 6, // s between waves
  spawnInterval: 1.1,
  maxAlive: 12,
};

export const POINTS = {
  kill: 100,
  headshotKill: 150,
  waveBonus(wave: number) {
    return 100 + wave * 50;
  },
};

export const PRICES = {
  rifle: 500,
  rifleAmmo: 200, // refill reserve to full-ish (+32)
  katana: 750,
  heal: 250,
  healAmount: 60,
};

export const BOT = {
  radius: 0.38,
  headshotMul: 2.2, // applied by weapons on top of base damage (katana: no headshot)
  attackRange: 2.0,
  strikeRange: 2.3,
  windup: 0.45,
  recover: 0.9,
  separation: 0.9, // desired min distance between bots
};
