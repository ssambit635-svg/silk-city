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
    trees: 3000, // valley filled with trees far and wide
    rocks: 340,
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
    // Tall wild grass (src/world/grass): curved tapered blades 0.55–1.15 m,
    // straw-yellow tips over olive bases, instanced tufts pooled around the
    // player. Density is full inside denseRadius and thins (shader fade) to
    // zero at radius; far tufts recycle behind the player as they travel.
    count: 16000, // instanced tufts — dense enough that bare ground barely shows
    bladesPerTuft: 11, // curved blades per tuft
    radius: 80, // metres; grass density reaches zero here
    denseRadius: 42, // full density inside this; thins smoothly to radius
    resscatterDistance: 26, // recycle far tufts when the player moves this far (m)
    windStrength: 0.24, // shader sway amplitude (legacy knob, see grass.ts)
    windSpeed: 1.4, // shader sway speed multiplier
    playerBendRadius: 1.5, // blades bend aside within this distance of the player (m)
    playerBendStrength: 0.5, // how far blades lean away when brushed
    barePathDistance: 2.8, // no grass this close to the dirt path (m)
  },
  veg: {
    // Realistic vegetation rebuild (src/world/trees|grass|rocks).
    // Trees: dense small alpha-textured cards over tube limbs (industry
    // foliage technique) — many tiny cards, sparse at crown rims:
    blossomClustersFull: 850, // crossed blossom-card clusters per full tree
    blossomClustersMid: 380,
    pineRingsFull: 15, // drooping needle-card rings
    pineRingsMid: 10,
    grassHeightMin: 0.85, // metres, shortest blade in a tuft (tall meadow grass)
    grassHeightMax: 1.65, // metres, tallest blade in a tuft
    wildflowerEvery: 12, // ~1 flowering sprig per this many tufts
    treeFullM: 60, // player-distance tree LOD: full detail inside this (chunks)
    treeMidM: 150, // simplified 3D crown to here; coarse puffs beyond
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
  kit: {
    // Realism kit (src/render/kit/look.js, vendored from junaedkhandakar/game-dev-skill).
    // Live CC0 Poly Haven scans during development; packed assets.js (<25 MB) for the final build.
    skySlug: 'table_mountain_2_puresky', // pure-sky HDR, sun ~7 deg in the photo
    sunTo: -2.3562, // azimuth rad (-135 deg = north-west): front-left of the start view
    sunPower: 2.5,
    shadowExtent: 45, // metres half-extent of the sun shadow camera
  },
  look: {
    enabled: true,
    exposure: 1.05,
    contrast: 1.25,
    saturation: 1.0,
    bloom: 0.12,
    flare: 0.6,
    fog: 0.0012,
    fogTop: 40,
    fogColor: '#fff', // as photographed from the sky HDR horizon
    steps: 12, // volumetric shaft march steps (perf lever #2 after shadow map)
    ao: 1,
    aoSize: 0.7,
    vignette: 0.25,
    grain: 0.035,
    warm: 0,
  },
  quality: {
    // Performance presets (src/core/quality.ts). Switch live with the P key
    // in the debug overlay — no reload. HIGH preserves the current look
    // exactly (16000 tufts, 11 blades, 42→80 m fade, 60/150 m tree LODs,
    // 300/620 m central bands); it only gains Look shaft steps (12→16,
    // strictly better) and the subtle blossom-petal ambience. LOW is the
    // Iris Xe laptop target at 1280×720: PR 1, steps 8, 1024 shadows,
    // half-res bloom, sparse short grass, billboard trees beyond 40 m,
    // chunk props strided to a third — under ~6,000 instances total.
    low: {
      pixelRatio: 1.0, lookSteps: 8, shadowMap: 1024, bloomScale: 0.5,
      grassTufts: 2400, grassBlades: 7, grassFadeNear: 16, grassFadeFar: 30,
      treeFullM: 40, treeMidM: 40, centralFullM: 40, centralMidM: 70,
      chunkStride: 3, petals: false,
    },
    medium: {
      pixelRatio: 1.25, lookSteps: 12, shadowMap: 2048, bloomScale: 0.75,
      grassTufts: 8000, grassBlades: 9, grassFadeNear: 30, grassFadeFar: 45,
      treeFullM: 60, treeMidM: 150, centralFullM: 300, centralMidM: 620,
      chunkStride: 1, petals: true,
    },
    high: {
      pixelRatio: 1.5, lookSteps: 16, shadowMap: 2048, bloomScale: 1.0,
      grassTufts: 16000, grassBlades: 11, grassFadeNear: 42, grassFadeFar: 80,
      treeFullM: 60, treeMidM: 150, centralFullM: 300, centralMidM: 620,
      chunkStride: 1, petals: true,
    },
  },
  ground: {
    grassSlug: 'grass_ground', // Poly Haven CC0 scan, world-scale via kit surface()
    soilSlug: 'farm_soil',
    metres: 2, // texture tile size in metres (1 unit = 1 metre)
    tint: '#f3efe6', // <=15% tint: near-white so scans stay dull, not saturated
    vertexTintMix: 0.85, // biome vertex colours fade 85% to white over the scan
  },
  render: {
    pixelRatioMax: 2, // desktop
    mobilePixelRatioMax: 1.5, // kit spec: antialias off, MSAA in the Look target instead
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
