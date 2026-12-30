import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CONFIG, clamp } from '../config';
import type { Heightfield } from './heightfield';
import { injectHeightFog } from './heightfog';

/*
 * Low-poly placeholder props, instanced/merged for performance:
 *   - two tree types (layered pine / broadleaf) via InstancedMesh, per-instance
 *     colour tint + slight tilt so no two look identical
 *   - rocks in clusters of 2–3 via one InstancedMesh
 *   - wooden huts grounded on their lowest corner with a stone footing and a
 *     dirt apron (no hard floating edge), all merged into ONE draw call
 * Everything sits on the heightfield grid. All prop materials use the
 * height-attenuated fog (see heightfog.ts).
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

function pineTree(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.14, 0.24, 2.6, 6).translate(0, 1.3, 0), '#5d4230'));
  const greens = ['#2f5a38', '#35663f', '#2a5233', '#3a6e45'];
  const tiers: [number, number, number][] = [
    [2.0, 2.7, 2.7],
    [1.55, 2.3, 4.3],
    [1.05, 2.0, 5.8],
    [0.55, 1.4, 7.1],
  ];
  tiers.forEach(([r, h, y], i) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, 8).translate(0, y, 0), greens[i % greens.length]));
  });
  return merge(parts);
}

function broadleafTree(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.16, 0.28, 3.0, 6).translate(0, 1.5, 0), '#6b4a34'));
  // A couple of stub branches reaching into the canopy.
  const br1 = new THREE.CylinderGeometry(0.05, 0.09, 1.5, 5).rotateZ(0.7).translate(0.5, 2.9, 0.1);
  const br2 = new THREE.CylinderGeometry(0.05, 0.09, 1.3, 5).rotateZ(-0.6).rotateY(1.2).translate(-0.35, 3.1, -0.3);
  parts.push(paint(br1, '#6b4a34'));
  parts.push(paint(br2, '#6b4a34'));
  const blobs: [number, number, number, number][] = [
    [0, 4.1, 0, 1.8],
    [0.95, 3.4, 0.3, 1.2],
    [-0.9, 3.5, -0.25, 1.1],
    [0.15, 5.0, -0.3, 1.15],
    [-0.4, 3.2, 0.7, 0.95],
  ];
  const greens = ['#5d8340', '#6c9248', '#52753a', '#7ba053', '#658a44'];
  blobs.forEach(([x, y, z, r], i) => {
    parts.push(paint(new THREE.IcosahedronGeometry(r, 1).translate(x, y, z), greens[i % greens.length]));
  });
  return merge(parts);
}

function rockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  // Jitter vertices once so rocks don't all look identical.
  const pos = g.attributes.position;
  const rnd = mulberry32(77);
  for (let i = 0; i < pos.count; i++) {
    const s = 0.78 + rnd() * 0.45;
    pos.setXYZ(i, pos.getX(i) * s, pos.getY(i) * s * 0.82, pos.getZ(i) * s);
  }
  g.computeVertexNormals();
  return paint(g, '#8b8478');
}

/** Local-space hut parts (origin at ground centre). Grounded look comes from
 *  the stone footing + wide dirt apron at the base — see buildProps. */
function hutParts(): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const wood = '#7a5a44';
  const woodDark = '#5d4230';
  const thatch = '#6a5638';
  const stone = '#8b8478';
  const dirt = '#7d6a52';
  // Dirt apron (widest, lowest — melts the hut into the ground) + stone footing.
  parts.push(paint(new THREE.BoxGeometry(9.2, 0.22, 8.0).translate(0, 0.02, 0), dirt));
  parts.push(paint(new THREE.BoxGeometry(7.1, 0.62, 5.9).translate(0, 0.3, 0), stone));
  // Walls + floor slab.
  parts.push(paint(new THREE.BoxGeometry(6.4, 3.1, 5.2).translate(0, 1.95, 0), wood));
  parts.push(paint(new THREE.BoxGeometry(7.2, 0.3, 6).translate(0, 0.55, 0), woodDark));
  // Corner posts.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      parts.push(paint(new THREE.BoxGeometry(0.34, 3.3, 0.34).translate(sx * 3.05, 2.05, sz * 2.45), woodDark));
  // Gabled thatch roof: two slabs leaning together + ridge beam.
  const roofL = new THREE.BoxGeometry(4.1, 0.16, 6.1).rotateZ(0.62).translate(-1.72, 4.25, 0);
  const roofR = new THREE.BoxGeometry(4.1, 0.16, 6.1).rotateZ(-0.62).translate(1.72, 4.25, 0);
  parts.push(paint(roofL, thatch));
  parts.push(paint(roofR, thatch));
  parts.push(paint(new THREE.CylinderGeometry(0.11, 0.11, 6.3, 6).rotateX(Math.PI / 2).translate(0, 5.25, 0), woodDark));
  // Gable triangles (front/back).
  for (const sz of [-1, 1]) {
    const tri = new THREE.CylinderGeometry(0.01, 2.6, 1.9, 3, 1).rotateY(Math.PI / 2).rotateX(Math.PI).translate(0, 4.15, sz * 2.55);
    parts.push(paint(tri, woodDark));
  }
  // Door opening (dark inset) + porch step.
  parts.push(paint(new THREE.BoxGeometry(1.1, 2.1, 0.12).translate(0.8, 1.95, 2.62), '#2c2018'));
  parts.push(paint(new THREE.BoxGeometry(1.7, 0.3, 1.0).translate(0.8, 0.72, 3.15), woodDark));
  // Paper window (warm lit rectangle reads nicely at dusk).
  parts.push(paint(new THREE.BoxGeometry(1.2, 0.9, 0.1).translate(-1.7, 2.2, 2.62), '#e8d9b0'));
  return parts;
}

export function buildProps(
  heights: Heightfield,
  scene: THREE.Scene,
): { obstacles: CircleObstacle[] } {
  const obstacles: CircleObstacle[] = [];
  const rnd = mulberry32(CONFIG.world.seed * 31 + 7);
  const half = CONFIG.world.size / 2 - 60;
  const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, flatShading: true });
  injectHeightFog(flatMat);

  // ---- placement sampling ----
  interface Spot {
    x: number;
    z: number;
    y: number;
    yaw: number;
    s: number;
  }
  const pines: Spot[] = [];
  const leaves: Spot[] = [];
  const rocks: Spot[] = [];
  const spawnClear = 58; // keep the village plateau readable

  const trySpot = (minH: number, maxH: number, maxSlope: number): Spot | null => {
    const x = (rnd() * 2 - 1) * half;
    const z = (rnd() * 2 - 1) * half;
    const y = heights.heightAt(x, z);
    if (y < minH || y > maxH) return null;
    if (heights.slopeAt(x, z) > maxSlope) return null;
    if (Math.hypot(x - CONFIG.spawn.x, z - CONFIG.spawn.z) < spawnClear) return null;
    return { x, z, y, yaw: rnd() * Math.PI * 2, s: 0.8 + rnd() * 0.55 };
  };

  let guard = 0;
  while ((pines.length + leaves.length < CONFIG.props.trees) && guard++ < CONFIG.props.trees * 30) {
    const spot = trySpot(1.1, 36, 0.42);
    if (!spot) continue;
    const moist = heights.moistureAt(spot.x, spot.z);
    // Forest where wet; sparse lone trees on grassland; pines take the high ground.
    const forestP = clamp((moist - 0.38) * 2.2, 0.02, 1);
    if (rnd() > forestP) continue;
    spot.s *= 0.85 + rnd() * 0.6;
    if (spot.y > 15 || moist > 0.66) pines.push(spot);
    else leaves.push(spot);
  }

  // Rocks in clusters of 2–3 with varied sizes (one InstancedMesh overall).
  guard = 0;
  while (rocks.length < CONFIG.props.rocks && guard++ < CONFIG.props.rocks * 12) {
    const c = trySpot(-1.5, 70, 1);
    if (!c) continue;
    const n = 2 + Math.floor(rnd() * 2); // 2–3 rocks per cluster
    for (let k = 0; k < n; k++) {
      const ox = c.x + (rnd() - 0.5) * 2.8;
      const oz = c.z + (rnd() - 0.5) * 2.8;
      let s = 0.45 + rnd() * 1.5;
      if (k === 0 && rnd() < 0.16) s = 2.3 + rnd() * 1.9; // occasional boulder
      const gy = heights.heightAt(ox, oz);
      rocks.push({ x: ox, z: oz, y: gy - s * 0.3, yaw: rnd() * Math.PI * 2, s });
      if (s > 2.2) obstacles.push({ x: ox, z: oz, r: s * 0.9 });
    }
  }

  const tint = new THREE.Color();
  const scatter = (geo: THREE.BufferGeometry, spots: Spot[], sink: number, tinted: boolean) => {
    if (!spots.length) return;
    const im = new THREE.InstancedMesh(geo, flatMat, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    spots.forEach((sp, i) => {
      // Tiny tilt for trees so the canopy line isn't mechanical.
      e.set(tinted ? (rnd() - 0.5) * 0.07 : 0, sp.yaw, tinted ? (rnd() - 0.5) * 0.07 : 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(sp.x, sp.y - sink, sp.z), q, new THREE.Vector3(sp.s, sp.s, sp.s));
      im.setMatrixAt(i, m);
      if (tinted) {
        // Per-instance foliage tint: slight hue + value jitter around white.
        tint.setHSL(0.26 + (rnd() - 0.5) * 0.05, rnd() * 0.18, 0.52 + (rnd() - 0.5) * 0.18);
        tint.lerp(new THREE.Color('#ffffff'), 0.45); // keep vertex colours dominant
        im.setColorAt(i, tint);
      }
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = true;
    im.receiveShadow = true;
    scene.add(im);
  };

  scatter(pineTree(), pines, 0.15, true);
  scatter(broadleafTree(), leaves, 0.15, true);
  scatter(rockGeometry(), rocks, 0.05, false);

  // ---- huts: grounded on the lowest footprint corner, merged to ONE draw ----
  const hutSpots: [number, number, number][] = [
    // [x, z, yawOffset] around the village plateau
    [-14, 62, 0.4],
    [15, 66, -0.5],
    [-9, 92, 2.8],
    [13, 95, 3.4],
    [0, 112, Math.PI],
    // wild huts: forest edge west, coast south-east
    [-210, 30, 1.1],
    [260, 210, -0.8],
  ];
  const parts = hutParts();
  const allHutGeos: THREE.BufferGeometry[] = [];
  const hutMatrix = new THREE.Matrix4();
  const hutQuat = new THREE.Quaternion();
  const hutEuler = new THREE.Euler();
  for (const [hx, hz, yawOff] of hutSpots) {
    // Grounded: sample the footprint corners (rotated by hut yaw) and sit the
    // hut on the LOWEST one, so the apron/footing always meets the ground.
    let minY = heights.heightAt(hx, hz);
    for (const [cx, cz] of [[-3.6, -2.8], [3.6, -2.8], [-3.6, 2.8], [3.6, 2.8]] as const) {
      const wx = hx + cx * Math.cos(yawOff) + cz * Math.sin(yawOff);
      const wz = hz - cx * Math.sin(yawOff) + cz * Math.cos(yawOff);
      minY = Math.min(minY, heights.heightAt(wx, wz));
    }
    hutEuler.set(0, yawOff, 0);
    hutQuat.setFromEuler(hutEuler);
    hutMatrix.compose(new THREE.Vector3(hx, minY - 0.12, hz), hutQuat, new THREE.Vector3(1, 1, 1));
    for (const part of parts) {
      const placed = part.clone();
      placed.applyMatrix4(hutMatrix);
      allHutGeos.push(placed);
    }
    obstacles.push({ x: hx, z: hz, r: 4.6 });
  }
  const huts = new THREE.Mesh(merge(allHutGeos), flatMat);
  huts.castShadow = true;
  huts.receiveShadow = true;
  scene.add(huts);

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
