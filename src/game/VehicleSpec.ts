/*
 * Horizon X — vehicle definitions.
 *
 * ONE source of truth per car. Before this file every car shared `CAR` from
 * config.ts: the Stingray, the Car-X, the Polestar and the Atlantic had the same
 * mass, the same engine force, the same grip and the same gearbox, so the
 * dealership's power/weight/top-speed numbers were cosmetic. Everything that
 * makes a car a car now lives here, and both the physics and the audio read it.
 *
 * Units: metres, seconds, newtons, kilograms, radians.
 */

export type CarCategory = 'GT' | 'TURBO' | 'HYBRID' | 'HYPERCAR';
export type Drivetrain = 'RWD' | 'AWD' | 'FWD';
export type PowertrainId = 'stingray' | 'carx' | 'polestar' | 'bugatti';

export interface VehicleSpec {
  /** stable id, also the save key */
  id: string;
  label: string;
  sub: string;
  manufacturer: string;
  category: CarCategory;

  /* ---- asset ---------------------------------------------------------- */
  model: string;
  /** regex matching the body-paint material(s) in that GLB */
  paintMat: RegExp;
  /** default paint when the player has never painted this car */
  paint: 'red' | 'blue' | 'green' | 'amber' | 'white' | 'violet' | 'silver' | 'cyan';
  /** whether the GLB has separately-named wheel nodes we can rig */
  wheelRig: 'rigged' | 'welded';

  /* ---- engine --------------------------------------------------------- */
  /** peak power in horsepower (shown in the garage) */
  powerHp: number;
  /** peak torque, Nm */
  torqueNm: number;
  /** rpm at which it makes that torque (normalised 0..1 of redline) */
  torquePeakAt: number;
  /** idle and redline, rpm */
  idleRpm: number;
  redlineRpm: number;
  /** gear ratios, first → top */
  gears: number[];
  finalDrive: number;
  /** driven axle */
  drivetrain: Drivetrain;
  /** longitudinal force lost to the drivetrain (0.86 RWD .. 0.92 AWD) */
  drivetrainEff: number;

  /* ---- chassis -------------------------------------------------------- */
  mass: number;                 // kg
  /** fraction of weight on the front axle at rest */
  frontWeightBias: number;
  wheelbase: number;            // m
  trackWidth: number;           // m (average of front/rear)
  wheelRadius: number;          // m
  /** centre of gravity height (drives load transfer + roll) */
  cgHeight: number;

  /* ---- road behaviour -------------------------------------------------- */
  /** peak tyre friction coefficient (dry) */
  muTyre: number;
  /** cornering stiffness multiplier — higher = more grip, less slide */
  tyreStiffness: number;
  /** rear axle longitudinal force fraction for AWD (0.5 = 50/50) */
  awdRearBias: number;
  /** braking force available (N total, before the friction circle) */
  brakeForce: number;
  reverseForce: number;
  /** steering lock at rest / at top speed (radians) */
  steerMax: number;
  steerMin: number;
  steerSpeed: number;

  /* ---- aero ------------------------------------------------------------ */
  /** 0.5 * rho * Cd * A, so drag = dragK * v² */
  dragK: number;
  /** 0.5 * rho * Cl * A, so downforce = downK * v² (newtons) */
  downK: number;

  /* ---- presentation ---------------------------------------------------- */
  powertrain: PowertrainId;
  topSpeedKmh: number;
}

/*
 * Tuning notes (why the numbers are what they are):
 *  - mass: the C7 Stingray is 1560 kg, the Atlantic concept 1780 kg.
 *  - mu: a modern performance tyre on dry asphalt is ~1.15-1.35; the
 *    low-mass track special (Car-X) gets the most, the heavy hybrid the least.
 *  - gear ratios: real ratios for each car, first gear tall enough that it is
 *    not a traction-lightning machine at 40 km/h.
 *  - dragK: 0.5 * 1.225 * Cd * A. Stingray Cd*A ≈ 0.68 → 0.42.
 *  - downK: 0.5 * 1.225 * Cl * A. A GT wing adds a lot; a road car has little.
 */
export const VEHICLE_SPECS: VehicleSpec[] = [
  {
    id: 'stingray',
    label: 'STINGRAY',
    sub: '6.2 L V8 · RWD',
    manufacturer: 'Corvette',
    category: 'GT',
    model: '/models/corvette.glb',
    paintMat: /^material$/i,
    paint: 'red',
    wheelRig: 'rigged',
    powerHp: 495,
    torqueNm: 637,
    torquePeakAt: 0.62,
    idleRpm: 780,
    redlineRpm: 6800,
    gears: [3.2, 2.13, 1.55, 1.18, 0.94, 0.76, 0.58],
    finalDrive: 3.42,
    drivetrain: 'RWD',
    drivetrainEff: 0.88,
    mass: 1560,
    frontWeightBias: 0.51,
    wheelbase: 2.727,
    trackWidth: 1.56,
    wheelRadius: 0.355,
    cgHeight: 0.42,
    muTyre: 1.24,
    tyreStiffness: 1.0,
    awdRearBias: 0,
    brakeForce: 22500,
    reverseForce: 6000,
    steerMax: 0.46,
    steerMin: 0.1,
    steerSpeed: 1.9,
    dragK: 0.42,
    downK: 0.35,
    powertrain: 'stingray',
    topSpeedKmh: 305,
  },
  {
    id: 'carx',
    label: 'CAR-X 20',
    sub: '2.0 L I4 TURBO',
    manufacturer: 'Car-X',
    category: 'TURBO',
    model: '/models/carx.glb',
    paintMat: /Car_90894881/i,
    paint: 'cyan',
    wheelRig: 'welded',
    powerHp: 320,
    torqueNm: 420,
    torquePeakAt: 0.52,
    idleRpm: 900,
    redlineRpm: 7600,
    gears: [3.6, 2.2, 1.55, 1.2, 0.95, 0.78],
    finalDrive: 4.1,
    drivetrain: 'RWD',
    drivetrainEff: 0.89,
    mass: 1180,
    frontWeightBias: 0.54,
    wheelbase: 2.6,
    trackWidth: 1.54,
    wheelRadius: 0.34,
    cgHeight: 0.38,
    muTyre: 1.36,
    tyreStiffness: 1.1,
    awdRearBias: 0,
    brakeForce: 19800,
    reverseForce: 5200,
    steerMax: 0.52,
    steerMin: 0.12,
    steerSpeed: 2.2,
    dragK: 0.38,
    downK: 0.55,
    powertrain: 'carx',
    topSpeedKmh: 268,
  },
  {
    id: 'polestar',
    label: 'POLESTAR ONE K',
    sub: '2.0 L I4 HYBRID',
    manufacturer: 'Polestar',
    category: 'HYBRID',
    model: '/models/polestar.glb',
    paintMat: /chassis_2|roofpart_1/i,
    paint: 'white',
    wheelRig: 'welded',
    powerHp: 455,
    torqueNm: 520,
    torquePeakAt: 0.3,
    idleRpm: 840,
    redlineRpm: 6000,
    gears: [3.1, 1.9, 1.3, 1.0, 0.82, 0.68],
    finalDrive: 3.7,
    drivetrain: 'AWD',
    drivetrainEff: 0.92,
    mass: 1620,
    frontWeightBias: 0.53,
    wheelbase: 2.74,
    trackWidth: 1.58,
    wheelRadius: 0.345,
    cgHeight: 0.45,
    muTyre: 1.18,
    tyreStiffness: 0.98,
    awdRearBias: 0.44,
    brakeForce: 23000,
    reverseForce: 6000,
    steerMax: 0.45,
    steerMin: 0.1,
    steerSpeed: 1.8,
    dragK: 0.45,
    downK: 0.3,
    powertrain: 'polestar',
    topSpeedKmh: 285,
  },
  {
    id: 'bugatti',
    label: 'ATLANTIC',
    sub: '8.0 L W16 QUAD-TURBO',
    manufacturer: 'Bugatti',
    category: 'HYPERCAR',
    model: '/models/bugatti.glb',
    paintMat: /Paint_Material/i,
    paint: 'blue',
    wheelRig: 'welded',
    powerHp: 1180,
    torqueNm: 1450,
    torquePeakAt: 0.44,
    idleRpm: 720,
    redlineRpm: 6700,
    gears: [3.0, 2.1, 1.6, 1.28, 1.05, 0.87, 0.72],
    finalDrive: 3.2,
    drivetrain: 'AWD',
    drivetrainEff: 0.93,
    mass: 1780,
    frontWeightBias: 0.48,
    wheelbase: 2.74,
    trackWidth: 1.6,
    wheelRadius: 0.36,
    cgHeight: 0.4,
    muTyre: 1.40,
    tyreStiffness: 1.14,
    awdRearBias: 0.6,
    brakeForce: 27500,
    reverseForce: 6500,
    steerMax: 0.42,
    steerMin: 0.09,
    steerSpeed: 1.7,
    dragK: 0.5,
    downK: 0.65,
    powertrain: 'bugatti',
    topSpeedKmh: 372,
  },
];

export const SPEC_BY_ID: Record<string, VehicleSpec> = Object.fromEntries(
  VEHICLE_SPECS.map((s) => [s.id, s]),
);

export function specById(id: string | null | undefined): VehicleSpec {
  return (id && SPEC_BY_ID[id]) || VEHICLE_SPECS[0];
}

/** peak power in watts at the wheel (for the physics torque curve) */
export function peakPowerW(s: VehicleSpec): number {
  return s.powerHp * 745.7;
}

/**
 * Gearbox lookup for a road speed (m/s): which gear we are in (0-based) and the
 * rpm that gear implies. Uses the real ratios + final drive + tyre radius, so
 * the shift points differ per car instead of being an even ramp.
 */
export function gearboxFor(s: VehicleSpec, speed: number): { gear: number; rpm: number } {
  const v = Math.abs(speed);
  // road speed (m/s) at redline for each gear: rpm -> wheel rpm -> m/s
  const wheelRps = s.redlineRpm / 60;
  const tops = s.gears.map((g) => (wheelRps * (2 * Math.PI * s.wheelRadius)) / (s.finalDrive * g));
  let gear = s.gears.length - 1;
  for (let i = 0; i < tops.length; i++) {
    if (v <= tops[i]) { gear = i; break; }
  }
  // rpm implied by that gear at this speed
  const rpm = (v / tops[gear]) * s.redlineRpm;
  return { gear, rpm: Math.max(s.idleRpm, Math.min(s.redlineRpm, rpm)) };
}
