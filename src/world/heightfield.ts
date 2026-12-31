import * as THREE from 'three';
import { CONFIG, clamp, lerp, smoothstep } from '../config';
import { DEM_RAW, loadDemData, sampleDem, setCameraFar } from './demdata';
import { setPathRoutes } from './path';

/*
 * Procedural island heightfield.
 *
 * The analytic height function (value-noise fBm + island falloff + a north-east
 * ridge) is baked once into a regular grid. Every height query in the game
 * (terrain mesh, walking, horse, props, camera ground-clamp) bilinearly samples
 * that same grid, so what you see is exactly what you walk on.
 *
 * Biomes emerge from height + slope + a moisture noise field:
 *   underwater floor / sand beach / grassland / forest floor / rock.
 */
function hash2(ix: number, iz: number, seed: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq, seed + i * 13);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm; // 0..1
}

/** High-frequency patch noise (0..1) for ground colour detail:
 *  dry-earth patches, moss variation. ~20 m features. */
export function detailNoise(x: number, z: number): number {
  return fbm(x * 0.045 + 3.1, z * 0.045, 9021, 2);
}

/** Meadow stream: from the north headwall, winding through the valley
 *  floor to the south lake. Terrain is carved along it; a water ribbon
 *  follows the same points (see terrain.ts). In DEM mode this is replaced
 *  by the elevation-derived lowest path (see applyDemMode below). */
export let STREAM_POINTS: [number, number][] = [
  [-30, -620],
  [40, -480],
  [-20, -320],
  [30, -160],
  [-10, -40],
  [15, 90],
  [0, 210],
  [-15, 330],
  [5, 470],
  [0, 505], // the lake
  [10, 900], // --- beyond the old island edge: the valley continues south ---
  [-10, 1300],
  [15, 1700],
  [0, 2050],
];

/** South-meadow lake centre (metres). */
export const LAKE = { x: 0, z: 505, r: 52 };

export function distToStream(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < STREAM_POINTS.length - 1; i++) {
    const [ax, az] = STREAM_POINTS[i];
    const [bx, bz] = STREAM_POINTS[i + 1];
    const abx = bx - ax;
    const abz = bz - az;
    const len2 = abx * abx + abz * abz;
    let tt = len2 > 0 ? ((x - ax) * abx + (z - az) * abz) / len2 : 0;
    tt = Math.max(0, Math.min(1, tt));
    const cx = ax + abx * tt;
    const cz = az + abz * tt;
    const d = Math.hypot(x - cx, z - cz);
    if (d < best) best = d;
  }
  return best;
}

/* ---------------- DEM mode (Phase 1.20) ----------------
 * When assets/terrain/dem.bin + dem.json load successfully, heights come
 * from the real Camiguin ASTER elevation (30 m pixels) with small-scale
 * noise between DEM points, a shallow carve along the DEM-derived lowest
 * river path, and flattened village pads. Everything else (biome bands,
 * treeline) rescales to real-elevation heights via BIOME. Any load failure
 * leaves DEM_ACTIVE false and the procedural valley untouched. */

export let DEM_ACTIVE = false;

/** Height-band thresholds for biome colouring + vegetation placement.
 *  Procedural defaults reproduce the approved Phase 1.14 look exactly;
 *  DEM mode overrides them for real elevations (0..1620 m). */
export const BIOME = {
  rockH0: 50, rockH1: 92, // above this band: bare rock even on gentle faces
  screeH0: 35, screeH1: 70, // scree fans creep in on mid slopes
  crestH0: 85, crestH1: 160, // pale crest rock on gentle high faces
  treeLine: CONFIG.props.treeLineH, // above: bare rock, no trees
  coniferMin: CONFIG.props.coniferMinH, // above: pines take over
  forestBase: 12, // above: slope forest reads dense
};

/** Grass placement height cap (62 m procedural; treeline-ish in DEM mode). */
export let GRASS_MAX_H = 62;

/** Switch every consumer to DEM mode. Called once from main after load. */
export function applyDemMode(): boolean {
  if (!DEM_RAW) return false;
  const meta = DEM_RAW.meta;
  DEM_ACTIVE = true;
  STREAM_POINTS = meta.river;
  setCameraFar(12000);
  const spawn = CONFIG.spawn as { x: number; z: number };
  spawn.x = meta.spawn.x;
  spawn.z = meta.spawn.z;
  (CONFIG.world as { bound: number }).bound = CONFIG.terrain.dem.bound;
  setPathRoutes(meta.pathRoutes);
  // Phase 1.22: single Japanese village layout at the spawn village —
  // road flattening, house pads, paddy terraces and the shrine-steps
  // corridor are baked into the grid (see computeVillageLayout +
  // applyVillageShaping). Route 0 is re-anchored onto the village road.
  VILLAGE_LAYOUT = computeVillageLayout();
  if (VILLAGE_LAYOUT) {
    const routes = meta.pathRoutes.map((r) => r.slice());
    const tail: [number, number][] = [];
    let started = false;
    for (const pt of routes[0]) {
      const dO = Math.hypot(pt[0] - VILLAGE_LAYOUT.ox, pt[1] - VILLAGE_LAYOUT.oz);
      if (!started && dO > 185) started = true;
      if (started) tail.push(pt);
    }
    routes[0] = [...VILLAGE_LAYOUT.roadPts.map((p) => [p.x, p.z] as [number, number]), ...tail];
    setPathRoutes(routes);
  }
  Object.assign(BIOME, {
    rockH0: 800, rockH1: 1180,
    screeH0: 420, screeH1: 720,
    crestH0: 1080, crestH1: 1500,
    treeLine: 1220, coniferMin: 420, forestBase: 150,
  });
  GRASS_MAX_H = 1150;
  console.info(
    `[dem] real elevation active: ${meta.w}x${meta.h}px @${meta.pxScale} m, ` +
    `peak ${meta.peak.h} m, river ${meta.river.length} pts, villages ${meta.villages.length}`,
  );
  return true;
}

/** Startup entry (main.ts): load DEM if present; never throws. */
export async function initDemHeightfield(): Promise<void> {
  try {
    if (await loadDemData()) applyDemMode();
    else console.info('[dem] no DEM assets found — procedural valley fallback');
  } catch {
    console.info('[dem] DEM load failed — procedural valley fallback');
  }
}

/** Chamfer distance (metres) to the river polyline, on the DEM grid. */
function buildRiverDistGrid(w: number, h: number, px: number): Float32Array {
  const dist = new Float32Array(w * h).fill(1e9);
  const river = STREAM_POINTS;
  const mark = (x: number, z: number) => {
    const ix = Math.round(x / px + (w - 1) / 2);
    const iz = Math.round(z / px + (h - 1) / 2);
    if (ix >= 0 && ix < w && iz >= 0 && iz < h) dist[iz * w + ix] = 0;
  };
  for (let i = 0; i < river.length - 1; i++) {
    const [ax, az] = river[i];
    const [bx, bz] = river[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(len / 12));
    for (let k = 0; k <= steps; k++) mark(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps);
  }
  const diag = px * Math.SQRT2;
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const idx = j * w + i;
        let v = dist[idx];
        if (i > 0) v = Math.min(v, dist[idx - 1] + px);
        if (j > 0) {
          v = Math.min(v, dist[idx - w] + px);
          if (i > 0) v = Math.min(v, dist[idx - w - 1] + diag);
          if (i < w - 1) v = Math.min(v, dist[idx - w + 1] + diag);
        }
        dist[idx] = v;
      }
    }
    for (let j = h - 1; j >= 0; j--) {
      for (let i = w - 1; i >= 0; i--) {
        const idx = j * w + i;
        let v = dist[idx];
        if (i < w - 1) v = Math.min(v, dist[idx + 1] + px);
        if (j < h - 1) {
          v = Math.min(v, dist[idx + w] + px);
          if (i < w - 1) v = Math.min(v, dist[idx + w + 1] + diag);
          if (i > 0) v = Math.min(v, dist[idx + w - 1] + diag);
        }
        dist[idx] = v;
      }
    }
  }
  return dist;
}


/* ---------------- Phase 1.22 single village layout ----------------
 * One Japanese farming village at the spawn village (meta.villages[0]):
 * main road along the valley (smoothed route head), 12 minka on the east
 * slope facing the road in two rows, terraced paddies west below the road
 * down to the river, shrine on the SE knoll reached by stone steps.
 * Local frame: u along the road (heading north), p across (+ = house /
 * shrine side east, - = paddy side west). The bake flattens road, house
 * pads, shrine pad and quantizes paddy terraces into the height grid;
 * houses.ts builds everything on top of these exact coordinates.
 */

export const HOUSE_DIMS = [
  { w: 7.2, d: 4.6, porch: 1.1, roof: 'thatch' as const },
  { w: 5.4, d: 4.2, porch: 0.9, roof: 'tile' as const },
  { w: 8.6, d: 4.8, porch: 1.0, roof: 'thatch' as const },
];

export interface VillageHouseSpot {
  x: number; z: number; yaw: number; type: number;
  u: number; p: number; padH: number; scale: number;
  w: number; d: number; porch: number;
}
export interface VillageLayout {
  ox: number; oz: number; // frame origin (spawn village centre)
  ux: number; uz: number; // along-road unit vector
  px: number; pz: number; // across-road unit vector (+ = houses/shrine)
  roadPts: { x: number; z: number; e: number }[];
  houses: VillageHouseSpot[];
  shrine: { x: number; z: number; yaw: number; padH: number };
  stepsPts: { x: number; z: number; e: number }[];
  paddy: { u0: number; u1: number; p0: number; p1: number; stepH: number };
  treeSpots: { kind: 'cedar' | 'maple' | 'persimmon'; x: number; z: number; yaw: number; s: number }[];
}
export let VILLAGE_LAYOUT: VillageLayout | null = null;

function discAvg(x: number, z: number, r: number): number {
  let sum = sampleDem(x, z);
  let n = 1;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    sum += sampleDem(x + Math.cos(a) * r, z + Math.sin(a) * r);
    n++;
  }
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    sum += sampleDem(x + Math.cos(a) * r * 0.55, z + Math.sin(a) * r * 0.55);
    n++;
  }
  return sum / n;
}

function smoothProfile(pts: { x: number; z: number; e: number }[]): void {
  for (let pass = 0; pass < 2; pass++) {
    const src = pts.map((p) => p.e);
    for (let i = 0; i < pts.length; i++) {
      const a = src[Math.max(0, i - 1)];
      const b = src[i];
      const c = src[Math.min(pts.length - 1, i + 1)];
      pts[i].e = (a + 2 * b + c) / 4;
    }
  }
}

function computeVillageLayout(): VillageLayout | null {
  const meta = DEM_RAW?.meta;
  if (!meta || !meta.villages.length) return null;
  const exagg = CONFIG.terrain.dem.verticalExaggeration;
  const O = meta.villages[0];
  const route0 = meta.pathRoutes[0] ?? [];
  // Along-road direction from the route head.
  let ux = 0;
  let uz = -1;
  const ahead = route0[Math.min(3, route0.length - 1)];
  if (ahead) {
    const dx = ahead[0] - O.x;
    const dz = ahead[1] - O.z;
    const len = Math.hypot(dx, dz);
    if (len > 10) { ux = dx / len; uz = dz / len; }
  }
  const px = -uz;
  const pz = ux;
  const at = (u: number, p: number) => ({ x: O.x + ux * u + px * p, z: O.z + uz * u + pz * p });
  let seed = 90210;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Road: gentle S-curve through the village, profile from smoothed DEM.
  const roadPts: { x: number; z: number; e: number }[] = [];
  for (let s = -150; s <= 150; s += 10) {
    const pos = at(s, 5 * Math.sin(s * 0.018 + 0.4));
    roadPts.push({ x: pos.x, z: pos.z, e: discAvg(pos.x, pos.z, 17) * exagg });
  }
  smoothProfile(roadPts);
  const roadAt = (u: number) => {
    const t = (u + 150) / 10;
    const i = Math.max(0, Math.min(roadPts.length - 2, Math.floor(t)));
    const f = Math.max(0, Math.min(1, t - i));
    const a = roadPts[i];
    const b = roadPts[i + 1];
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, e: a.e + (b.e - a.e) * f };
  };

  // Houses: front row along the road + raised back row on the slope.
  const yawBase = Math.atan2(-px, -pz); // local +Z (door front) faces the road (-p)
  const houses: VillageHouseSpot[] = [];
  const rows: { p: number; us: number[]; types: number[] }[] = [
    { p: 11.5, us: [-99, -66, -33, 0, 33, 66, 99], types: [0, 1, 2, 0, 1, 2, 0] },
    { p: 24, us: [-82, -49, -16, 17, 50], types: [1, 2, 0, 1, 2] },
  ];
  for (const row of rows) {
    row.us.forEach((u0, i) => {
      const type = row.types[i];
      const u = u0 + (rng() - 0.5) * 5;
      const p = row.p + (rng() - 0.5) * 1.8;
      const c = at(u, p);
      const dims = HOUSE_DIMS[type];
      houses.push({
        x: c.x, z: c.z,
        yaw: yawBase + (rng() - 0.5) * 0.09,
        type, u, p,
        padH: discAvg(c.x, c.z, 7) * exagg,
        scale: 0.96 + rng() * 0.1,
        w: dims.w, d: dims.d, porch: dims.porch,
      });
    });
  }

  // Shrine knoll: search the SE slope for elevated, gentle ground.
  let best: { cost: number; x: number; z: number; e: number } | null = null;
  for (let u = -170; u <= -85; u += 5) {
    for (let p = 115; p <= 215; p += 5) {
      const c = at(u, p);
      const e = discAvg(c.x, c.z, 8) * exagg;
      const sx = Math.abs(discAvg(c.x + ux * 18, c.z + uz * 18, 4) - discAvg(c.x - ux * 18, c.z - uz * 18, 4));
      const sz = Math.abs(discAvg(c.x + px * 18, c.z + pz * 18, 4) - discAvg(c.x - px * 18, c.z - pz * 18, 4));
      const slope = ((sx + sz) * exagg) / 36;
      const cost = Math.abs(e - 189) + slope * 55 + Math.hypot(u + 80, p) * 0.012;
      if (!best || cost < best.cost) best = { cost, x: c.x, z: c.z, e };
    }
  }
  if (!best) return null;
  const shrinePos = { x: best.x, z: best.z };
  const roadFoot = roadAt(-80);
  const faceDx = roadFoot.x - shrinePos.x;
  const faceDz = roadFoot.z - shrinePos.z;
  const faceLen = Math.hypot(faceDx, faceDz) || 1;
  const shrineYaw = Math.atan2(faceDx / faceLen, faceDz / faceLen);
  const shrine = {
    x: shrinePos.x, z: shrinePos.z, yaw: shrineYaw,
    padH: discAvg(shrinePos.x, shrinePos.z, 7) * exagg,
  };

  // Stone-steps path: road -> shrine front, one gentle S-curve.
  const frontX = shrinePos.x + (faceDx / faceLen) * 5.5;
  const frontZ = shrinePos.z + (faceDz / faceLen) * 5.5;
  const ctrlX = (roadFoot.x + frontX) / 2 + (faceDz / faceLen) * 16;
  const ctrlZ = (roadFoot.z + frontZ) / 2 - (faceDx / faceLen) * 16;
  const pathLen = Math.hypot(frontX - roadFoot.x, frontZ - roadFoot.z);
  const nSteps = Math.max(10, Math.ceil(pathLen / 7));
  const stepsPts: { x: number; z: number; e: number }[] = [];
  for (let i = 0; i <= nSteps; i++) {
    const t = i / nSteps;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    const x = a * roadFoot.x + b * ctrlX + c * frontX;
    const z = a * roadFoot.z + b * ctrlZ + c * frontZ;
    stepsPts.push({ x, z, e: discAvg(x, z, 5) * exagg });
  }
  smoothProfile(stepsPts);
  stepsPts[0].e = roadFoot.e;
  stepsPts[stepsPts.length - 1].e = discAvg(frontX, frontZ, 5) * exagg;

  // Village trees: cedars around the shrine, maples by the steps/road,
  // one persimmon by the cottage at front-row index 1.
  const treeSpots: VillageLayout['treeSpots'] = [];
  const distToSteps = (x: number, z: number) =>
    Math.min(...stepsPts.map((s) => Math.hypot(s.x - x, s.z - z)));
  for (let k = 0; k < 9; k++) {
    const a = rng() * Math.PI * 2;
    const r = 13 + rng() * 14;
    const x = shrinePos.x + Math.cos(a) * r;
    const z = shrinePos.z + Math.sin(a) * r;
    if (distToSteps(x, z) < 7) continue;
    treeSpots.push({ kind: 'cedar', x, z, yaw: rng() * Math.PI * 2, s: 0.95 + rng() * 0.5 });
  }
  const mapleAt = (u: number, p: number) => {
    const c = at(u, p);
    treeSpots.push({ kind: 'maple', x: c.x, z: c.z, yaw: rng() * Math.PI * 2, s: 0.9 + rng() * 0.35 });
  };
  mapleAt(-72, 8); // near the steps foot
  mapleAt(-88, 10);
  {
    const top = stepsPts[stepsPts.length - 2];
    treeSpots.push({ kind: 'maple', x: top.x - 4.5, z: top.z + 2, yaw: rng() * Math.PI * 2, s: 1.0 });
    treeSpots.push({ kind: 'maple', x: top.x + 3.5, z: top.z - 3.5, yaw: rng() * Math.PI * 2, s: 0.85 });
  }
  {
    const h = houses[1];
    treeSpots.push({
      kind: 'persimmon',
      x: h.x - px * (h.d / 2 + h.porch + 2.6) + ux * 2.2,
      z: h.z - pz * (h.d / 2 + h.porch + 2.6) + uz * 2.2,
      yaw: rng() * Math.PI * 2, s: 1.0,
    });
  }

  return {
    ox: O.x, oz: O.z, ux, uz, px, pz,
    roadPts, houses, shrine, stepsPts,
    paddy: { u0: -105, u1: 105, p0: -128, p1: -13, stepH: 1.0 },
    treeSpots,
  };
}

export class Heightfield {
  readonly size = CONFIG.world.size; // central valley square (legacy terrain mesh extent)
  /** Baked grid half-extent (m). Procedural: 2048 (4096 m across at 8 m step).
   *  DEM mode: covers the full ~10 km elevation window at the same 8 m step. */
  readonly gridHalf: number;
  private readonly n: number;
  private grid: Float32Array;
  private moistureGrid: Float32Array;
  private readonly seed = CONFIG.world.seed;

  constructor() {
    if (DEM_ACTIVE && DEM_RAW) {
      const step = 8;
      const extent = (DEM_RAW.meta.w - 1) * CONFIG.terrain.dem.pxScale;
      this.n = Math.floor(extent / step) + 1;
      this.gridHalf = ((this.n - 1) * step) / 2;
      this.grid = new Float32Array(this.n * this.n);
      this.moistureGrid = new Float32Array(this.n * this.n);
      this.bakeDemGrid();
      return;
    }
    this.n = 513; // (4096 / 8) + 1 — central points land on the same values as before
    this.gridHalf = 2048;
    this.grid = new Float32Array(this.n * this.n);
    this.moistureGrid = new Float32Array(this.n * this.n);
    const half = this.gridHalf;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const x = -half + (i / (this.n - 1)) * half * 2;
        const z = -half + (j / (this.n - 1)) * half * 2;
        this.grid[j * this.n + i] = this.extendedHeight(x, z);
        this.moistureGrid[j * this.n + i] = this.analyticMoisture(x, z);
      }
    }
  }

  /** Bake the DEM grid: bilinear elevation x exaggeration + small-scale
   *  noise between DEM points + shallow river carve + village pad flatten.
   *  Moisture: wet near the river, drier with altitude, patchy fBm. */
  private bakeDemGrid() {
    const meta = DEM_RAW!.meta;
    const dem = CONFIG.terrain.dem;
    const exagg = dem.verticalExaggeration;
    const riverDist = buildRiverDistGrid(meta.w, meta.h, meta.pxScale);
    const sampleRiverDist = (x: number, z: number): number => {
      const gx = clamp(x / meta.pxScale + (meta.w - 1) / 2, 0, meta.w - 1.001);
      const gz = clamp(z / meta.pxScale + (meta.h - 1) / 2, 0, meta.h - 1.001);
      const ix = Math.floor(gx);
      const iz = Math.floor(gz);
      const fx = gx - ix;
      const fz = gz - iz;
      const i00 = iz * meta.w + ix;
      const a = riverDist[i00];
      const b = riverDist[i00 + 1];
      const c = riverDist[i00 + meta.w];
      const d = riverDist[i00 + meta.w + 1];
      return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    };
    // Village pads: flattened building ground (no floating houses downstream).
    const pads = meta.villages.map((v) => {
      const h =
        (sampleDem(v.x, v.z) + sampleDem(v.x - 15, v.z) + sampleDem(v.x + 15, v.z) +
          sampleDem(v.x, v.z - 15) + sampleDem(v.x, v.z + 15)) / 5;
      return { x: v.x, z: v.z, h: h * exagg };
    });
    const [padInner, padOuter] = dem.padRadius;
    const [carveH0, carveH1] = dem.carveFadeH;
    const half = this.gridHalf;
    const t0 = performance.now();
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const x = -half + (i / (this.n - 1)) * half * 2;
        const z = -half + (j / (this.n - 1)) * half * 2;
        const base = sampleDem(x, z) * exagg;
        const rd = sampleRiverDist(x, z);
        // Small-scale noise between DEM points (big shape from data untouched).
        let h = base + (fbm(x * 0.02 + 7.7, z * 0.02, this.seed + 77, 3) - 0.5) * 2 * dem.noiseAmp;
        // Shallow carved river along the lowest path; fades out high up.
        const carveFall = 1 - smoothstep(carveH0, carveH1, base);
        h -= dem.carveDepth * smoothstep(11, 3.5, rd) * carveFall;
        h -= 0.45 * smoothstep(19, 9, rd) * carveFall;
        // Village pads: gentle bench so houses sit solid.
        for (const pad of pads) {
          const d = Math.hypot(x - pad.x, z - pad.z);
          if (d < padOuter) h = lerp(h, pad.h, smoothstep(padOuter, padInner, d) * 0.94);
        }
        // Ocean apron: feather the window borders down to seabed so the
        // elevation window reads as island-in-sea (edge-clamped samples
        // beyond the grid then continue ocean, never a stretched plateau).
        const edgeDist = Math.min(half - Math.abs(x), half - Math.abs(z));
        if (edgeDist < 260) h = lerp(-4 * exagg, h, smoothstep(0, 260, edgeDist));
        this.grid[j * this.n + i] = h;
        const moist =
          0.3 +
          (fbm(x * 0.0009 + 31, z * 0.0009, this.seed + 21, 3) - 0.5) * 0.8 +
          Math.exp(-(rd * rd) / 6050) * 0.5 -
          smoothstep(300, 1150, h) * 0.38;
        this.moistureGrid[j * this.n + i] = clamp(moist, 0, 1);
      }
    }
    // Phase 1.22 village shaping (road, house pads, shrine pad + steps
    // corridor, paddy terraces) — local pass over the village bbox only.
    if (VILLAGE_LAYOUT) this.applyVillageShaping(VILLAGE_LAYOUT);
    console.info(`[dem] baked ${this.n}x${this.n} grid in ${Math.round(performance.now() - t0)} ms`);
  }


  /**
   * Phase 1.22: carve the single Japanese village into the baked grid.
   * Road flattened to its smoothed profile, house/shrine pads levelled,
   * steps corridor smoothed, paddy zone quantized into 1 m terraces
   * (risers read as mud banks; the 8 m grid makes them walkable ramps).
   * Only the ~800 m bbox around the village is touched.
   */
  private applyVillageShaping(L: VillageLayout) {
    const { n } = this;
    const half = this.gridHalf;
    const step = (2 * half) / (n - 1);
    const nearest = (pts: readonly { x: number; z: number; e: number }[], x: number, z: number) => {
      let bestD = Infinity;
      let bestE = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const len2 = abx * abx + abz * abz || 1e-9;
        let t = ((x - a.x) * abx + (z - a.z) * abz) / len2;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
        if (d < bestD) {
          bestD = d;
          bestE = a.e + (b.e - a.e) * t;
        }
      }
      return { d: bestD, e: bestE };
    };
    // Signed distance to an oriented rect (negative inside). dx along the
    // rect's local X, dz along local Z with z in [-zBack, zFront].
    const rectSdf = (dx: number, dz: number, hw: number, zBack: number, zFront: number) => {
      const ex = Math.abs(dx) - hw;
      let ez: number;
      if (dz > zFront) ez = dz - zFront;
      else if (dz < -zBack) ez = -zBack - dz;
      else ez = -Math.min(dz + zBack, zFront - dz);
      if (ex <= 0 && ez <= 0) return Math.max(ex, ez);
      return Math.hypot(Math.max(ex, 0), Math.max(ez, 0));
    };
    const R = 400;
    const i0 = Math.max(0, Math.floor((L.ox - R + half) / step));
    const i1 = Math.min(n - 1, Math.ceil((L.ox + R + half) / step));
    const j0 = Math.max(0, Math.floor((L.oz - R + half) / step));
    const j1 = Math.min(n - 1, Math.ceil((L.oz + R + half) / step));
    const sFwd = { x: Math.sin(L.shrine.yaw), z: Math.cos(L.shrine.yaw) };
    const sRight = { x: Math.cos(L.shrine.yaw), z: -Math.sin(L.shrine.yaw) };
    const pz = L.paddy;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = -half + i * step;
        const z = -half + j * step;
        const idx = j * n + i;
        let h = this.grid[idx];
        const du = (x - L.ox) * L.ux + (z - L.oz) * L.uz;
        const dp = (x - L.ox) * L.px + (z - L.oz) * L.pz;
        const rd = nearest(L.roadPts, x, z);
        if (rd.d < 9) h = lerp(h, rd.e, smoothstep(9, 3.2, rd.d) * 0.95);
        const st = nearest(L.stepsPts, x, z);
        if (st.d < 3.4) h = lerp(h, st.e, 0.5 * smoothstep(3.4, 1.1, st.d));
        {
          const dx = (x - L.shrine.x) * sRight.x + (z - L.shrine.z) * sRight.z;
          const dz = (x - L.shrine.x) * sFwd.x + (z - L.shrine.z) * sFwd.z;
          const sd = rectSdf(dx, dz, 6.5, 5, 5.5);
          if (sd < 4) h = lerp(h, L.shrine.padH, 0.97 * smoothstep(4, -0.5, sd));
        }
        for (const hs of L.houses) {
          const dxw = x - hs.x;
          const dzw = z - hs.z;
          if (Math.abs(dxw) > 14 || Math.abs(dzw) > 14) continue;
          const fx = Math.sin(hs.yaw);
          const fz = Math.cos(hs.yaw);
          const rx = Math.cos(hs.yaw);
          const rz = -Math.sin(hs.yaw);
          const sd = rectSdf(
            dxw * rx + dzw * rz, dxw * fx + dzw * fz,
            hs.w / 2 + 2.0, hs.d / 2 + 1.6, hs.d / 2 + hs.porch + 2.0,
          );
          if (sd < 4) h = lerp(h, hs.padH, 0.97 * smoothstep(4, -0.5, sd));
        }
        if (du > pz.u0 - 6 && du < pz.u1 + 6 && dp > pz.p0 - 6 && dp < pz.p1 + 6) {
          const fz =
            smoothstep(pz.u0 - 6, pz.u0 + 3, du) * smoothstep(pz.u1 + 6, pz.u1 - 3, du) *
            smoothstep(pz.p0 - 6, pz.p0 + 3, dp) * smoothstep(pz.p1 + 6, pz.p1 - 3, dp);
          if (fz > 0) {
            const snapped = Math.round(h / pz.stepH) * pz.stepH;
            h = lerp(h, snapped, 0.82 * fz);
          }
        }
        this.grid[idx] = h;
      }
    }
  }

  private analyticMoisture(x: number, z: number): number {
    const axisM = Math.abs(x - 120 * Math.sin(z * 0.0012));
    return Math.min(
      1,
      fbm(x * 0.0013 + 31, z * 0.0013, this.seed + 21, 3) + smoothstep(780, 360, axisM) * 0.3,
    );
  }

  /**
   * Height anywhere in the expanded world. Inside the old island this is the
   * original analytic valley (unchanged); south of the lake the meadow
   * corridor continues instead of falling into the sea, so the player can
   * walk ~2 km south. East/west/north the ridge masses simply continue.
   */
  private extendedHeight(x: number, z: number): number {
    let h = this.analyticHeight(x, z);
    const centerX = 120 * Math.sin(z * 0.0012);
    const axisDist = Math.abs(x - centerX);
    const valleyExt = smoothstep(560, 320, axisDist);
    const southK = smoothstep(620, 900, z);
    if (southK > 0 && valleyExt > 0) {
      const sd = distToStream(x, z);
      const meadow =
        3.2 +
        fbm(x * 0.0018, z * 0.0018, this.seed, 3) * 5.5 +
        fbm(x * 0.009, z * 0.009, this.seed + 31, 2) * 1.0 -
        Math.max(z - 900, 0) * 0.0012 -
        1.5 * smoothstep(8.5, 2.5, sd); // stream channel continues south of the lake
      h += (meadow - h) * southK * valleyExt * 0.94;
    }
    // Far south the corridor finally meets the ocean (~2.3-3 km out).
    const oceanK = smoothstep(2300, 3000, z);
    h += (-7 - h) * oceanK * 0.9;
    return h;
  }

  private analyticHeight(x: number, z: number): number {
    const half = this.size / 2;
    const nx = x / half;
    const nz = z / half;
    const d = Math.hypot(nx, nz);
    // Island falloff: seabed at the rim (~coastline ring, open to the south).
    const island = smoothstep(1.0, 0.6, d);

    // Valley axis meanders slowly north–south; ridges rise E, W and N (3 sides).
    const centerX = 120 * Math.sin(z * 0.0012);
    const axisDist = Math.abs(x - centerX);
    const valleyK = smoothstep(780, 360, axisDist); // 1 on the meadow floor
    const sideK = smoothstep(360, 720, axisDist); // 1 on the side walls
    const northK = smoothstep(300, 750, -z); // 1 at the headwall (north)

    // Meadow: gently undulating floor.
    const meadow = 2 + fbm(x * 0.0018, z * 0.0018, this.seed, 3) * 5.5 + fbm(x * 0.009, z * 0.009, this.seed + 31, 2) * 1.1 - z * 0.008; // tilts down to the south so the stream flows downhill
    // Mountain masses: broad fbm + rocky detail, steeper toward the peaks.
    const mount =
      fbm(x * 0.0011 + 5, z * 0.0011, this.seed + 3, 4) * 125 + fbm(x * 0.005 + 2, z * 0.005, this.seed + 31, 3) * 22;

    let h = -7 + island * 10 + island * 3;
    h += valleyK * meadow;
    h += sideK * mount;
    h += northK * (mount * 0.55 + 60);

    // Named peaks (200–280 m) with rocky breakup, on the three closed sides.
    const peak = (px: number, pz: number, amp: number, w: number) => {
      const g = Math.exp(-((x - px) ** 2 + (z - pz) ** 2) / (2 * w ** 2));
      // Peaks are suppressed over the meadow core so their skirts never flood
      // the valley floor — but release at the north headwall, where the
      // valley legitimately ends in a summit.
      const valleyCore = smoothstep(560, 300, axisDist) * (1 - northK);
      return g * amp * (0.72 + 0.55 * fbm(x * 0.004 + 9, z * 0.004, this.seed + 7, 3)) * (1 - valleyCore * 0.92);
    };
    h += peak(540, -540, 150, 260); // NE
    h += peak(-580, -460, 140, 250); // NW
    h += peak(-40, -760, 190, 300); // N headwall summit
    h += peak(760, 90, 105, 260); // E shoulder
    h += peak(-780, 150, 100, 260); // W shoulder
    if (h > 300) h = 300 + (h - 300) * 0.2; // soft cap: tallest summits ~300 m

    // Stream channel carved through the low ground (fades out on high slopes).
    const sd = distToStream(x, z);
    if (sd < 9) {
      const carveFall = 1 - smoothstep(18, 38, h);
      h -= 1.9 * smoothstep(8.5, 2.5, sd) * carveFall;
    }
    // Lake basin in the south meadow.
    const ld2 = (x - LAKE.x) ** 2 + (z - LAKE.z) ** 2;
    h -= 3.2 * Math.exp(-ld2 / (2 * 55 ** 2));

    // Village valley + flat green at the spawn (unchanged from before).
    const pd = Math.hypot(x - CONFIG.spawn.x, z - CONFIG.spawn.z);
    const valleyVillageK = smoothstep(175, 45, pd);
    const valleyH = 2.2 + fbm(x * 0.01, z * 0.01, this.seed + 41, 2) * 0.7;
    h = h + (valleyH - h) * valleyVillageK * 0.85;
    const pk = smoothstep(48, 14, pd); // 1 inside 14 m → perfectly flat village green
    h = h + (2.2 - h) * pk;
    return h;
  }

  private sample(grid: Float32Array, x: number, z: number): number {
    const half = this.gridHalf;
    const span = half * 2;
    const gx = clamp(((x + half) / span) * (this.n - 1), 0, this.n - 1.001);
    const gz = clamp(((z + half) / span) * (this.n - 1), 0, this.n - 1.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const i00 = iz * this.n + ix;
    const a = grid[i00];
    const b = grid[i00 + 1];
    const c = grid[i00 + this.n];
    const d = grid[i00 + this.n + 1];
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
  }

  heightAt(x: number, z: number): number {
    // Inside the baked grid: fast bilinear. Beyond it (chunk generation far
    // ahead): evaluate the analytic extension directly. DEM mode: the grid
    // covers the whole elevation window; sample() edge-clamps beyond it
    // (seabed/ocean rim), so the extension is never consulted.
    if (!DEM_ACTIVE && (Math.abs(x) > this.gridHalf || Math.abs(z) > this.gridHalf)) return this.extendedHeight(x, z);
    return this.sample(this.grid, x, z);
  }

  /** 0 = arid, 1 = lush. Drives grass colour and forest density. */
  moistureAt(x: number, z: number): number {
    if (!DEM_ACTIVE && (Math.abs(x) > this.gridHalf || Math.abs(z) > this.gridHalf)) return this.analyticMoisture(x, z);
    return this.sample(this.moistureGrid, x, z);
  }

  /** Surface normal at (x,z) from finite differences of the same grid. */
  normalAt(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const e = 2.5;
    const hl = this.heightAt(x - e, z);
    const hr = this.heightAt(x + e, z);
    const hd = this.heightAt(x, z - e);
    const hu = this.heightAt(x, z + e);
    return out.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  /** 0 flat → 1 sheer cliff. */
  slopeAt(x: number, z: number): number {
    const n = this.normalAt(x, z, new THREE.Vector3());
    return clamp(1 - n.y, 0, 1);
  }
}
