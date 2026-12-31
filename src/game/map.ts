import * as THREE from 'three';
import { ARENA_HALF } from './config';
import { earthTexture, pavingTexture, plasterTexture, tileTexture, woodTexture } from './textures';

/*
 * The shrine courtyard — ONE fixed compact map (~56×56 m). Everything is
 * primitives + procedural textures. No streaming, no heightfield: ground is
 * flat y=0 except the shrine platform (0.55 m) reached by front steps,
 * resolved by groundHeight().
 */

export interface Box { minX: number; maxX: number; minZ: number; maxZ: number; topY: number }
export interface Circle { x: number; z: number; r: number }
export interface Gate { x: number; z: number; insideX: number; insideZ: number }

export const PLATFORM = { minX: -7, maxX: 7, minZ: -24, maxZ: -13, h: 0.55 };
export const STEPS = { minX: -2.5, maxX: 2.5, minZ: -13, maxZ: -10 };

export function groundHeight(x: number, z: number): number {
  if (x >= PLATFORM.minX && x <= PLATFORM.maxX && z >= PLATFORM.minZ && z <= PLATFORM.maxZ) return PLATFORM.h;
  if (x >= STEPS.minX && x <= STEPS.maxX && z > STEPS.minZ && z < STEPS.maxZ) {
    // smooth ramp over the three visual steps (walkable, no snagging)
    const t = (z - STEPS.minZ) / (STEPS.maxZ - STEPS.minZ); // 0 at platform edge, 1 at courtyard
    return PLATFORM.h * (1 - t);
  }
  return 0;
}

export const PLAYER_SPAWN = { x: 0, z: 18 };
export const BUY_POINT = { x: 0, z: -8.6 };
export const GATES: Gate[] = [
  { x: -34, z: 0, insideX: -24, insideZ: 0 }, // west gate (outside -> inside waypoint)
  { x: 34, z: 0, insideX: 24, insideZ: 0 }, // east gate
];

/** Push a circle (x,z,r) out of all AABBs + circles; clamp to arena if inside=true. */
export function collideCircle(
  pos: { x: number; z: number },
  r: number,
  boxes: Box[],
  circles: Circle[],
  clampArena: boolean,
): void {
  for (let iter = 0; iter < 2; iter++) {
    for (const b of boxes) {
      const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
      const dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      if (d2 > 1e-9) {
        const d = Math.sqrt(d2);
        pos.x = cx + (dx / d) * r;
        pos.z = cz + (dz / d) * r;
      } else {
        // centre inside the box: push out along the shallowest face
        const pl = pos.x - b.minX, pr = b.maxX - pos.x, pt = pos.z - b.minZ, pb = b.maxZ - pos.z;
        const m = Math.min(pl, pr, pt, pb);
        if (m === pl) pos.x = b.minX - r;
        else if (m === pr) pos.x = b.maxX + r;
        else if (m === pt) pos.z = b.minZ - r;
        else pos.z = b.maxZ + r;
      }
    }
    for (const c of circles) {
      const dx = pos.x - c.x, dz = pos.z - c.z;
      const min = r + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= min * min || d2 < 1e-9) continue;
      const d = Math.sqrt(d2);
      pos.x = c.x + (dx / d) * min;
      pos.z = c.z + (dz / d) * min;
    }
    if (clampArena) {
      const lim = ARENA_HALF - 0.6 - r;
      pos.x = Math.max(-lim, Math.min(lim, pos.x));
      pos.z = Math.max(-lim, Math.min(lim, pos.z));
    }
  }
}

export interface ArenaData {
  boxes: Box[];
  circles: Circle[];
  gates: Gate[];
  testWalls: Box[]; // for shot raycasts (walls/pillars as boxes incl. height)
  bell: THREE.Mesh; // shrine bell (shake feedback when struck)
  lanternLights: THREE.PointLight[];
}

function std(color: string, opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, ...opts });
}

export function buildArena(scene: THREE.Scene): ArenaData {
  const boxes: Box[] = [];
  const circles: Circle[] = [];
  const walls: Box[] = [];

  const paveTex = pavingTexture();
  const earthTex = earthTexture();
  const plasterTex = plasterTexture();
  const woodTex = woodTexture();
  const tileTex = tileTexture();

  const paveMat = new THREE.MeshStandardMaterial({ ...(paveTex ? { map: paveTex } : {}), color: '#8b8478', roughness: 0.95 });
  if (paveTex) paveTex.repeat.set(14, 14);
  const earthMat = new THREE.MeshStandardMaterial({ ...(earthTex ? { map: earthTex } : {}), color: '#77644a', roughness: 1 });
  if (earthTex) earthTex.repeat.set(30, 30);
  const plasterMat = new THREE.MeshStandardMaterial({ ...(plasterTex ? { map: plasterTex } : {}), color: '#d8c5a2', roughness: 0.94 });
  const woodMat = new THREE.MeshStandardMaterial({ ...(woodTex ? { map: woodTex } : {}), color: '#8a6a4c', roughness: 0.9 });
  const darkWoodMat = std('#3d2c1e', { ...(woodTex ? { map: woodTex } : {}) });
  const tileMat = new THREE.MeshStandardMaterial({ ...(tileTex ? { map: tileTex } : {}), color: '#7a7268', roughness: 0.85 });
  const stoneMat = std('#7a756a', { roughness: 0.97 });
  const stoneDarkMat = std('#5d5950', { roughness: 0.97 });
  const vermilionMat = std('#a83c26', { roughness: 0.7 });
  const goldMat = std('#c9973f', { roughness: 0.35, metalness: 0.75 });
  const pineMat = std('#2c4526', { roughness: 1 });
  const bambooMat = std('#5d7d3a', { roughness: 0.9 });
  const roadMat = std('#8b8478', { roughness: 0.97 });

  const add = (mesh: THREE.Mesh, parent: THREE.Object3D = scene) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    return add(m, parent);
  };
  const cyl = (rt: number, rb: number, h: number, seg: number, mat: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    m.position.set(x, y, z);
    return add(m, parent);
  };

  /* ---- ground ---- */
  const court = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF * 2 + 1.6, ARENA_HALF * 2 + 1.6), paveMat);
  court.rotation.x = -Math.PI / 2;
  court.receiveShadow = true;
  scene.add(court);

  const outer = new THREE.Mesh(new THREE.PlaneGeometry(320, 320), earthMat);
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.05;
  outer.receiveShadow = true;
  scene.add(outer);

  // central stone path (south entrance -> shrine steps)
  const path = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 30), roadMat);
  path.rotation.x = -Math.PI / 2;
  path.position.set(0, 0.02, 5);
  path.receiveShadow = true;
  scene.add(path);

  /* ---- perimeter walls with gate gaps (E/W bot gates, S decor opening) ---- */
  const H = ARENA_HALF, WT = 0.8, WH = 3.4;
  const wallRun = (cx: number, cz: number, w: number, d: number, rotY = 0) => {
    box(w, WH, d, plasterMat, cx, WH / 2, cz).rotation.y = rotY;
    // tile coping
    box(w + 0.15, 0.22, d + 0.15, tileMat, cx, WH + 0.1, cz).rotation.y = rotY;
    const b: Box = {
      minX: cx - (rotY ? d : w) / 2, maxX: cx + (rotY ? d : w) / 2,
      minZ: cz - (rotY ? w : d) / 2, maxZ: cz + (rotY ? w : d) / 2,
      topY: WH,
    };
    boxes.push(b);
    walls.push(b);
  };
  // north wall (behind shrine)
  wallRun(0, -H, H * 2 + WT, WT);
  // south wall: two runs with centre gap 5 m
  wallRun(-(H + 2.5) / 2 - 1.25 + 0, H, H - 2.5, WT);
  wallRun((H + 2.5) / 2 + 1.25, H, H - 2.5, WT);
  // west wall: gap z in [-2.2, 2.2] (thin in x, long in z — no rotation)
  wallRun(-H, -(H + 2.2) / 2, WT, H - 2.2);
  wallRun(-H, (H + 2.2) / 2, WT, H - 2.2);
  // east wall: gap z in [-2.2, 2.2]
  wallRun(H, -(H + 2.2) / 2, WT, H - 2.2);
  wallRun(H, (H + 2.2) / 2, WT, H - 2.2);

  /* ---- torii gates ---- */
  const torii = (x: number, z: number, ry: number, s = 1) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = ry;
    scene.add(g);
    cyl(0.22 * s, 0.26 * s, 3.6 * s, 10, vermilionMat, -1.5 * s, 1.8 * s, 0, g);
    cyl(0.22 * s, 0.26 * s, 3.6 * s, 10, vermilionMat, 1.5 * s, 1.8 * s, 0, g);
    box(4.6 * s, 0.34 * s, 0.4 * s, vermilionMat, 0, 3.75 * s, 0, g); // kasagi (top beam)
    box(3.9 * s, 0.26 * s, 0.32 * s, vermilionMat, 0, 3.05 * s, 0, g); // shimaki
    box(0.24 * s, 0.9 * s, 0.24 * s, vermilionMat, 0, 3.35 * s, 0, g); // centre tablet post
    return g;
  };
  torii(0, 22.5, 0, 1.15); // south entrance (decor, behind player spawn)
  torii(-30.5, 0, Math.PI / 2, 0.95); // west bot gate (outside)
  torii(30.5, 0, Math.PI / 2, 0.95); // east bot gate (outside)
  // gate lane walls outside (funnel bots in): low stone walls from gate corners outward
  for (const sx of [-1, 1]) {
    box(1.2, 2.2, 10, stoneDarkMat, sx * 29.5, 1.1, -7);
    box(1.2, 2.2, 10, stoneDarkMat, sx * 29.5, 1.1, 7);
    boxes.push({ minX: sx * 29.5 - 0.6, maxX: sx * 29.5 + 0.6, minZ: -12, maxZ: -2, topY: 2.2 });
    boxes.push({ minX: sx * 29.5 - 0.6, maxX: sx * 29.5 + 0.6, minZ: 2, maxZ: 12, topY: 2.2 });
  }

  /* ---- shrine platform + steps + hall ---- */
  const pw = PLATFORM.maxX - PLATFORM.minX, pd = PLATFORM.maxZ - PLATFORM.minZ;
  box(pw, PLATFORM.h, pd, stoneMat, 0, PLATFORM.h / 2, (PLATFORM.minZ + PLATFORM.maxZ) / 2);
  // three visual steps
  for (let i = 0; i < 3; i++) {
    const wdt = STEPS.maxX - STEPS.minX;
    const dep = (STEPS.maxZ - STEPS.minZ) / 3;
    const hh = PLATFORM.h * ((i + 1) / 3);
    box(wdt, hh, dep, stoneDarkMat, 0, hh / 2, STEPS.maxZ - dep * (i + 0.5));
  }
  // hall body
  const hall = new THREE.Group();
  hall.position.set(0, PLATFORM.h, -19.5);
  scene.add(hall);
  box(6.4, 0.25, 6, stoneDarkMat, 0, 0.125, 0, hall); // plinth
  box(5.6, 2.6, 4.8, plasterMat, 0, 1.55, -0.4, hall); // walls
  for (const sx of [-2.75, 2.75]) for (const sz of [-2.2, 2.2]) cyl(0.16, 0.18, 2.9, 8, darkWoodMat, sx, 1.7, sz, hall);
  // porch + roof
  box(6.6, 0.18, 1.6, woodMat, 0, 0.35, 3.1, hall);
  const roof = cyl(0.01, 4.6, 2.2, 4, tileMat, 0, 4.15, 0, hall);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.25, 1, 1.05);
  box(7.6, 0.3, 0.5, darkWoodMat, 0, 3.45, 3.2, hall); // porch lintel beam
  // bell (bronze) + rope under porch centre
  const bell = cyl(0.34, 0.42, 0.7, 12, goldMat, 0, 2.6, 2.6, hall);
  const rope = cyl(0.035, 0.035, 1.5, 6, std('#8a6a48'), 0, 1.55, 2.6, hall);
  rope.rotation.x = 0.12;
  // hall collider (on platform)
  const hallBox: Box = { minX: -2.8, maxX: 2.8, minZ: -21.9, maxZ: -17.1, topY: PLATFORM.h + 3 };
  boxes.push(hallBox);
  walls.push(hallBox);

  /* ---- stone lanterns (toro) ---- */
  const lantern = (x: number, z: number, glow: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, groundHeight(x, z), z);
    scene.add(g);
    box(0.62, 0.18, 0.62, stoneDarkMat, 0, 0.09, 0, g);
    cyl(0.13, 0.16, 0.75, 8, stoneMat, 0, 0.55, 0, g);
    box(0.52, 0.12, 0.52, stoneDarkMat, 0, 0.98, 0, g);
    const glowMat = new THREE.MeshStandardMaterial({
      color: '#ffca7a', emissive: '#ffb85e', emissiveIntensity: glow ? 2.4 : 1.1, roughness: 0.6,
    });
    box(0.36, 0.34, 0.36, glowMat, 0, 1.2, 0, g);
    const cap = cyl(0.02, 0.52, 0.34, 4, stoneDarkMat, 0, 1.55, 0, g);
    cap.rotation.y = Math.PI / 4;
    return g;
  };
  lantern(-2.4, 6, false);
  lantern(2.4, 6, false);
  lantern(-2.4, -6, false);
  lantern(2.4, -6, false);
  lantern(-3.4, -12.2, true);
  lantern(3.4, -12.2, true);
  const lanternLights: THREE.PointLight[] = [];
  for (const sx of [-3.4, 3.4]) {
    const pl = new THREE.PointLight(0xffb85e, 14, 16, 1.8);
    pl.position.set(sx, 1.8, -12.2);
    scene.add(pl);
    lanternLights.push(pl);
  }
  circles.push({ x: -2.4, z: 6, r: 0.4 }, { x: 2.4, z: 6, r: 0.4 }, { x: -2.4, z: -6, r: 0.4 }, { x: 2.4, z: -6, r: 0.4 });
  circles.push({ x: -3.4, z: -12.2, r: 0.4 }, { x: 3.4, z: -12.2, r: 0.4 });

  /* ---- pillar pairs along the approach ---- */
  for (const pz of [10, 2, -4]) {
    for (const sx of [-3.4, 3.4]) {
      cyl(0.2, 0.24, 3.1, 10, woodMat, sx, 1.55, pz);
      box(0.7, 0.3, 0.7, stoneDarkMat, sx, 0.15, pz);
      circles.push({ x: sx, z: pz, r: 0.36 });
      walls.push({ minX: sx - 0.24, maxX: sx + 0.24, minZ: pz - 0.24, maxZ: pz + 0.24, topY: 3.1 });
      box(0.34, 0.24, 0.34, darkWoodMat, sx, 3.15, pz); // capital
    }
    box(7.4, 0.26, 0.3, darkWoodMat, 0, 3.35, pz); // connecting beam
  }

  /* ---- buy pad marker at shrine steps ---- */
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.35, 32),
    new THREE.MeshBasicMaterial({ color: '#ffd75e', transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(BUY_POINT.x, 0.05, BUY_POINT.z);
  scene.add(ring);
  const crate = new THREE.Group();
  crate.position.set(1.9, 0, BUY_POINT.z - 0.4);
  scene.add(crate);
  box(0.9, 0.7, 0.9, woodMat, 0, 0.35, 0, crate);
  box(0.96, 0.1, 0.96, darkWoodMat, 0, 0.72, 0, crate);
  circles.push({ x: 1.9, z: BUY_POINT.z - 0.4, r: 0.62 });

  /* ---- pines (inside corners + outside silhouettes) ---- */
  const pine = (x: number, z: number, s: number, collide: boolean) => {
    const g = new THREE.Group();
    const gy = groundHeight(x, z);
    g.position.set(x, gy, z);
    g.scale.setScalar(s);
    scene.add(g);
    cyl(0.14, 0.22, 2.6, 7, darkWoodMat, 0, 1.3, 0, g);
    const tiers: [number, number, number][] = [[1.9, 2.0, 3.2], [1.45, 1.8, 4.4], [0.95, 1.6, 5.6], [0.45, 1.2, 6.7]];
    for (const [r, h, y] of tiers) cyl(0.02, r, h, 8, pineMat, 0, y, 0, g);
    if (collide) circles.push({ x, z, r: 0.45 * s });
  };
  pine(-24, -21, 1.15, true);
  pine(24, -21, 1.0, true);
  pine(-24, 21, 1.25, true);
  pine(24, 21, 1.1, true);
  // outside silhouettes (beyond walls — depth against the sky)
  const rng = (seed: number) => { let a = seed; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; };
  const r2 = rng(4242);
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + r2() * 0.2;
    const dist = 44 + r2() * 55;
    const x = Math.cos(ang) * dist, z = Math.sin(ang) * dist;
    pine(x, z, 1.6 + r2() * 1.6, false);
  }

  /* ---- bamboo clusters along inner E/W walls ---- */
  const bamboo = (cx: number, cz: number) => {
    const r3 = rng((cx * 31 + cz * 17) | 0);
    for (let i = 0; i < 14; i++) {
      const x = cx + (r3() - 0.5) * 2.4, z = cz + (r3() - 0.5) * 2.4;
      const h = 4.5 + r3() * 2.5;
      const stalk = cyl(0.045, 0.06, h, 6, bambooMat, x, h / 2, z);
      stalk.rotation.z = (r3() - 0.5) * 0.08;
      stalk.rotation.x = (r3() - 0.5) * 0.08;
    }
    circles.push({ x: cx, z: cz, r: 1.25 });
  };
  bamboo(-26.2, -12); bamboo(-26.2, 12); bamboo(26.2, -12); bamboo(26.2, 12);

  /* ---- rocks ---- */
  const rock = (x: number, z: number, r: number) => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), stoneDarkMat);
    m.position.set(x, groundHeight(x, z) + r * 0.35, z);
    m.scale.set(1 + (x % 3) * 0.1, 0.65, 1);
    m.rotation.set(x * 0.3, z * 0.7, 0);
    add(m);
    circles.push({ x, z, r: r * 0.95 });
    walls.push({ minX: x - r * 0.8, maxX: x + r * 0.8, minZ: z - r * 0.8, maxZ: z + r * 0.8, topY: r * 1.1 });
  };
  rock(19, 15, 1.15);
  rock(-20, -7, 1.4);
  rock(15, -20, 0.9);
  rock(-15, 19, 1.0);

  return { boxes, circles, gates: GATES, testWalls: walls, bell, lanternLights };
}
