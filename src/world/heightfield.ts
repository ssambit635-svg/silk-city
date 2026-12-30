import * as THREE from 'three';
import { CONFIG, clamp, smoothstep } from '../config';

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
 *  follows the same points (see terrain.ts). */
export const STREAM_POINTS: [number, number][] = [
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

export class Heightfield {
  readonly size = CONFIG.world.size; // central valley square (legacy terrain mesh extent)
  /** Baked grid covers the expanded world: 4096 m across at the same 8 m step. */
  readonly gridHalf = 2048;
  private readonly n = 513; // (4096 / 8) + 1 — central points land on the same values as before
  private grid: Float32Array;
  private moistureGrid: Float32Array;
  private readonly seed = CONFIG.world.seed;

  constructor() {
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
    // ahead): evaluate the analytic extension directly.
    if (Math.abs(x) > this.gridHalf || Math.abs(z) > this.gridHalf) return this.extendedHeight(x, z);
    return this.sample(this.grid, x, z);
  }

  /** 0 = arid, 1 = lush. Drives grass colour and forest density. */
  moistureAt(x: number, z: number): number {
    if (Math.abs(x) > this.gridHalf || Math.abs(z) > this.gridHalf) return this.analyticMoisture(x, z);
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
