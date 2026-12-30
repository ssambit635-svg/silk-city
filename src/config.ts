/*
 * Wind Isle — ALL tuning lives here.
 * Speeds, camera distances, gravity, gait speeds, world size, day time:
 * if a number needs tweaking, it goes in this file (see DEVELOPMENT.md).
 */
export const CONFIG = {
  world: {
    size: 2048, // metres, square island diorama (~2 km x 2 km)
    segments: 256, // terrain mesh resolution (segments per side)
    seed: 1337,
    waterLevel: 0,
    bound: 2000, // soft world bound for actors (metres from centre) — ~2 km of walking from spawn
  },
  day: {
    // 0..1 : 0.25 = sunrise, 0.5 = noon, 0.75 = sunset, 0 / 1 = midnight.
    // Change this one value to jump to any time of day.
    time: 0.7, // golden hour: low warm sun (~12-14 deg), long shadows
  },
  player: {
    walkSpeed: 4.4,
    sprintSpeed: 8.6,
    acceleration: 42, // m/s^2 toward input velocity on foot
    gravity: -17,
    jumpVelocity: 6.4,
    turnRate: 14, // rad/s facing damp on foot
  },
  horse: {
    walkSpeed: 2.6,
    trotSpeed: 7.2,
    gallopSpeed: 15.5,
    accel: 3.0, // m/s^2 while speeding up (weighty)
    gallopAccel: 2.0,
    brake: 7.5, // m/s^2 slowing down
    turnRate: 1.5, // rad/s at low speed
    turnRateAtGallop: 0.5, // rad/s flat out (wide, heavy turns)
    walkJoystickMax: 0.45, // gamepad/joystick deflection below this = walk gait
  },
  camera: {
    footDistance: 7.5,
    rideDistance: 11.5, // pulls back while mounted
    footHeight: 2.3,
    rideHeight: 3.4,
    pitchMin: -0.12,
    pitchMax: 1.15,
    followLerp: 7, // smoothing lambda
    lookSensitivity: 0.0028,
  },
  mount: {
    range: 5, // mount if the horse is within this distance (m)
    whistleStopDistance: 3.4, // recalled horse stops this far from the player
  },
  shadow: {
    mapSize: 2048,
    extent: 95, // orthographic half-extent around the focus point
  },
  props: {
    trees: 2200,
    rocks: 280,
    shrubs: 650, // bushes at the mountain base / forest edge
    berryShrubs: 130, // red-berry bushes near the valley floor
    treeLineH: 95, // above this height: bare rock, no trees
    coniferMinH: 22, // pines take over above this height (mid slopes)
    huts: 7,
  },
  chunks: {
    size: 256, // metres per terrain chunk (chunk grid aligned to the central square)
    loadRadius: 800, // chunk rects within this distance of the player stay loaded
    unloadRadius: 960, // hysteresis: unload only beyond this
    buildPerFrame: 1, // generation budget per frame (background step, no hitches)
    terrainSegments: 32, // 8 m vertices, matching the heightfield grid
    treeNearDistance: 300, // <300 m: detailed trees; <620 m: mid LOD; beyond: simple
    treeMidDistance: 620,
  },
  spawn: { x: 0, z: 74 }, // village plateau
  grass: {
    // Scale rule: blades are real-world sized — tuft height 0.3..0.9 units
    // against the 1.8-unit player. Geometry carries the curve; instances vary it.
    count: 7200, // instanced tufts in the pool around the player
    bladesPerTuft: 13, // many blades per tuft: meadow carpet, not spikes
    radius: 120, // metres; no grass beyond this
    denseRadius: 70, // full density inside this; thins out smoothly to radius
    resscatterDistance: 30, // re-scatter when the player moves this far (m)
    windStrength: 0.24, // shader sway amplitude
    windSpeed: 1.4, // shader sway speed multiplier
    playerBendRadius: 1.5, // blades bend aside within this distance of the player (m)
    playerBendStrength: 0.45, // how far blades lean away when brushed
    barePathDistance: 2.8, // no grass this close to the dirt path (m)
  },
  flowers: {
    clumps: 90, // flower patches scattered on grassland (static, island-wide)
    perClump: 12, // flowers per patch (approx)
  },
  path: {
    width: 2.6, // dirt path half-width blend (m)
    depress: 0.08, // how far the path mesh sits below the surrounding grass (m)
  },
  atmosphere: {
    fogDensity: 0.00105, // exponential fog density (height-attenuated on ground/props)
    fogHeightFalloff: 0.0065, // per-metre falloff: ridges clearer than valleys, still hazy with distance
    valleyFogBoost: 0.9, // extra haze pooled on the valley floor
    valleyFogHeightFalloff: 0.035, // how quickly that valley pool thins with altitude
    streamFogBoost: 1.35, // extra mist along the stream corridor
    streamFogWidth: 55, // metres: stream-mist falloff width
    sunElevationScale: 0.78, // scales the sun arc down: lower sun = longer shadows
  },
  sky: {
    environmentIntensity: 0.5, // procedural HDRI env-map strength (sky light + reflections)
    cloudCount: 18, // cheap merged billboard decks over the peaks
    cloudHeight: 360, // metres above the valley floor
    cloudHeightSpread: 110,
    cloudOpacity: 0.52,
    cloudDriftSpeed: 2.6, // texture scroll speed (m/s-ish); slow drift
  },
  materials: {
    terrainNormalScale: 0.5,
    terrainEnvIntensity: 0.5,
    wetStreamWidth: 7, // metres from the stream where rock/soil reads wet
    wetStrength: 0.85,
    waterEnvIntensity: 1.25,
  },
  post: {
    enabled: true, // cinematic grade + bloom switch (config-only toggle)
    strength: 1, // 0..1 grade strength; 0 = neutral pass-through grade
    bloom: true,
    bloomStrength: 0.18, // gentle: the sun disc must not wash out the horizon
    bloomThreshold: 1.0, // only true HDR highlights (sun core, water glints) bloom
    bloomRadius: 0.35,
    exposure: 1.12, // ACES exposure (OutputPass reads the renderer exposure)
    autoDisableBloomOnLowEnd: true, // weak phones/tablets: grade only, no bloom
    lowEndPixelRatioMax: 1.3,
  },
  render: {
    pixelRatioMax: 2,
  },
} as const;

/** Shortest-path angle damp helper shared by player/horse/camera code. */
export function dampAngle(a: number, b: number, lambda: number, dt: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * (1 - Math.exp(-lambda * dt));
}

export const wrapPi = (a: number): number => {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Frame-rate independent exponential damp. */
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  a + (b - a) * (1 - Math.exp(-lambda * dt));

export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
