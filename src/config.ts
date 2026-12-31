/*
 * Wind Isle — ALL tuning lives here.
 * Speeds, camera distances, gravity, gait speeds, world size, day time:
 * if a number needs tweaking, it goes in this file (see DEVELOPMENT.md).
 */
export const CONFIG = {
  world: {
    size: 2048, // metres, square island diorama (~2 km x 2 km)
    segments: 384, // procedural central terrain resolution (Phase 1.21: finer = feet match the visible mesh on slopes)
    seed: 1337,
    waterLevel: 0,
    bound: 2000, // soft world bound for actors (metres from centre) — ~2 km of walking from spawn
  },
  terrain: {
    // Real-elevation terrain (Phase 1.20): assets/terrain/dem.bin + dem.json
    // (Camiguin ASTER GDEM 30 m — see README.md attribution). One DEM pixel =
    // 30 world units (1 unit = 1 m). Missing/corrupt files fall back to the
    // procedural valley automatically; nothing else changes.
    dem: {
      enabled: true,
      pxScale: 30, // metres between DEM pixels in world units
      verticalExaggeration: 1.0, // scales DEM heights (1.0 = true elevation)
      noiseAmp: 0.35, // metres of small-scale noise between DEM points
      carveDepth: 2.0, // river channel carve along the DEM-derived lowest path
      carveFadeH: [350, 650] as const, // carve fades out between these heights
      padRadius: [28, 55] as const, // village pad flatten: full-flat core → blend edge (m)
      bound: 5600, // actor soft bound in DEM mode (radial, metres)
    },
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
    // Phase 1.21 collision (src/world/collision.ts): capsule radius for
    // push-out tests, max step-up per substep, walkable-slope limit as
    // 1-cos(45deg), and the fall-through respawn drop (m below terrain).
    radius: 0.35,
    stepUp: 0.35,
    maxSlope: 0.293,
    fallDrop: 2,
  },
  playerAnim: {
    // Samurai character + locomotion (src/player/player.ts). EVERY animation
    // value lives here: gait strides/duty, leans, arm swing, IK reach, cloth
    // lag, blink/gaze timing. The movement physics in CONFIG.player (speeds,
    // accel, gravity, jump) is unchanged — the gait phase is driven by the
    // distance actually travelled so planted feet do not slide.
    detail: 2.5, // kit person() sculpt resolution (tris budget ~15k total)
    blendTime: 0.25, // state-blend seconds (idle<->walk<->sprint, land settle)
    walkStride: 2.2, // metres travelled per full gait cycle (2 steps)
    sprintStride: 3.55,
    dutyWalk: 0.28, // fraction of cycle a foot spends planted (jog-like: the
    dutySprint: 0.19, // game walk speed 4.4 m/s is already a jog)
    stepHeightWalk: 0.09, // swing-foot ground clearance (m)
    stepHeightSprint: 0.24,
    stanceWidth: 0.115, // half distance between planted feet (m)
    ankleHeight: 0.09, // ankle joint height above ground when flat (m)
    turnStepRadius: 0.38, // yaw travel converted to gait distance per radian
    settlePhaseSpeed: 1.15, // m/s of phase advance while stopping mid-swing
    counterRotate: 0.105, // shoulder-vs-hip counter-rotation (rad ≈ 6°)
    leanWalk: 0.05, // torso forward lean (rad)
    leanSprint: 0.20, // ≈11° at sprint
    armSwingWalk: 0.5, // shoulder swing amplitude (rad)
    armSwingSprint: 0.38,
    armLag: 0.35, // arm swing phase lag behind the legs (rad)
    elbowWalk: -0.38, // forearm bend (negative = forward/up)
    elbowSprint: -1.42, // ≈81° at sprint
    hipDropWalk: 0.045, // hip height drop over the stance leg (m)
    hipDropSprint: 0.075,
    breathPeriod: 4, // seconds per breath cycle
    breathRise: 0.022, // chest rise (m)
    landDip: 0.075, // hip dip on landing (m)
    landTime: 0.22, // landing recovery seconds
    blinkMin: 2, blinkMax: 6, // seconds between blinks
    blinkDuration: 0.12, // seconds closed
    eyeCameraRange: 5, // within this distance (m) the eyes seek the camera
    footKey: 'KeyV', // dev key: foot positions + drift in the debug overlay
  },
  mixamo: {
    // External Mixamo character + in-place clips (src/player/mixamo.ts).
    // Files live in assets/mixamo/ (see assets/mixamo/README.md for the
    // exact expected names). If anything fails to load, the procedural
    // samurai stays as the visible fallback — the game never breaks.
    modelHeight: 1.8, // metres; the GLB is auto-scaled to this height
    crossfade: 0.2, // seconds between animation states
    idleMaxSpeed: 0.3, // m/s below this = idle (or turn-in-place)
    walkMaxSpeed: 2.5, // m/s below this = walk
    runMaxSpeed: 5.5, // m/s below this = run; above (+Shift) = sprint
    turnYawThreshold: 0.35, // rad of wish-vs-facing error that triggers a turn clip
    clipSpeedWalk: 1.4, // nominal in-place speed of the walk clip (m/s)
    clipSpeedRun: 3.4, // nominal speed of the run clip (Sprint.fbx slowed)
    clipSpeedSprint: 5.4, // nominal speed of the sprint clip (m/s)
    playbackRateMin: 0.55,
    playbackRateMax: 1.7,
    idleTrimStart: 0.55, // Fight-Idle->Standing clip: keep the standing tail
    ikGroundRayLength: 4, // metres below a foot bone searched for terrain
    footPlantEnter: 0.05, // ankle this close (m) to ground height -> plant locks
    footPlantExit: 0.2, // ankle rises this far above rest height (m) -> plant releases
    footLiftRelease: 0.08, // ankle rises this far above its rolling stance level (m) -> releases (crouched-walk shuffle steps lift only ~14 cm)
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
    terrainSegments: 64, // 4 m vertices (Phase 1.21: feet match the visible mesh on slopes)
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
    // Performance presets (src/core/quality.ts, P key cycles live).
    // RULE (Phase 1.16, after the 1.15 visual regression): a preset may ONLY
    // change instance count, draw distance (grass fade), shadow size, and
    // pixel ratio. Tree shape/crown, grass blades and ground material are
    // IDENTICAL on every preset — low looks the same as high, just sparser
    // and shorter-ranged. HIGH = the approved Phase 1.14 look exactly.
    low: {
      pixelRatio: 1.0, shadowMap: 1024,
      grassTufts: 2400, grassFadeNear: 16, grassFadeFar: 30, chunkStride: 3,
      chunkLoadRadius: 560, // Phase 1.21 draw-call budget (draw distance is a preset lever)
    },
    medium: {
      pixelRatio: 1.25, shadowMap: 2048,
      grassTufts: 8000, grassFadeNear: 30, grassFadeFar: 45, chunkStride: 1,
      chunkLoadRadius: 700,
    },
    high: {
      pixelRatio: 1.5, shadowMap: 2048,
      grassTufts: 16000, grassFadeNear: 42, grassFadeFar: 80, chunkStride: 1,
      chunkLoadRadius: 800, // = CONFIG.chunks.loadRadius (approved look)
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
