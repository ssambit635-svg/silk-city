/* Horizon X — circuit racer tuning. Units: metres / seconds. */

export const WORLD = {
  /** playable half-extent (the car is fenced in by track barriers) */
  bound: 620,
  /** visual ground plane size (distant mountains sit on this) */
  groundSize: 6000,
};

export const TRACK = {
  /** asphalt width (m) */
  width: 18,
  /** red/white kerb width on each side (m) */
  kerb: 1.6,
  /** how far off the centre-line the run-off grass extends before the barrier (m) */
  runOff: 15,
  /** barrier height (m) */
  wallHeight: 1.05,
  /** target spacing of centre-line samples (m) */
  spacing: 2,
  /** start/finish line position (on the main straight) */
  start: { x: -400, z: 60 },
  /**
   * F1-style circuit control points (x, z), driven in order as a closed
   * centripetal Catmull-Rom spline. Main straight runs along x = -400,
   * heading -z. Tuned so no corner is tighter than ~23 m radius and the
   * loop never touches itself.
   */
  control: [
    [-400, 280], [-400, 60], [-400, -160],
    [-385, -245], [-330, -295], [-245, -295],
    [-180, -240], [-120, -285], [-50, -245], [15, -285], [95, -240],
    [175, -170], [255, -95], [310, 0],
    [345, 110], [355, 240], [350, 390],
    [320, 480], [255, 540], [180, 530],
    [130, 460], [40, 430], [-60, 455], [-160, 425], [-250, 450], [-330, 415], [-385, 350],
  ] as [number, number][],
};

export const RACE = {
  laps: 3,
  opponents: 5,
};

/** Visual / feel tuning for the presentation layer. */
export const FEEL = {
  /** quality preset for shadows and post */
  shadowMap: 2048,
  /** time (s) the results panel stays up before the grid resets */
  resultsHold: 9,
  /** photo mode orbit distance */
  photoDist: 7.5,
  photoHeight: 1.6,
};

/** Rival grid — names + liveries (r, g, b) shown on the race tower. */
export const RIVALS: { name: string; color: [number, number, number]; skill: number }[] = [
  { name: 'VALE', color: [0.06, 0.36, 0.86], skill: 0.99 },
  { name: 'KESTREL', color: [0.92, 0.72, 0.12], skill: 0.97 },
  { name: 'MAKO', color: [0.10, 0.78, 0.46], skill: 0.95 },
  { name: 'BOREA', color: [0.88, 0.88, 0.92], skill: 0.93 },
  { name: 'ZEPHYR', color: [0.58, 0.16, 0.82], skill: 0.91 },
];

export const CAR = {
  engineForce: 26000, // punchy but controllable launch (~21 m/s^2)
  brakeForce: 32000,
  reverseForce: 13000,
  maxSpeed: 70, // m/s ≈ 252 km/h (real top speed lands ~235 km/h)
  maxReverse: 12,
  mass: 1250,
  wheelBase: 2.727, // matches the Corvette GLB
  track: 1.56, // matches the Corvette GLB
  wheelRadius: 0.355, // matches the Corvette GLB
  grip: 11,
  driftGrip: 2.6,
  steerMax: 0.42,
  steerMin: 0.1,
  steerSpeed: 1.9,
  /** aerodynamic drag coefficient (accel = -dragA * v^2) */
  dragA: 0.00035,
  /** rolling resistance (accel = -rolling * v) */
  rolling: 0.02,
  downforce: 0.7,
};

/** Nitro (double-tap Space): big shove for a few seconds, refills when idle. */
export const NITRO = {
  /** seconds a full tank lasts at full throttle */
  duration: 3.6,
  /** refill time from empty to full (seconds) when not in use */
  refill: 14,
  /** extra engine force (N) while boosting */
  extraForce: 22000,
  /** top-speed multiplier while boosting */
  maxSpeedMul: 1.24,
  /** camera shake added while boosting */
  shake: 0.5,
  /** extra FOV (degrees) while boosting */
  fovKick: 9,
  /** minimum gap for a double-tap of Space (ms) */
  doubleTapMs: 320,
};

export const CAMERA = {
  /** closer chase cam: the car fills more of the screen */
  chaseDist: 5.6,
  chaseHeight: 2.05,
  farDist: 11.5,
  farHeight: 4.6,
  hoodHeight: 1.06,
  hoodForward: 0.55,
  /** smooth 360 orbit camera around the car */
  orbitDist: 6.4,
  orbitMinDist: 3.4,
  orbitMaxDist: 15,
  orbitHeight: 1.35,
  orbitAutoSpeed: 0.22, // rad/s slow turntable when the player lets go
  orbitIdleDelay: 2.2,
  lerp: 7.0,
  fov: 62,
  /** reference top speed used to normalise speed01 for FOV/shake (m/s) */
  maxSpeedRef: 70,
  /** FOV at top speed — the road rushes past much harder */
  fovMax: 82,
  fovLerp: 3.2,
  /** camera pulls back slightly as speed builds */
  speedPullBack: 1.3,
  /** subtle speed rumble (camera shake amplitude at top speed) */
  speedShake: 0.12,
};


/**
 * Selectable player cars. Each entry pairs a GLB in `public/models` with the
 * powertrain profile used by the engine synthesiser and the paint name from
 * CarMaterials.CAR_PAINTS.
 */
export const CARS: {
  key: string; label: string; sub: string; model: string;
  powertrain: 'stingray' | 'carx' | 'polestar' | 'bugatti';
  paint: 'red' | 'blue' | 'green' | 'amber' | 'white' | 'violet' | 'silver' | 'cyan';
  stats: [number, number, number]; // 0..1 power / grip / weight-worth
  paintMat: RegExp;
}[] = [
  {
    key: 'stingray', label: 'STINGRAY', sub: '6.2 L V8 · RWD', model: '/models/corvette.glb',
    powertrain: 'stingray', paint: 'red', stats: [0.78, 0.72, 0.64], paintMat: /^material$/i,
  },
  {
    key: 'carx', label: 'CAR-X 20', sub: '2.0 L I4 TURBO', model: '/models/carx.glb',
    powertrain: 'carx', paint: 'cyan', stats: [0.66, 0.82, 0.86], paintMat: /Car_90894881/i,
  },
  {
    key: 'polestar', label: 'POLESTAR ONE K', sub: '2.0 L I4 HYBRID', model: '/models/polestar.glb',
    powertrain: 'polestar', paint: 'white', stats: [0.72, 0.7, 0.74], paintMat: /chassis_2|roofpart_1/i,
  },
  {
    key: 'bugatti', label: 'ATLANTIC', sub: '8.0 L W16 QUAD-TURBO', model: '/models/bugatti.glb',
    powertrain: 'bugatti', paint: 'blue', stats: [0.97, 0.68, 0.52], paintMat: /Paint_Material/i,
  },
];
