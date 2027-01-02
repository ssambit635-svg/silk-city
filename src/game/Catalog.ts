import { CARS } from './config';
import { VEHICLE_SPECS, SPEC_BY_ID } from './VehicleSpec';

/*
 * Dealership inventory + event calendar.
 *
 * Every car in `CARS` gets a shop entry: price, category, class rating and the
 * tuning headroom that the customisation system reads. `unlock` entries are
 * gated behind a number of race wins; the starter car is free.
 */

export type CarCategory = 'GT' | 'TURBO' | 'HYBRID' | 'HYPERCAR';

export interface DealershipCar {
  key: string;
  label: string;
  sub: string;
  model: string;
  category: CarCategory;
  /** credits */
  price: number;
  /** rating out of 100 (mean of the config spec bars) */
  rating: number;
  /** wins required before the car can be bought (0 = always available) */
  unlockWins: number;
  /** power/weight headline numbers shown in the showroom */
  power: number;
  torque: number;
  weight: number;
  topSpeed: number; // km/h
  zeroToHundred: number; // s
  drivetrain: string;
  description: string;
}

/*
 * The dealership reads its numbers from VehicleSpec, so the price sheet, the
 * garage and the physics can no longer disagree. Only the commercial data
 * (price, unlock gate, blurb) lives here.
 */
const COMMERCIAL: Record<string, { price: number; unlockWins: number; zeroToHundred: number; description: string }> = {
  stingray: {
    price: 0, unlockWins: 0, zeroToHundred: 4.0,
    description: 'Naturally aspirated 6.2 litre V8 GT. Honest steering, huge torque, and the cheapest way to learn the circuit.',
  },
  carx: {
    price: 32000, unlockWins: 0, zeroToHundred: 3.9,
    description: 'Featherweight turbo coupe with a peaky 2.0 four. Highest cornering grip in the class, lowest inertia.',
  },
  polestar: {
    price: 48000, unlockWins: 1, zeroToHundred: 4.5,
    description: 'Supercharged hybrid AWD. Instant torque fill and a flat torque curve make it forgiving out of slow corners.',
  },
  bugatti: {
    price: 160000, unlockWins: 2, zeroToHundred: 2.2,
    description: 'Quad-turbo W16 hypercar. Over a megawatt at full throttle — and it will punish a clumsy right foot.',
  },
};

const STAT_BASE = Object.fromEntries(VEHICLE_SPECS.map((v) => {
  const c = COMMERCIAL[v.id] ?? { price: 0, unlockWins: 0, zeroToHundred: 5, description: '' };
  return [v.id, {
    power: v.powerHp,
    torque: v.torqueNm,
    weight: v.mass,
    topSpeed: v.topSpeedKmh,
    zeroToHundred: c.zeroToHundred,
    drivetrain: v.drivetrain,
    price: c.price,
    unlockWins: c.unlockWins,
    category: v.category,
    description: c.description,
  }];
}));

export const DEALERSHIP: DealershipCar[] = CARS.map((c) => {
  const spec = SPEC_BY_ID[c.key] ?? VEHICLE_SPECS[0];
  const b = STAT_BASE[c.key as keyof typeof STAT_BASE] ?? STAT_BASE.stingray;
  const rating = Math.round(((c.stats[0] + c.stats[1] + c.stats[2]) / 3) * 100);
  return {
    // the spec id IS the car id, so a purchase can never resolve to another car
    key: spec.id,
    label: spec.label,
    sub: spec.sub,
    model: spec.model,
    category: b.category,
    price: b.price,
    rating,
    unlockWins: b.unlockWins,
    power: b.power,
    torque: b.torque,
    weight: b.weight,
    topSpeed: b.topSpeed,
    zeroToHundred: b.zeroToHundred,
    drivetrain: b.drivetrain,
    description: b.description,
  };
});

export function dealershipCar(key: string): DealershipCar | null {
  return DEALERSHIP.find((d) => d.key === key) ?? null;
}

export const CATEGORIES: (CarCategory | 'ALL')[] = ['ALL', 'GT', 'TURBO', 'HYBRID', 'HYPERCAR'];

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

export interface RaceEvent {
  key: string;
  name: string;
  round: string;
  laps: number;
  opponents: number;
  /** rival skill multiplier (1 = the standard grid) */
  aiSkill: number;
  /** weather preset key used for the event */
  weather: string;
  /** credits for finishing */
  prize: number;
  entry: 'free' | string;
  /** unlocked once the player has this many wins */
  unlockWins: number;
  blurb: string;
}

export const EVENTS: RaceEvent[] = [
  {
    key: 'horizon-3',
    name: 'HORIZON GRAND PRIX',
    round: 'ROUND 1 · 3 LAPS',
    laps: 3, opponents: 5, aiSkill: 1, weather: 'golden', prize: 12000, entry: 'free', unlockWins: 0,
    blurb: 'The season opener at golden hour. Six cars, three laps, the full circuit.',
  },
  {
    key: 'dusk-5',
    name: 'DUSK SPRINT',
    round: 'ROUND 2 · 5 LAPS',
    laps: 5, opponents: 5, aiSkill: 1.06, weather: 'overcast', prize: 20000, entry: 'free', unlockWins: 1,
    blurb: 'Longer, faster, and the light is going. Five laps under a heavy sky.',
  },
  {
    key: 'storm-4',
    name: 'STORM CHALLENGE',
    round: 'ROUND 3 · 4 LAPS · WET',
    laps: 4, opponents: 5, aiSkill: 0.96, weather: 'rain', prize: 26000, entry: 'free', unlockWins: 1,
    blurb: 'Standing water, low grip, spray everywhere. A different car in the rain.',
  },
  {
    key: 'midnight-6',
    name: 'MIDNIGHT RUN',
    round: 'ROUND 4 · 6 LAPS · NIGHT',
    laps: 6, opponents: 5, aiSkill: 1.12, weather: 'night', prize: 34000, entry: 'free', unlockWins: 2,
    blurb: 'Six laps in the dark on headlights alone. The hypercars come out.',
  },
];

export function eventByKey(key: string | null): RaceEvent | null {
  return EVENTS.find((e) => e.key === key) ?? null;
}
