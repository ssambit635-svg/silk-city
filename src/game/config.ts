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

export interface WaveCfg {
  count: number;
  hp: number;
  speed: number;
  damage: number;
}

/** Wave scaling — pure function, unit-tested. */
export function waveConfig(wave: number): WaveCfg {
  return {
    count: 6 + wave * 3,
    hp: 100 + (wave - 1) * 22,
    speed: Math.min(2.2 + wave * 0.08, 3.4),
    damage: 12 + Math.min(wave - 1, 6),
  };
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
