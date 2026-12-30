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

export class Heightfield {
  readonly size = CONFIG.world.size;
  private readonly n = CONFIG.world.segments + 1; // grid resolution
  private grid: Float32Array;
  private moistureGrid: Float32Array;
  private readonly seed = CONFIG.world.seed;

  constructor() {
    this.grid = new Float32Array(this.n * this.n);
    this.moistureGrid = new Float32Array(this.n * this.n);
    const half = this.size / 2;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const x = -half + (i / (this.n - 1)) * this.size;
        const z = -half + (j / (this.n - 1)) * this.size;
        this.grid[j * this.n + i] = this.analyticHeight(x, z);
        this.moistureGrid[j * this.n + i] = fbm(x * 0.0013 + 31, z * 0.0013, this.seed + 21, 3);
      }
    }
  }

  private analyticHeight(x: number, z: number): number {
    const half = this.size / 2;
    const nx = x / half;
    const nz = z / half;
    const d = Math.hypot(nx, nz);
    // Island falloff: full land in the middle, seabed at the rim (~coastline ring).
    const island = smoothstep(1.0, 0.6, d);
    let h = -7 + island * 10;
    // Rolling hills (multi-octave) + a finer detail octave so slopes aren't glassy.
    h += island * fbm(x * 0.0016, z * 0.0016, this.seed, 4) * 30;
    h += island * fbm(x * 0.007 + 7, z * 0.007, this.seed + 31, 2) * 3.2;
    // North-east rocky ridge (the "rocky hills" biome).
    const rg = Math.exp(-((x - 390) ** 2 + (z + 440) ** 2) / (2 * 270 ** 2));
    h += rg * (36 + fbm(x * 0.004 + 9, z * 0.004, this.seed + 5, 3) * 24);
    // North-west secondary ridge.
    const rg2 = Math.exp(-((x + 500) ** 2 + (z + 330) ** 2) / (2 * 240 ** 2));
    h += rg2 * (24 + fbm(x * 0.004 + 3, z * 0.004 + 8, this.seed + 13, 3) * 16);
    // South-west smaller hills.
    const hg = Math.exp(-((x + 430) ** 2 + (z - 390) ** 2) / (2 * 310 ** 2));
    h += hg * fbm(x * 0.003 + 4, z * 0.003, this.seed + 9, 3) * 20;
    // Village valley: a broad shallow bowl eased toward the plateau height,
    // with a perfectly flat green right at the spawn so huts sit sensibly.
    const pd = Math.hypot(x - CONFIG.spawn.x, z - CONFIG.spawn.z);
    const valleyK = smoothstep(175, 45, pd);
    const valleyH = 2.2 + fbm(x * 0.01, z * 0.01, this.seed + 41, 2) * 0.7;
    h = h + (valleyH - h) * valleyK * 0.85;
    const pk = smoothstep(48, 14, pd); // 1 inside 14 m → perfectly flat village green
    h = h + (2.2 - h) * pk;
    return h;
  }

  private sample(grid: Float32Array, x: number, z: number): number {
    const half = this.size / 2;
    const gx = clamp(((x + half) / this.size) * (this.n - 1), 0, this.n - 1.001);
    const gz = clamp(((z + half) / this.size) * (this.n - 1), 0, this.n - 1.001);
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
    return this.sample(this.grid, x, z);
  }

  /** 0 = arid, 1 = lush. Drives grass colour and forest density. */
  moistureAt(x: number, z: number): number {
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
