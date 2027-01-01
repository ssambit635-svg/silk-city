/* F1-style circuit geometry: a closed, smooth spline racing line on a flat plane.
 * Pure maths (no Babylon) so physics, AI and rendering share one source of truth. */

import { TRACK } from './config';

export interface TrackSample {
  x: number;
  z: number;
  /** unit tangent (direction of travel) */
  tx: number;
  tz: number;
  /** unit right-hand normal (to the right of travel) */
  nx: number;
  nz: number;
  /** signed curvature (rad/m), positive = turning right */
  k: number;
  /** distance along the lap (m) */
  s: number;
}

export interface NearestHit {
  i: number;
  dist: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  k: number;
  s: number;
  /** lateral offset of the query point from the centre line (+ = right) */
  lateral: number;
  sample: TrackSample;
}

export class Track {
  samples: TrackSample[] = [];
  length = 0;

  constructor() {
    this.build();
  }

  private static catmull(p0: number[], p1: number[], p2: number[], p3: number[], t: number): [number, number] {
    // centripetal Catmull-Rom (alpha = 0.5): no loops or cusps at sharp corners
    const d = (a: number[], b: number[]) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), 1e-6) ** 0.5;
    const t0 = 0;
    const t1 = t0 + d(p0, p1);
    const t2 = t1 + d(p1, p2);
    const t3 = t2 + d(p2, p3);
    const tt = t1 + (t2 - t1) * t;
    const mix = (a: number[], b: number[], ta: number, tb: number) => {
      const w = (tt - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
    };
    const a1 = mix(p0, p1, t0, t1);
    const a2 = mix(p1, p2, t1, t2);
    const a3 = mix(p2, p3, t2, t3);
    const b1 = mix(a1, a2, t0, t2);
    const b2 = mix(a2, a3, t1, t3);
    const c = mix(b1, b2, t1, t2);
    return [c[0], c[1]];
  }

  private build() {
    const P = TRACK.control;
    const N = P.length;
    const raw: [number, number][] = [];
    const PER = 40;
    for (let i = 0; i < N; i++) {
      const p0 = P[(i - 1 + N) % N];
      const p1 = P[i];
      const p2 = P[(i + 1) % N];
      const p3 = P[(i + 2) % N];
      for (let k = 0; k < PER; k++) raw.push(Track.catmull(p0, p1, p2, p3, k / PER));
    }
    // resample uniformly by arc length
    const cum = [0];
    for (let i = 0; i < raw.length; i++) {
      const a = raw[i];
      const b = raw[(i + 1) % raw.length];
      cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[cum.length - 1];
    const count = Math.round(total / TRACK.spacing);
    const step = total / count;
    const pts: [number, number][] = [];
    let seg = 0;
    for (let i = 0; i < count; i++) {
      const target = i * step;
      while (seg < raw.length - 1 && cum[seg + 1] < target) seg++;
      const a = raw[seg];
      const b = raw[(seg + 1) % raw.length];
      const t = (target - cum[seg]) / Math.max(cum[seg + 1] - cum[seg], 1e-9);
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }

    const n = pts.length;
    const heading: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n];
      const b = pts[(i + 1) % n];
      heading.push(Math.atan2(b[0] - a[0], b[1] - a[1]));
    }
    // circular smoothing so the racing line has no kinks
    const W = 4;
    const smooth: number[] = [];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = -W; k <= W; k++) {
        const j = (i + k + n) % n;
        let dh = heading[j] - heading[i];
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        sum += dh;
      }
      smooth.push(heading[i] + sum / (2 * W + 1));
    }
    for (let i = 0; i < n; i++) {
      const prev = smooth[(i - 1 + n) % n];
      const next = smooth[(i + 1) % n];
      let dh = next - prev;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      const k = dh / (2 * step);
      const tx = Math.sin(smooth[i]);
      const tz = Math.cos(smooth[i]);
      // right of travel: for heading (sin h, cos h) in xz, right = (cos h, -sin h)
      const nx = tz;
      const nz = -tx;
      this.samples.push({ x: pts[i][0], z: pts[i][1], tx, tz, nx, nz, k, s: i * step });
    }
    // rotate the ring so s = 0 is the start/finish line (lap timing is then trivial)
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < this.samples.length; i++) {
      const p = this.samples[i];
      const d = (p.x - TRACK.start.x) ** 2 + (p.z - TRACK.start.z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    this.samples = [...this.samples.slice(best), ...this.samples.slice(0, best)];
    for (let i = 0; i < this.samples.length; i++) this.samples[i].s = i * step;
    this.length = total;
  }

  index(i: number): number {
    const n = this.samples.length;
    return ((i % n) + n) % n;
  }

  /** nearest centre-line point to a world position (coarse scan + local refine) */
  nearest(x: number, z: number): NearestHit {
    const n = this.samples.length;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i += 6) {
      const p = this.samples[i];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    for (let k = -6; k <= 6; k++) {
      const i = this.index(best + k);
      const p = this.samples[i];
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    const p = this.samples[best];
    const lateral = (x - p.x) * p.nx + (z - p.z) * p.nz;
    return { i: best, dist: Math.sqrt(bestD), tx: p.tx, tz: p.tz, nx: p.nx, nz: p.nz, k: p.k, s: p.s, lateral, sample: p };
  }

  /** world point offset laterally from centre line sample i */
  pointAt(i: number, off: number): { x: number; z: number } {
    const p = this.samples[this.index(i)];
    return { x: p.x + p.nx * off, z: p.z + p.nz * off };
  }

  /** index of the sample nearest to the start/finish point */
  startIndex(): number {
    return this.nearest(TRACK.start.x, TRACK.start.z).i;
  }
}
