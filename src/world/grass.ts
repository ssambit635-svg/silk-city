import * as THREE from 'three';
import { CONFIG, clamp } from '../config';
import type { Heightfield } from './heightfield';
import { distToPath } from './path';
import { mulberry32, type CircleObstacle } from './props';
import { presetOf, type QualityPreset } from '../core/quality';

/*
 * Tall wild grass + wildflowers (procedural, original geometry).
 *
 * Tufts: CONFIG.grass.bladesPerTuft curved, tapered, 3-segment blades,
 * 0.55–1.15 m tall — olive bases warming to straw-yellow tips, the odd pale
 * patch. ~7200 instanced tufts are pooled around the player (one draw call):
 * density is full inside 25 m and thins to zero at 62 m via a shader fade;
 * when the player travels, only tufts beyond 48 m recycle into the fade ring,
 * so the ground underfoot never pops. Wind is a vertex-shader gust wave that
 * travels across the field plus a fast local flutter, and blades within
 * ~1.5 m bend away from the player as they brush through.
 *
 * Wildflowers: instanced sprigs (3 thin stems, 5-petal white heads) at about
 * 1 per CONFIG.veg.wildflowerEvery tufts, same wind/fade treatment, one more
 * draw call.
 *
 * Placement avoids the dirt path, water, steep slopes and obstacle circles
 * (huts/rocks). Per-instance tint follows ground moisture (straw on dry
 * ground, richer green on wet).
 */

const HEIGHT_MIN = () => CONFIG.veg.grassHeightMin;
const HEIGHT_MAX = () => CONFIG.veg.grassHeightMax;

/* ---------------- tuft geometry ---------------- */

export function tuftGeometry(bladesN: number = CONFIG.grass.bladesPerTuft): THREE.BufferGeometry {
  const rnd = mulberry32(20240);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const baseOlive = new THREE.Color('#5f7038');
  const midTone = new THREE.Color('#97a055');
  const tipStraw = new THREE.Color('#d3c078');
  const pale = new THREE.Color('#e8e2bc');
  const tmp = new THREE.Color();

  const push = (p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color) => {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    colors.push(c.r, c.g, c.b);
  };

  for (let b = 0; b < bladesN; b++) {
    const a0 = rnd() * Math.PI * 2;
    const r0 = rnd() * 0.17;
    const bx = Math.cos(a0) * r0;
    const bz = Math.sin(a0) * r0;
    const la = rnd() * Math.PI * 2;
    const lean = 0.22 + rnd() * 0.3; // horizontal tip travel (fraction of height)
    const lx = Math.cos(la);
    const lz = Math.sin(la);
    const px = -lz;
    const pz = lx;
    const L = HEIGHT_MIN() + rnd() * (HEIGHT_MAX() - HEIGHT_MIN());
    const w0 = 0.034 + rnd() * 0.012; // half-width at the base
    const jitter = 0.86 + rnd() * 0.28;
    const isPale = rnd() < 0.16;
    const nrm = new THREE.Vector3(lx * 0.38, 1, lz * 0.38).normalize();

    const pt = (t: number) => {
      const bend = t * t;
      const centre = new THREE.Vector3(
        bx + lx * lean * L * bend * 0.72,
        L * (t - 0.16 * t * t * t),
        bz + lz * lean * L * bend * 0.72,
      );
      const w = Math.max(0.002, w0 * (1 - t * 0.88));
      return {
        left: centre.clone().addScaledVector(new THREE.Vector3(px, 0, pz), -w),
        right: centre.clone().addScaledVector(new THREE.Vector3(px, 0, pz), w),
      };
    };
    const colAt = (t: number) => {
      if (t < 0.5) tmp.copy(baseOlive).lerp(midTone, t * 2);
      else tmp.copy(midTone).lerp(tipStraw, (t - 0.5) * 2);
      if (isPale) tmp.lerp(pale, 0.45);
      const jt = jitter * (0.94 + rnd() * 0.12);
      return new THREE.Color(tmp.r * jt, tmp.g * jt, tmp.b * jt);
    };

    const rings: { left: THREE.Vector3; right: THREE.Vector3; col: THREE.Color }[] = [];
    for (let sIdx = 0; sIdx <= 3; sIdx++) {
      const t = sIdx / 3;
      const { left, right } = pt(t);
      rings.push({ left, right, col: colAt(t) });
    }
    for (let sIdx = 0; sIdx < 3; sIdx++) {
      const A = rings[sIdx];
      const B = rings[sIdx + 1];
      push(A.left, nrm, A.col);
      push(A.right, nrm, A.col);
      push(B.right, nrm, B.col);
      push(A.left, nrm, A.col);
      push(B.right, nrm, B.col);
      push(B.left, nrm, B.col);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/* ---------------- wildflower sprig geometry ---------------- */

export function flowerSprigGeometry(): THREE.BufferGeometry {
  const rnd = mulberry32(7311);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const stemDark = new THREE.Color('#4e6830');
  const stemLight = new THREE.Color('#75904a');
  const petalA = new THREE.Color('#ffffff');
  const petalB = new THREE.Color('#fdf3e3');
  const centreCol = new THREE.Color('#f0c94e');
  const tmp = new THREE.Color();

  const push = (p: THREE.Vector3, c: THREE.Color, n: THREE.Vector3 = up) => {
    positions.push(p.x, p.y, p.z);
    normals.push(n.x, n.y, n.z);
    colors.push(c.r, c.g, c.b);
  };
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color) => {
    push(a, col);
    push(b, col);
    push(c, col);
  };
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, col: THREE.Color) => {
    tri(a, b, c, col);
    tri(a, c, d, col);
  };

  for (let sIdx = 0; sIdx < 3; sIdx++) {
    const a0 = rnd() * Math.PI * 2;
    const r0 = rnd() * 0.13;
    const bx = Math.cos(a0) * r0;
    const bz = Math.sin(a0) * r0;
    const la = rnd() * Math.PI * 2;
    const lean = 0.08 + rnd() * 0.16;
    const lx = Math.cos(la);
    const lz = Math.sin(la);
    const H = 0.48 + rnd() * 0.32;
    const tip = new THREE.Vector3(bx + lx * lean, H, bz + lz * lean);
    const mid = new THREE.Vector3(bx + lx * lean * 0.3, H * 0.55, bz + lz * lean * 0.3);
    const side = new THREE.Vector3(-lz, 0, lx);
    // Stem: two tapering strips.
    const wB = 0.011;
    const wM = 0.008;
    const wT = 0.004;
    const bL = new THREE.Vector3(bx, 0, bz).addScaledVector(side, -wB);
    const bR = new THREE.Vector3(bx, 0, bz).addScaledVector(side, wB);
    const mL = mid.clone().addScaledVector(side, -wM);
    const mR = mid.clone().addScaledVector(side, wM);
    const tL = tip.clone().addScaledVector(side, -wT);
    const tR = tip.clone().addScaledVector(side, wT);
    quad(bL, bR, mR, mL, stemDark);
    quad(mL, mR, tR, tL, stemLight);
    // One leaf halfway up.
    const leafDir = side.clone().multiplyScalar(rnd() < 0.5 ? -1 : 1);
    const leafBase = mid.clone();
    const leafTip = mid.clone().addScaledVector(leafDir, 0.1).add(new THREE.Vector3(0, 0.045, 0));
    const leafSide = new THREE.Vector3(lx, 0, lz);
    quad(
      leafBase.clone().addScaledVector(leafSide, -0.016),
      leafBase.clone().addScaledVector(leafSide, 0.016),
      leafTip.clone().addScaledVector(leafSide, 0.005),
      leafTip.clone().addScaledVector(leafSide, -0.005),
      stemLight,
    );

    // Flower head: 5 diamond petals in a tilted plane + a yellow centre.
    const tiltDir = new THREE.Vector3(lx, 0.55, lz).normalize();
    const uAxis = new THREE.Vector3(1, 0, 0);
    if (Math.abs(tiltDir.dot(uAxis)) > 0.9) uAxis.set(0, 0, 1);
    const e1 = new THREE.Vector3().crossVectors(tiltDir, uAxis).normalize();
    const e2 = new THREE.Vector3().crossVectors(tiltDir, e1).normalize();
    const centre = tip.clone().addScaledVector(tiltDir, 0.015);
    const petalLen = 0.052 + rnd() * 0.02;
    const petalWid = 0.027 + rnd() * 0.008;
    const rot0 = rnd() * Math.PI * 2;
    for (let pIdx = 0; pIdx < 5; pIdx++) {
      const ang = rot0 + (pIdx / 5) * Math.PI * 2;
      const dir = e1.clone().multiplyScalar(Math.cos(ang)).addScaledVector(e2, Math.sin(ang));
      const perp = e1.clone().multiplyScalar(-Math.sin(ang)).addScaledVector(e2, Math.cos(ang));
      const tipP = centre.clone().addScaledVector(dir, petalLen);
      const lP = centre.clone().addScaledVector(dir, petalLen * 0.45).addScaledVector(perp, -petalWid);
      const rP = centre.clone().addScaledVector(dir, petalLen * 0.45).addScaledVector(perp, petalWid);
      tmp.copy(petalA).lerp(petalB, rnd() * 0.6);
      tri(centre, lP, tipP, tmp);
      tri(centre, tipP, rP, tmp);
    }
    // Centre disc (small fan).
    const cR = 0.016;
    const cTop = centre.clone().addScaledVector(tiltDir, 0.008);
    for (let pIdx = 0; pIdx < 5; pIdx++) {
      const a1 = rot0 + (pIdx / 5) * Math.PI * 2;
      const a2 = rot0 + ((pIdx + 1) / 5) * Math.PI * 2;
      const p1 = cTop.clone()
        .addScaledVector(e1, Math.cos(a1) * cR)
        .addScaledVector(e2, Math.sin(a1) * cR);
      const p2 = cTop.clone()
        .addScaledVector(e1, Math.cos(a2) * cR)
        .addScaledVector(e2, Math.sin(a2) * cR);
      tri(cTop, p1, p2, centreCol);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** Back-compat alias (older chunks code imported this name). */
export const flowerGeometry = flowerSprigGeometry;

/* ---------------- shared wind/ditherfade shader patch ---------------- */

const windUniforms: {
  uTime: { value: number };
  uPlayerXZ: { value: THREE.Vector2 };
  uFadeNear: { value: number };
  uFadeFar: { value: number };
} = {
  uTime: { value: 0 },
  uPlayerXZ: { value: new THREE.Vector2(1e6, 1e6) },
  uFadeNear: { value: CONFIG.grass.denseRadius },
  uFadeFar: { value: CONFIG.grass.radius },
};

/** Quality presets drive the distance fade (shared uniforms object). */
export function setGrassFade(near: number, far: number) {
  windUniforms.uFadeNear.value = near;
  windUniforms.uFadeFar.value = far;
}

function patchWind(mat: THREE.MeshStandardMaterial) {
  mat.customProgramCacheKey = () => 'windtuft1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uPlayerXZ = windUniforms.uPlayerXZ;
    shader.uniforms.uFadeNear = windUniforms.uFadeNear;
    shader.uniforms.uFadeFar = windUniforms.uFadeFar;
    shader.vertexShader = (
      'uniform float uTime;\nuniform vec2 uPlayerXZ;\nuniform float uFadeNear;\nuniform float uFadeFar;\nvarying float vGrassFade;\n' +
      shader.vertexShader
    ).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 iPos = vec3(0.0);
        float iScale = 1.0;
        #ifdef USE_INSTANCING
          iPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          iScale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        #endif
        float hgt = clamp(position.y / 1.05, 0.0, 1.0);
        float bendW = hgt * hgt;
        float gustPh = uTime * 1.25 + iPos.x * 0.21 + iPos.z * 0.16;
        float gust = sin(gustPh) * 0.65 + sin(uTime * 2.9 + iPos.x * 0.83 + iPos.z * 0.61) * 0.35;
        float amp = (0.05 + 0.085 * max(gust, 0.0)) * iScale;
        transformed.x += sin(gustPh) * amp * bendW;
        transformed.z += cos(uTime * 1.02 + iPos.x * 0.12 + iPos.z * 0.19) * amp * 0.72 * bendW;
        transformed.x += sin(uTime * 6.3 + position.y * 13.0 + iPos.x * 6.1 + iPos.z * 4.7) * 0.014 * bendW;
        vec2 away = iPos.xz - uPlayerXZ;
        float pdist = length(away);
        float pStr = smoothstep(${(CONFIG.grass.playerBendRadius).toFixed(2)}, 0.15, pdist) * ${(CONFIG.grass.playerBendStrength).toFixed(2)} * bendW * iScale;
        if (pStr > 0.001) {
          vec2 dirW = pdist > 1e-3 ? away / pdist : vec2(1.0, 0.0);
          #ifdef USE_INSTANCING
            vec2 dirL = vec2(dot(dirW, vec2(instanceMatrix[0][0], instanceMatrix[0][2])),
                             dot(dirW, vec2(instanceMatrix[1][0], instanceMatrix[1][2])));
          #else
            vec2 dirL = dirW;
          #endif
          transformed.xz += dirL * pStr;
        }
        vec4 gwp = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          gwp = instanceMatrix * gwp;
        #endif
        gwp = modelMatrix * gwp;
        float camDist = distance(cameraPosition, gwp.xyz);
        // Far fade (preset distance) × near fade: grass within ~1.5 m of the
        // CAMERA dissolves away so it never blocks the player view.
        vGrassFade = (1.0 - smoothstep(uFadeNear, uFadeFar, camDist)) * smoothstep(0.25, 1.5, camDist);
      }`,
    );
    shader.fragmentShader = ('varying float vGrassFade;\n' + shader.fragmentShader).replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      {
        float hash = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
        if (hash > vGrassFade) discard;
      }`,
    );
  };
}

function windMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.3,
  });
  patchWind(mat);
  return mat;
}

/* ---------------- pooled placement ---------------- */

interface Placed {
  x: number;
  z: number;
  y: number;
  yaw: number;
  s: number;
}

function placeOk(heights: Heightfield, obstacles: CircleObstacle[], x: number, z: number): boolean {
  const y = heights.heightAt(x, z);
  if (y < CONFIG.world.waterLevel + 0.12 || y > 62) return false;
  if (heights.slopeAt(x, z) > 0.5) return false;
  if (distToPath(x, z) < CONFIG.grass.barePathDistance) return false;
  for (const o of obstacles) {
    const dx = x - o.x;
    const dz = z - o.z;
    const rr = o.r + 0.35;
    if (dx * dx + dz * dz < rr * rr) return false;
  }
  return true;
}

class Pool {
  readonly mesh: THREE.InstancedMesh;
  private placed: Placed[] = [];
  private centerX: number = CONFIG.spawn.x;
  private centerZ: number = CONFIG.spawn.z;
  private activeCount = 0;
  private sampleR: number;

  constructor(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    private count: number, // capacity (the HIGH preset budget)
    initialActive: number,
    private heights: Heightfield,
    private obstacles: CircleObstacle[],
    scene: THREE.Scene | null,
    private tint: (p: Placed, i: number) => THREE.Color,
    seed: number,
    sampleRadius: number,
  ) {
    this.activeCount = Math.min(initialActive, count);
    this.sampleR = Math.max(6, sampleRadius);
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.count = this.activeCount;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    const rnd = mulberry32(seed);
    const R = this.sampleR;
    for (let i = 0; i < count; i++) {
      this.placed.push(this.sample(this.centerX, this.centerZ, 0, R, rnd));
    }
    this.writeAll();
    if (scene) scene.add(this.mesh);
  }

  private sample(cx: number, cz: number, rMin: number, rMax: number, rnd: () => number): Placed {
    const R2 = rMax * rMax;
    for (let tries = 0; tries < 14; tries++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rMin * rMin + rnd() * (R2 - rMin * rMin));
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      if (placeOk(this.heights, this.obstacles, x, z)) {
        return { x, z, y: this.heights.heightAt(x, z) - 0.04, yaw: rnd() * Math.PI * 2, s: 0.78 + rnd() * 0.5 };
      }
    }
    // Fallback: accept the last sampled spot (keeps the pool dense in tight spots).
    const a = rnd() * Math.PI * 2;
    const r = rMin + rnd() * (rMax - rMin);
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    return { x, z, y: this.heights.heightAt(x, z) - 0.04, yaw: rnd() * Math.PI * 2, s: 0.78 + rnd() * 0.5 };
  }

  private writeOne(i: number) {
    const p = this.placed[i];
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(p.x, p.y, p.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0)),
      new THREE.Vector3(p.s, p.s, p.s),
    );
    this.mesh.setMatrixAt(i, m);
    this.mesh.setColorAt(i, this.tint(p, i));
  }

  private writeAll() {
    for (let i = 0; i < this.count; i++) this.writeOne(i);
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Keeps tufts stable underfoot; recycles only the far fade ring. */
  update(focusX: number, focusZ: number, rnd: () => number) {
    const dx = focusX - this.centerX;
    const dz = focusZ - this.centerZ;
    if (dx * dx + dz * dz <= CONFIG.grass.resscatterDistance * CONFIG.grass.resscatterDistance) return;
    this.centerX = focusX;
    this.centerZ = focusZ;
    const far2 = Math.pow(this.sampleR * 0.82, 2);
    const R = this.sampleR;
    const ringMin = this.sampleR * 0.55;
    let dirty = false;
    for (let i = 0; i < this.activeCount; i++) {
      const p = this.placed[i];
      const px = p.x - focusX;
      const pz = p.z - focusZ;
      if (px * px + pz * pz > far2) {
        this.placed[i] = this.sample(focusX, focusZ, ringMin, R, rnd);
        this.writeOne(i);
        dirty = true;
      }
    }
    if (dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  getActiveCount() {
    return this.activeCount;
  }

  setGeometry(geo: THREE.BufferGeometry) {
    this.mesh.geometry = geo;
  }

  /**
   * Preset switch: resize the active window and re-farm it around the focus
   * at the new sample radius (one-off cost on the P-key press, not per frame).
   */
  setPresetCount(n: number, focusX: number, focusZ: number, rnd: () => number, sampleRadius: number) {
    this.sampleR = Math.max(6, sampleRadius);
    this.centerX = focusX;
    this.centerZ = focusZ;
    const target = Math.max(0, Math.min(n, this.count));
    for (let i = 0; i < target; i++) {
      this.placed[i] = this.sample(focusX, focusZ, 0, this.sampleR, rnd);
      this.writeOne(i);
    }
    this.activeCount = target;
    this.mesh.count = target;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/* ---------------- public builders ---------------- */

export interface GrassField {
  update(dt: number, focus: THREE.Vector3): void;
  mesh: THREE.InstancedMesh;
  tuftCount: number;
  setPreset(p: QualityPreset, focus: THREE.Vector3): void;
}

export function buildGrass(
  heights: Heightfield,
  obstacles: CircleObstacle[],
  scene: THREE.Scene,
): GrassField {
  const cfg = CONFIG.grass;
  const col = new THREE.Color();
  const dryTint = new THREE.Color(1.08, 1.02, 0.86);
  const wetTint = new THREE.Color(0.8, 1.0, 0.72);
  const rnd = mulberry32(CONFIG.world.seed * 97 + 13);
  const preset = presetOf();
  const geoCache = new Map<number, THREE.BufferGeometry>();
  const tuftGeoFor = (blades: number) => {
    let g = geoCache.get(blades);
    if (!g) {
      g = tuftGeometry(blades);
      geoCache.set(blades, g);
    }
    return g;
  };
  setGrassFade(preset.grassFadeNear, preset.grassFadeFar);
  const pool = new Pool(
    tuftGeoFor(preset.grassBlades),
    windMaterial(),
    CONFIG.quality.high.grassTufts,
    preset.grassTufts,
    heights,
    obstacles,
    scene,
    (p) => {
      const moist = clamp(heights.moistureAt(p.x, p.z) * 1.6 - 0.2, 0, 1);
      col.copy(dryTint).lerp(wetTint, moist);
      const j = 0.85 + rnd() * 0.3;
      col.multiplyScalar(j);
      return col.clone();
    },
    CONFIG.world.seed * 97 + 13,
    preset.grassFadeFar - 4,
  );
  const moveRnd = mulberry32(777);
  return {
    mesh: pool.mesh,
    get tuftCount() {
      return pool.getActiveCount();
    },
    setPreset(p: QualityPreset, focus: THREE.Vector3) {
      pool.setGeometry(tuftGeoFor(p.grassBlades));
      pool.setPresetCount(p.grassTufts, focus.x, focus.z, moveRnd, p.grassFadeFar - 4);
      setGrassFade(p.grassFadeNear, p.grassFadeFar);
    },
    update(dt: number, focus: THREE.Vector3) {
      windUniforms.uTime.value += dt * cfg.windSpeed;
      windUniforms.uPlayerXZ.value.set(focus.x, focus.z);
      pool.update(focus.x, focus.z, moveRnd);
    },
  };
}

export interface FlowerField {
  update(dt: number, focus: THREE.Vector3): void;
  mesh: THREE.InstancedMesh;
  flowerCount: number;
  setPreset(p: QualityPreset, focus: THREE.Vector3): void;
}

export function buildFlowers(heights: Heightfield, scene: THREE.Scene): FlowerField {
  const preset = presetOf();
  const per = CONFIG.veg.wildflowerEvery;
  const capacity = Math.ceil(CONFIG.quality.high.grassTufts / per);
  const initial = Math.max(48, Math.floor(preset.grassTufts / per));
  const col = new THREE.Color();
  const rnd = mulberry32(31337);
  const pool = new Pool(
    flowerSprigGeometry(),
    windMaterial(),
    capacity,
    initial,
    heights,
    [],
    scene,
    () => {
      const j = 0.92 + rnd() * 0.16;
      return col.setRGB(j, j, j * (0.97 + rnd() * 0.05)).clone();
    },
    424243,
    preset.grassFadeFar - 4,
  );
  const moveRnd = mulberry32(778);
  return {
    mesh: pool.mesh,
    get flowerCount() {
      return pool.getActiveCount();
    },
    setPreset(p: QualityPreset, focus: THREE.Vector3) {
      pool.setPresetCount(
        Math.max(48, Math.floor(p.grassTufts / per)),
        focus.x,
        focus.z,
        moveRnd,
        p.grassFadeFar - 4,
      );
    },
    update(_dt: number, focus: THREE.Vector3) {
      // Wind clock/player uniforms are driven by buildGrass's update; this
      // field only keeps its pool following the player.
      pool.update(focus.x, focus.z, moveRnd);
    },
  };
}
