import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CONFIG, clamp } from '../config';
import type { Heightfield } from './heightfield';
import { injectHeightFog } from './heightfog';
import { nearestPathPoint } from './path';
import { distToStream } from './heightfield';

/*
 * Low-poly props at true scale (player = 1.8 units is the base reference):
 *   - trees: 4 variants (2 pine, 2 broadleaf), instanced, clustered in
 *     forest stands with occasional lone trees
 *   - rocks: clusters of 2–3, including outcrops on steep slopes
 *   - huts: rebuilt at true scale — 5×4 m footprint, 3 m walls, curved
 *     thatch roof overhanging 0.8 m, stone base 0.3 m, plank walls, sliding
 *     door, glowing paper windows, porch + fence. Placed in clusters of
 *     2–4 facing the dirt path, ≥15 m from spawn, grounded on the lowest
 *     sampled footprint corner. All huts merge into ONE draw call (plus one
 *     for the window panes).
 */

export interface CircleObstacle {
  x: number;
  z: number;
  r: number;
}

/** Deterministic RNG for placement (stable world every load). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bake a colour into geometry attributes so parts merge into one mesh. */
function paint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const count = g.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs, false)!;

/* ---------------- trees (4 variants) ---------------- */

export function pineTreeA(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.14, 0.24, 2.6, 6).translate(0, 1.3, 0), '#5d4230'));
  const greens = ['#2f5a38', '#35663f', '#2a5233', '#3a6e45', '#335f3e'];
  // [radius, height, centreY, jitterX, jitterZ, yaw]
  const tiers: [number, number, number, number, number, number][] = [
    [2.15, 2.2, 2.5, 0.05, -0.04, 0.2],
    [1.8, 2.1, 3.7, -0.12, 0.08, 1.1],
    [1.4, 1.9, 4.9, 0.1, 0.1, 2.2],
    [1.0, 1.7, 6.0, -0.06, -0.05, 0.7],
    [0.6, 1.5, 7.0, 0.04, 0.03, 1.8],
    [0.28, 1.1, 7.9, 0, 0, 0.4],
  ];
  tiers.forEach(([r, h, y, jx, jz, yaw], i) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, 8).rotateY(yaw).translate(jx, y, jz), greens[i % greens.length]));
  });
  // Low drooping skirt branches.
  for (const a2 of [0.5, 2.4, 4.3]) {
    const br = new THREE.ConeGeometry(0.85, 1.6, 6).rotateX(2.5).rotateY(a2).translate(Math.cos(a2) * 1.15, 2.1, Math.sin(a2) * 1.15);
    parts.push(paint(br, '#2c5334'));
  }
  return merge(parts);
}

/** Slimmer, taller pine. */
export function pineTreeB(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.12, 0.2, 3.4, 6).translate(0, 1.7, 0), '#5d4230'));
  const greens = ['#2c5334', '#325f3c', '#274a2f', '#38663f', '#2f5a38', '#2a4f31'];
  const tiers: [number, number, number, number, number, number][] = [
    [1.6, 2.0, 3.2, 0.04, 0.02, 0.3],
    [1.3, 1.9, 4.5, -0.08, 0.05, 1.4],
    [1.05, 1.8, 5.7, 0.07, -0.04, 2.0],
    [0.78, 1.6, 6.8, -0.04, 0.06, 0.9],
    [0.5, 1.4, 7.9, 0.02, -0.02, 1.7],
    [0.24, 1.2, 8.9, 0, 0, 0.2],
  ];
  tiers.forEach(([r, h, y, jx, jz, yaw], i) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, 8).rotateY(yaw).translate(jx, y, jz), greens[i % greens.length]));
  });
  for (const a2 of [1.1, 3.2, 5.1]) {
    const br = new THREE.ConeGeometry(0.7, 1.4, 6).rotateX(2.5).rotateY(a2).translate(Math.cos(a2) * 0.95, 2.8, Math.sin(a2) * 0.95);
    parts.push(paint(br, '#27482e'));
  }
  return merge(parts);
}

/** Mid-distance pine: 3 tier cones + skirt, still conifer-readable. */
export function pineTreeMid(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.13, 0.22, 3, 5).translate(0, 1.5, 0), '#5d4230'));
  const tiers: [number, number, number, number, number][] = [
    [1.9, 2.4, 3.1, 0.06, -0.03],
    [1.3, 2.1, 4.8, -0.07, 0.05],
    [0.65, 1.9, 6.4, 0.02, 0.02],
  ];
  tiers.forEach(([r, h, y, jx, jz], i) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, 7).translate(jx, y, jz), ['#2e5837', '#35633e', '#2a5032'][i]));
  });
  return merge(parts);
}

export function broadleafA(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.16, 0.28, 3.0, 6).translate(0, 1.5, 0), '#6b4a34'));
  // [x, y, z, radius, scaleY]
  const blobs: [number, number, number, number, number][] = [
    [0, 4.3, 0, 1.85, 0.82],
    [1.05, 3.7, 0.35, 1.25, 0.78],
    [-1.0, 3.8, -0.3, 1.15, 0.8],
    [0.2, 5.2, -0.35, 1.2, 0.85],
    [-0.45, 3.4, 0.75, 1.0, 0.75],
    [0.7, 4.9, 0.55, 0.95, 0.8],
    [-0.8, 4.7, 0.45, 0.9, 0.78],
    [0.1, 3.6, -0.95, 0.95, 0.74],
    [-0.25, 5.4, 0.3, 0.75, 0.85],
  ];
  const greens = ['#5d8340', '#6c9248', '#52753a', '#7ba053', '#658a44', '#597c3c'];
  // A branch reaching into each outer clump (no more ball-on-a-stick).
  blobs.forEach(([x, y, z, r, sy], i) => {
    const len = Math.hypot(x, y - 2.9, z);
    if (len > 1.2) {
      const br = new THREE.CylinderGeometry(0.045, 0.09, len, 5);
      const mid = new THREE.Vector3(x / 2, (2.9 + y) / 2, z / 2);
      const dir = new THREE.Vector3(x, y - 2.9, z).normalize();
      br.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
      br.translate(mid.x, mid.y, mid.z);
      parts.push(paint(br, '#6b4a34'));
    }
    const g = new THREE.IcosahedronGeometry(r, 1).scale(1.12, sy, 1.05).translate(x, y, z);
    parts.push(paint(g, greens[i % greens.length]));
  });
  return merge(parts);
}

/** Wide, flat-topped broadleaf (umbrella canopy). */
export function broadleafB(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.15, 0.26, 2.6, 6).translate(0, 1.3, 0), '#6b4a34'));
  const blobs: [number, number, number, number, number][] = [
    [0, 4.5, 0, 2.15, 0.68],
    [1.55, 4.1, 0.45, 1.4, 0.72],
    [-1.5, 4.2, -0.35, 1.3, 0.7],
    [0.35, 4.2, 1.55, 1.25, 0.7],
    [-0.35, 4.25, -1.5, 1.2, 0.7],
    [1.25, 4.9, -0.7, 1.0, 0.78],
    [-1.1, 5.0, 0.8, 0.95, 0.8],
    [0.55, 5.35, 0.1, 0.9, 0.82],
  ];
  const greens = ['#648c44', '#597c3c', '#719a4e', '#52753a', '#639047', '#5d8340'];
  blobs.forEach(([x, y, z, r, sy], i) => {
    const len = Math.hypot(x, y - 2.55, z);
    if (len > 1.1) {
      const br = new THREE.CylinderGeometry(0.04, 0.08, len, 5);
      const dir = new THREE.Vector3(x, y - 2.55, z).normalize();
      br.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
      br.translate(x / 2, (2.55 + y) / 2, z / 2);
      parts.push(paint(br, '#6b4a34'));
    }
    const g = new THREE.IcosahedronGeometry(r, 1).scale(1.08, sy, 1.08).translate(x, y, z);
    parts.push(paint(g, greens[i % greens.length]));
  });
  return merge(parts);
}

/** Mid-distance broadleaf: trunk, 2 branches, 4 clumps. */
export function broadleafMid(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.15, 0.25, 2.9, 5).translate(0, 1.45, 0), '#6b4a34'));
  for (const a2 of [0.6, 2.8]) {
    const br = new THREE.CylinderGeometry(0.05, 0.09, 1.5, 5).rotateZ(0.65).rotateY(a2).translate(Math.cos(a2) * 0.45, 3.0, Math.sin(a2) * 0.45);
    parts.push(paint(br, '#6b4a34'));
  }
  const blobs: [number, number, number, number, number][] = [
    [0, 4.3, 0, 1.8, 0.8],
    [0.95, 3.8, 0.3, 1.2, 0.78],
    [-0.9, 3.9, -0.25, 1.1, 0.8],
    [0.15, 5.1, -0.3, 1.1, 0.85],
  ];
  const greens = ['#5d8340', '#6c9248', '#52753a', '#658a44'];
  blobs.forEach(([x, y, z, r, sy], i) => {
    parts.push(paint(new THREE.IcosahedronGeometry(r, 1).scale(1.1, sy, 1.05).translate(x, y, z), greens[i % greens.length]));
  });
  return merge(parts);
}

/** Far LOD: 3 stacked cones (reads as a pine at 600 m+). */
export function pineSimple(): THREE.BufferGeometry {
  return merge([
    paint(new THREE.CylinderGeometry(0.14, 0.22, 3, 5).translate(0, 1.5, 0), '#5d4230'),
    paint(new THREE.ConeGeometry(1.85, 2.6, 7).translate(0, 3.4, 0), '#2f5a38'),
    paint(new THREE.ConeGeometry(1.3, 2.2, 7).translate(0.06, 5.0, -0.04), '#35663f'),
    paint(new THREE.ConeGeometry(0.65, 1.8, 6).translate(-0.03, 6.5, 0.03), '#2a5233'),
  ]);
}
/** Far LOD: trunk + 3 clumps. */
export function leafSimple(): THREE.BufferGeometry {
  return merge([
    paint(new THREE.CylinderGeometry(0.15, 0.24, 2.8, 5).translate(0, 1.4, 0), '#6b4a34'),
    paint(new THREE.IcosahedronGeometry(1.7, 0).scale(1.1, 0.8, 1).translate(0, 4.1, 0), '#5d8340'),
    paint(new THREE.IcosahedronGeometry(1.1, 0).scale(1.05, 0.75, 1).translate(0.9, 3.5, 0.25), '#6c9248'),
    paint(new THREE.IcosahedronGeometry(1.0, 0).scale(1.05, 0.75, 1).translate(-0.85, 3.6, -0.2), '#52753a'),
  ]);
}

export function bushGeometry(berry: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const greens = ['#3f6128', '#4a6e30', '#38541f'];
  const blobs: [number, number, number, number][] = [
    [0, 0.55, 0, 0.62],
    [0.45, 0.42, 0.15, 0.45],
    [-0.42, 0.45, -0.12, 0.48],
  ];
  blobs.forEach(([x, y, z, r], i) => {
    parts.push(paint(new THREE.IcosahedronGeometry(r, 1).scale(1.15, 0.75, 1.15).translate(x, y, z), greens[i % greens.length]));
  });
  if (berry) {
    const rnd = mulberry32(55);
    for (let k = 0; k < 10; k++) {
      const a = rnd() * Math.PI * 2;
      const rr2 = 0.3 + rnd() * 0.35;
      parts.push(
        paint(
          new THREE.IcosahedronGeometry(0.05, 0).translate(Math.cos(a) * rr2, 0.75 + rnd() * 0.3, Math.sin(a) * rr2),
          '#c23b2e',
        ),
      );
    }
  }
  return merge(parts);
}

export function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const pos = g.attributes.position;
  const rnd = mulberry32(77);
  for (let i = 0; i < pos.count; i++) {
    const s = 0.78 + rnd() * 0.45;
    pos.setXYZ(i, pos.getX(i) * s, pos.getY(i) * s * 0.82, pos.getZ(i) * s);
  }
  g.computeVertexNormals();
  return paint(g, '#8b8478');
}

/* ---------------- huts (true scale: player 1.8 → hut total ≈ 5.4 ≈ 3×) ----------------
 * Footprint 5 (x) × 4 (z) m, walls 3 m, stone base ~0.3 m, roof overhang 0.8 m,
 * curved thatch profile. Local origin at ground centre, door faces +Z. */
const HUT = { w: 5, d: 4, wallH: 3, baseTop: 0.44 };
const WALL_BOT = HUT.baseTop;
const WALL_TOP = HUT.baseTop + HUT.wallH; // 3.44

/** Curved gable thatch roof: profile strip with layered colour bands. */
function thatchRoofGeometry(): THREE.BufferGeometry {
  const eaveY = WALL_TOP - 0.18;
  const ridgeY = WALL_TOP + 1.95;
  const halfSpan = HUT.d / 2 + 0.8; // 2.8 — overhang beyond the walls
  const halfLen = HUT.w / 2 + 0.8; // 3.3
  const profZ = [-2.8, -2.3, -1.72, -1.08, -0.42, 0, 0.42, 1.08, 1.72, 2.3, 2.8];
  const yAt = (z: number) => eaveY + (ridgeY - eaveY) * (1 - Math.pow(Math.abs(z) / halfSpan, 1.35));
  // Profile with an eave return lip at both ends (visible underside).
  const profile: [number, number][] = [[-halfSpan + 0.25, eaveY - 0.26]];
  for (const z of profZ) profile.push([z, yAt(z)]);
  profile.push([halfSpan - 0.25, eaveY - 0.26]);

  const xs = [-halfLen, -halfLen * 0.75, -halfLen / 2, -halfLen * 0.25, 0, halfLen * 0.25, halfLen / 2, halfLen * 0.75, halfLen];
  const rnd = mulberry32(99);
  const positions: number[] = [];
  const colors: number[] = [];
  const bandA = new THREE.Color('#8a6f47'); // eave tone
  const bandB = new THREE.Color('#7d6540'); // mid-slope tone (subtle, no strand striping)
  const ridgeCol = new THREE.Color('#6b543a');
  const underCol = new THREE.Color('#54402c');
  const tmp = new THREE.Color();

  const pt = (xi: number, [z, y]: [number, number]): [number, number, number] => [xs[xi], y, z];
  const colAt = (zi: number, xi: number): THREE.Color => {
    const isLip = zi === 0 || zi === profile.length - 1;
    if (isLip) return tmp.copy(underCol).clone();
    const z = Math.abs(profile[zi][0]);
    if (z < 0.45) return tmp.copy(ridgeCol).clone();
    // Clean thatch: a smooth ridge→eave gradient with a whisper of jitter —
    // the old alternating per-segment bands read as messy strands/stripes.
    const tone = 1 - z / halfSpan; // 0 at ridge, 1 at eave
    tmp.copy(ridgeCol).lerp(bandA, tone * 0.55).lerp(bandB, tone * tone * 0.45);
    const j = 0.97 + rnd() * 0.05;
    tmp.multiplyScalar(j);
    void xi;
    return tmp.clone();
  };

  for (let zi = 0; zi < profile.length - 1; zi++) {
    for (let xi = 0; xi < xs.length - 1; xi++) {
      const A = pt(xi, profile[zi]);
      const B = pt(xi + 1, profile[zi]);
      const C = pt(xi + 1, profile[zi + 1]);
      const D = pt(xi, profile[zi + 1]);
      const tris: [number, number, number][][] = [
        [A, D, C],
        [A, C, B],
      ];
      const cols = [colAt(zi, xi), colAt(zi, xi + 1), colAt(zi + 1, xi + 1), colAt(zi + 1, xi)];
      const order = [0, 3, 2, 0, 2, 1];
      for (const idx of order) {
        const v = tris.flat()[idx];
        positions.push(v[0], v[1], v[2]);
        const cc = cols[idx];
        colors.push(cc.r, cc.g, cc.b);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.computeVertexNormals();
  return geo;
}

function hutParts(): { wood: THREE.BufferGeometry[]; windows: THREE.BufferGeometry[] } {
  const wood: THREE.BufferGeometry[] = [];
  const windows: THREE.BufferGeometry[] = [];
  const W = '#9a7350'; // warm weathered wood (light brown)
  const WD = '#6e5238'; // darker beams / grooves
  const paper = '#ffca7a'; // warm lit paper
  const midY = WALL_BOT + HUT.wallH / 2;

  // Dirt apron + stone base (~0.3 high).
  wood.push(paint(new THREE.BoxGeometry(7.6, 0.16, 6.6).translate(0, 0.02, 0), '#7d6a52'));
  wood.push(paint(new THREE.BoxGeometry(5.5, 0.34, 4.5).translate(0, 0.27, 0), '#8b8478'));
  wood.push(paint(new THREE.BoxGeometry(5.3, 0.12, 4.3).translate(0, 0.5, 0), WD));
  // Walls.
  wood.push(paint(new THREE.BoxGeometry(HUT.w, HUT.wallH, HUT.d).translate(0, midY, 0), W));
  // Vertical plank grooves (geometry lines on all four faces).
  for (const sz of [-1, 1]) {
    for (let x = -2.25; x <= 2.26; x += 0.5) {
      wood.push(paint(new THREE.BoxGeometry(0.07, HUT.wallH - 0.1, 0.05).translate(x, midY, sz * 2.02), WD));
    }
  }
  for (const sx of [-1, 1]) {
    for (let z = -1.75; z <= 1.76; z += 0.5) {
      wood.push(paint(new THREE.BoxGeometry(0.05, HUT.wallH - 0.1, 0.07).translate(sx * 2.52, midY, z), WD));
    }
  }
  // Beams + corner posts.
  wood.push(paint(new THREE.BoxGeometry(5.16, 0.18, 4.16).translate(0, WALL_BOT + 0.1, 0), WD));
  wood.push(paint(new THREE.BoxGeometry(5.16, 0.18, 4.16).translate(0, WALL_TOP - 0.1, 0), WD));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      wood.push(paint(new THREE.BoxGeometry(0.24, HUT.wallH + 0.1, 0.24).translate(sx * 2.42, midY, sz * 1.92), WD));

  // Sliding door on the front (+Z): dark opening, frame, panel slid right.
  const doorX = 0.55;
  wood.push(paint(new THREE.BoxGeometry(1.1, 2.1, 0.06).translate(doorX - 0.35, WALL_BOT + 1.05, 2.01), '#241a12'));
  wood.push(paint(new THREE.BoxGeometry(0.16, 2.3, 0.12).translate(doorX - 0.95, WALL_BOT + 1.15, 2.06), WD));
  wood.push(paint(new THREE.BoxGeometry(0.16, 2.3, 0.12).translate(doorX + 0.35, WALL_BOT + 1.15, 2.06), WD));
  wood.push(paint(new THREE.BoxGeometry(1.7, 0.16, 0.12).translate(doorX - 0.3, WALL_BOT + 2.28, 2.06), WD));
  wood.push(paint(new THREE.BoxGeometry(1.0, 2.05, 0.07).translate(doorX + 0.28, WALL_BOT + 1.05, 2.1), '#7d5c3e'));
  for (const gx of [-0.25, 0.05, 0.35])
    wood.push(paint(new THREE.BoxGeometry(0.05, 1.9, 0.04).translate(doorX + 0.28 + gx, WALL_BOT + 1.05, 2.15), WD));
  // Step + porch plank.
  wood.push(paint(new THREE.BoxGeometry(1.6, 0.2, 0.8).translate(doorX, 0.44, 2.55), '#8b8478'));
  wood.push(paint(new THREE.BoxGeometry(1.7, 0.07, 0.95).translate(doorX, 0.58, 2.5), WD));

  // Porch: two posts + slanted thatch slab over the front.
  for (const sx of [-1, 1])
    wood.push(paint(new THREE.BoxGeometry(0.16, 2.35, 0.16).translate(sx * 1.55, 1.55, 3.3), WD));
  const porch = new THREE.BoxGeometry(3.6, 0.09, 1.7).rotateX(0.38).translate(0, WALL_BOT + 2.55, 2.85);
  wood.push(paint(porch, '#77603d'));

  // Windows: paper panes (separate glowing merge) + wood lattice.
  const winF = (x: number, y: number, z: number, ry: number, w: number, h: number) => {
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    const frame = new THREE.BoxGeometry(w + 0.18, h + 0.18, 0.1);
    frame.applyMatrix4(m4);
    wood.push(paint(frame, WD));
    const pane = new THREE.BoxGeometry(w, h, 0.05);
    pane.applyMatrix4(m4);
    windows.push(paint(pane, paper));
    const barV = new THREE.BoxGeometry(0.05, h, 0.04).translate(0, 0, 0.05);
    barV.applyMatrix4(m4);
    wood.push(paint(barV, WD));
    const barH = new THREE.BoxGeometry(w, 0.05, 0.04).translate(0, 0, 0.05);
    barH.applyMatrix4(m4);
    wood.push(paint(barH, WD));
  };
  winF(-1.55, WALL_BOT + 1.95, 2.0, 0, 0.85, 0.75); // front window
  winF(2.5, WALL_BOT + 1.95, -0.5, Math.PI / 2, 0.7, 0.65); // side window

  // Curved thatch roof + ridge beam + gable triangles.
  wood.push(thatchRoofGeometry());
  const ridge = new THREE.CylinderGeometry(0.09, 0.09, 6.9, 6).rotateZ(Math.PI / 2).translate(0, WALL_TOP + 1.97, 0);
  wood.push(paint(ridge, '#54402c'));
  for (const sx of [-1, 1]) {
    const gable = new THREE.BufferGeometry();
    const gx = sx * (HUT.w / 2 - 0.02);
    const verts = new Float32Array([
      gx, WALL_TOP - 0.05, -HUT.d / 2 + 0.05,
      gx, WALL_TOP - 0.05, HUT.d / 2 - 0.05,
      gx, WALL_TOP + 1.72, 0,
    ]);
    gable.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    gable.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    gable.computeVertexNormals();
    wood.push(paint(gable, '#8a6a48'));
  }

  // Low fence across the front yard with a gap at the door path.
  const fenceRun = (x0: number, x1: number) => {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    for (const fy of [0.62, 0.9]) {
      wood.push(paint(new THREE.BoxGeometry(len, 0.09, 0.05).translate(cx, fy, 3.75), '#7d5c3e'));
    }
    const n = Math.max(2, Math.round(len / 1.25));
    for (let i = 0; i <= n; i++) {
      wood.push(paint(new THREE.BoxGeometry(0.12, 1.0, 0.12).translate(x0 + (len * i) / n, 0.5, 3.75), WD));
    }
  };
  fenceRun(-3.6, -0.9);
  fenceRun(1.2, 3.6);

  return { wood, windows };
}

/* ---------------- build ---------------- */

export function buildProps(
  heights: Heightfield,
  scene: THREE.Scene,
): { obstacles: CircleObstacle[] } {
  const obstacles: CircleObstacle[] = [];
  const rnd = mulberry32(CONFIG.world.seed * 31 + 7);
  const half = CONFIG.world.size / 2 - 60;
  // DoubleSide: thin thatch/gable shells must never vanish from above (they did in the wild).
  const flatMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.5,
  });
  injectHeightFog(flatMat);

  interface Spot {
    x: number;
    z: number;
    y: number;
    yaw: number;
    s: number;
  }
  const treeSpots: Record<'pineA' | 'pineB' | 'leafA' | 'leafB' | 'pineM' | 'leafM' | 'pineS' | 'leafS', Spot[]> = {
    pineA: [],
    pineB: [],
    leafA: [],
    leafB: [],
    pineM: [],
    leafM: [],
    pineS: [],
    leafS: [],
  };
  const shrubSpots: Spot[] = [];
  const berrySpots: Spot[] = [];
  const rockSpots: Spot[] = [];
  const spawnClear = 58;

  const validTreeGround = (x: number, z: number, y: number) => {
    if (y < 1.1 || y >= CONFIG.props.treeLineH) return false; // stops at the rock line
    if (heights.slopeAt(x, z) > 0.5) return false;
    if (Math.hypot(x - CONFIG.spawn.x, z - CONFIG.spawn.z) < spawnClear) return false;
    return true;
  };
  const pushTree = (x: number, z: number) => {
    const y = heights.heightAt(x, z);
    const moist = heights.moistureAt(x, z);
    const s = 0.78 + rnd() * 0.65;
    // Three LOD bands by distance from the valley centre (outer chunks use
    // player-distance bands — see chunks.ts).
    const distC = Math.hypot(x, z);
    const band = distC < CONFIG.chunks.treeNearDistance ? 0 : distC < CONFIG.chunks.treeMidDistance ? 1 : 2;
    const pine = y >= CONFIG.props.coniferMinH || (y > 12 && moist > 0.66);
    const key = pine
      ? band === 2
        ? 'pineS'
        : band === 1
          ? 'pineM'
          : rnd() < 0.45
            ? 'pineB'
            : 'pineA'
      : band === 2
        ? 'leafS'
        : band === 1
          ? 'leafM'
          : rnd() < 0.45
            ? 'leafB'
            : 'leafA';
    treeSpots[key].push({ x, z, y, yaw: rnd() * Math.PI * 2, s });
  };

  // Stands seeded by zone (slope forest / valley+stream) + lone trees.
  let treeCount = 0;
  let guard = 0;
  while (treeCount < CONFIG.props.trees && guard++ < CONFIG.props.trees * 40) {
    const mode = rnd();
    if (mode < 0.78) {
      // Stand centre: slope forest (40%) or valley/stream grove (38%).
      const slopeStand = mode < 0.4;
      let cx = 0;
      let cz = 0;
      let found = false;
      for (let k = 0; k < 24 && !found; k++) {
        const x = (rnd() * 2 - 1) * half;
        const z = (rnd() * 2 - 1) * half;
        const y = heights.heightAt(x, z);
        if (!validTreeGround(x, z, y)) continue;
        if (slopeStand) {
          if (y < CONFIG.props.coniferMinH * 0.7 || heights.moistureAt(x, z) < 0.42) continue;
        } else {
          if (y >= CONFIG.props.coniferMinH) continue;
          if (distToStream(x, z) > 70 && heights.moistureAt(x, z) < 0.5) continue;
        }
        cx = x;
        cz = z;
        found = true;
      }
      if (!found) continue;
      const a = rnd() * Math.PI * 2;
      const r = Math.pow(rnd(), 0.7) * 13;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (!validTreeGround(x, z, heights.heightAt(x, z))) continue;
      pushTree(x, z);
      treeCount++;
    } else {
      // Lone tree: sparse singles on open ground.
      const x = (rnd() * 2 - 1) * half;
      const z = (rnd() * 2 - 1) * half;
      const y = heights.heightAt(x, z);
      if (!validTreeGround(x, z, y)) continue;
      const moist = heights.moistureAt(x, z);
      if (rnd() > clamp((moist - 0.35) * 2.0, 0.04, 1)) continue;
      pushTree(x, z);
      treeCount++;
    }
  }

  // Shrubs at the mountain base; berry bushes near the valley floor / stream.
  let sGuard = 0;
  while (shrubSpots.length < CONFIG.props.shrubs && sGuard++ < CONFIG.props.shrubs * 24) {
    const x = (rnd() * 2 - 1) * half;
    const z = (rnd() * 2 - 1) * half;
    const y = heights.heightAt(x, z);
    if (y < 3 || y > 52) continue;
    if (heights.slopeAt(x, z) > 0.5) continue;
    if (heights.moistureAt(x, z) < 0.32) continue;
    shrubSpots.push({ x, z, y: y - 0.08, yaw: rnd() * Math.PI * 2, s: 0.8 + rnd() * 1.1 });
  }
  sGuard = 0;
  while (berrySpots.length < CONFIG.props.berryShrubs && sGuard++ < CONFIG.props.berryShrubs * 40) {
    const x = (rnd() * 2 - 1) * half;
    const z = (rnd() * 2 - 1) * half;
    const y = heights.heightAt(x, z);
    if (y < 1.2 || y > 26) continue;
    if (heights.slopeAt(x, z) > 0.4) continue;
    if (heights.moistureAt(x, z) < 0.45) continue;
    if (distToStream(x, z) > 45 && rnd() > 0.3) continue;
    berrySpots.push({ x, z, y: y - 0.08, yaw: rnd() * Math.PI * 2, s: 0.8 + rnd() * 0.9 });
  }

  // Rocks: general clusters + steep-slope outcrops, 2–3 per cluster.
  const addRockCluster = (cx: number, cz: number, steep: boolean) => {
    const n = 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < n; k++) {
      const ox = cx + (rnd() - 0.5) * 2.8;
      const oz = cz + (rnd() - 0.5) * 2.8;
      let s = 0.45 + rnd() * 1.5;
      if (steep) s = 0.8 + rnd() * 1.9;
      else if (k === 0 && rnd() < 0.16) s = 2.3 + rnd() * 1.9;
      const gy = heights.heightAt(ox, oz);
      rockSpots.push({ x: ox, z: oz, y: gy - s * (steep ? 0.45 : 0.3), yaw: rnd() * Math.PI * 2, s });
      if (s > 2.2) obstacles.push({ x: ox, z: oz, r: s * 0.9 });
    }
  };
  guard = 0;
  while (rockSpots.length < CONFIG.props.rocks && guard++ < CONFIG.props.rocks * 24) {
    const steep = rnd() < 0.42;
    const x = (rnd() * 2 - 1) * half;
    const z = (rnd() * 2 - 1) * half;
    const y = heights.heightAt(x, z);
    if (y < -1.5 || y > 70) continue;
    if (Math.hypot(x - CONFIG.spawn.x, z - CONFIG.spawn.z) < spawnClear) continue;
    const sl = heights.slopeAt(x, z);
    if (steep && sl < 0.4) continue;
    if (!steep && sl > 0.6) continue;
    addRockCluster(x, z, steep);
  }

  const tint = new THREE.Color();
  const scatter = (geo: THREE.BufferGeometry, spots: Spot[], sink: number, tilt: boolean, tinted: boolean) => {
    if (!spots.length) return;
    const im = new THREE.InstancedMesh(geo, flatMat, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    spots.forEach((sp, i) => {
      e.set(tilt ? (rnd() - 0.5) * 0.07 : 0, sp.yaw, tilt ? (rnd() - 0.5) * 0.07 : 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(sp.x, sp.y - sink, sp.z), q, new THREE.Vector3(sp.s, sp.s, sp.s));
      im.setMatrixAt(i, m);
      if (tinted) {
        tint.setHSL(0.26 + (rnd() - 0.5) * 0.05, rnd() * 0.18, 0.52 + (rnd() - 0.5) * 0.18);
        tint.lerp(new THREE.Color('#ffffff'), 0.45);
        im.setColorAt(i, tint);
      }
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    scene.add(im);
  };

  scatter(pineTreeA(), treeSpots.pineA, 0.15, true, true);
  scatter(pineTreeB(), treeSpots.pineB, 0.15, true, true);
  scatter(broadleafA(), treeSpots.leafA, 0.15, true, true);
  scatter(broadleafB(), treeSpots.leafB, 0.15, true, true);
  scatter(pineTreeMid(), treeSpots.pineM, 0.15, false, true);
  scatter(broadleafMid(), treeSpots.leafM, 0.15, false, true);
  scatter(pineSimple(), treeSpots.pineS, 0.15, false, true);
  scatter(leafSimple(), treeSpots.leafS, 0.15, false, true);
  scatter(bushGeometry(false), shrubSpots, 0.05, false, true);
  scatter(bushGeometry(true), berrySpots, 0.05, false, true);
  scatter(rockGeometry(), rockSpots, 0.05, false, true);

  // ---- huts: clusters of 2–4 facing the path, grounded, merged ----
  const hutSpots: [number, number][] = [
    // village cluster (≥15 m from spawn)
    [-17, 57],
    [18, 60],
    [-19, 91],
    [17, 94],
    // forest-edge cluster
    [-214, 22],
    [-196, 38],
    [-207, 45],
    // coastal cluster
    [246, 200],
    [264, 217],
  ];
  const parts = hutParts();
  const allWood: THREE.BufferGeometry[] = [];
  const allWindows: THREE.BufferGeometry[] = [];
  const hutMatrix = new THREE.Matrix4();
  const hutQuat = new THREE.Quaternion();
  const hutEuler = new THREE.Euler();
  const np = { x: 0, z: 0 };
  for (const [hx, hz] of hutSpots) {
    nearestPathPoint(hx, hz, np);
    const yaw = Math.atan2(np.x - hx, np.z - hz); // door (+Z local) faces the path
    // Grounded: lowest sampled apron corner.
    let minY = heights.heightAt(hx, hz);
    for (const [cx, cz] of [[-3.8, -3.3], [3.8, -3.3], [-3.8, 3.3], [3.8, 3.3]] as const) {
      const wx = hx + cx * Math.cos(yaw) + cz * Math.sin(yaw);
      const wz = hz - cx * Math.sin(yaw) + cz * Math.cos(yaw);
      minY = Math.min(minY, heights.heightAt(wx, wz));
    }
    hutEuler.set(0, yaw, 0);
    hutQuat.setFromEuler(hutEuler);
    hutMatrix.compose(new THREE.Vector3(hx, minY - 0.1, hz), hutQuat, new THREE.Vector3(1, 1, 1));
    for (const part of parts.wood) {
      const placed = part.clone();
      placed.applyMatrix4(hutMatrix);
      allWood.push(placed);
    }
    for (const part of parts.windows) {
      const placed = part.clone();
      placed.applyMatrix4(hutMatrix);
      allWindows.push(placed);
    }
    obstacles.push({ x: hx, z: hz, r: 4.0 });
  }
  const huts = new THREE.Mesh(merge(allWood), flatMat);
  huts.castShadow = true;
  huts.receiveShadow = true;
  scene.add(huts);

  // Warm paper windows glow softly at all times of day (basic material).
  const winMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const winMesh = new THREE.Mesh(merge(allWindows), winMat);
  scene.add(winMesh);

  return { obstacles };
}

/** Pushes an actor out of circular obstacles (huts / boulders). */
export function resolveObstacles(
  pos: THREE.Vector3,
  radius: number,
  obstacles: CircleObstacle[],
): void {
  for (const o of obstacles) {
    const dx = pos.x - o.x;
    const dz = pos.z - o.z;
    const rr = o.r + radius;
    const d2 = dx * dx + dz * dz;
    if (d2 < rr * rr && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      pos.x = o.x + (dx / d) * rr;
      pos.z = o.z + (dz / d) * rr;
    }
  }
}
