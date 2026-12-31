import * as THREE from 'three';
import { surface } from '../../render/kit/look.js';
import { CONFIG } from '../../config';

/*
 * Solid 3D procedural trees (original geometry; bark is the kit CC0 scan).
 *
 * Phase 1.11 card trees read as glitchy flat quads up close, so every kind
 * is now real 3D geometry that looks right from every angle:
 *   - limbs: tapered bent tubes, 3 branching levels, dark bark;
 *   - canopy: noise-displaced icosahedron "puffs" (two detail levels)
 *     clustered at the branch ends — blossom puffs in white/pale-pink with
 *     darker pink shading and sky gaps at the crown rim; weeping carries
 *     green crown puffs plus hanging chains of elongated purple puffs;
 *     pines stack flattened tier puffs up a thin trunk.
 * Geometry merges into 2 groups [bark, foliage] → one InstancedMesh per
 * kind×variant×LOD draws a whole forest in 2 calls. No alpha cards anywhere,
 * so shadows are honest solid-canopy shadows. LODs: full (detail-1 puffs),
 * mid (detail-0, fewer), far (coarse big puffs on a simple skeleton).
 * Materials: kit `pine_bark` scan + one shared vertex-coloured foliage
 * material with a gentle height-weighted wind sway.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type V3 = THREE.Vector3;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function gauss(rnd: () => number) {
  return (rnd() + rnd() + rnd()) / 1.5 - 1; // -1..1, centre-weighted
}
function randQuat(rnd: () => number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI),
  );
}

/* ---------------- geometry builder ---------------- */

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];

  tri(a: V3, b: V3, c: V3, color: THREE.Color, uvs?: [number, number][], na?: V3, nb?: V3, nc?: V3) {
    const n = na ?? new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(b, a), new THREE.Vector3().subVectors(c, a)).normalize();
    const pts = [a, b, c];
    const ns = [na ?? n, nb ?? n, nc ?? n];
    const uu = uvs ?? ([[0, 0], [1, 0], [1, 1]] as [number, number][]);
    pts.forEach((p, i) => {
      this.pos.push(p.x, p.y, p.z);
      this.nor.push(ns[i].x, ns[i].y, ns[i].z);
      this.uv.push(uu[i][0], uu[i][1]);
      this.col.push(color.r, color.g, color.b);
    });
  }

  /** Tapered tube along points (bark limbs). */
  tube(points: V3[], radii: number[], radial = 6, color = new THREE.Color('#ffffff')) {
    const rings: { p: V3; n1: V3; n2: V3 }[] = points.map((p, i) => {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const tan = new THREE.Vector3().subVectors(next, prev).normalize();
      const helper = Math.abs(tan.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
      const n1 = new THREE.Vector3().crossVectors(tan, helper).normalize();
      const n2 = new THREE.Vector3().crossVectors(tan, n1).normalize();
      return { p, n1, n2 };
    });
    const ringVert = (ri: number, j: number) => {
      const a = (j / radial) * Math.PI * 2;
      const dir = rings[ri].n1.clone().multiplyScalar(Math.cos(a)).addScaledVector(rings[ri].n2, Math.sin(a));
      return { p: rings[ri].p.clone().addScaledVector(dir, radii[ri]), n: dir };
    };
    let vAcc = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const segLen = points[i].distanceTo(points[i + 1]);
      for (let j = 0; j < radial; j++) {
        const A = ringVert(i, j);
        const B = ringVert(i, (j + 1) % radial);
        const C = ringVert(i + 1, (j + 1) % radial);
        const D = ringVert(i + 1, j);
        const u0 = j / radial;
        const u1 = (j + 1) / radial;
        this.tri(A.p, B.p, C.p, color, [[u0, vAcc], [u1, vAcc], [u1, vAcc + segLen]], A.n, B.n, C.n);
        this.tri(A.p, C.p, D.p, color, [[u0, vAcc], [u1, vAcc + segLen], [u0, vAcc + segLen]], A.n, C.n, D.n);
      }
      vAcc += segLen;
    }
    const tip = points[points.length - 1].clone().addScaledVector(new THREE.Vector3().subVectors(points[points.length - 1], points[points.length - 2]).normalize(), radii[radii.length - 1] * 1.6);
    const last = rings[rings.length - 1];
    for (let j = 0; j < radial; j++) {
      const A = ringVert(rings.length - 1, j);
      const B = ringVert(rings.length - 1, (j + 1) % radial);
      this.tri(A.p, B.p, tip, color, [[j / radial, vAcc], [(j + 1) / radial, vAcc], [0.5, vAcc + 0.1]], A.n, B.n, last.n1);
    }
  }

  get vertexCount() {
    return this.pos.length / 3;
  }
}

function mergeGrouped(trunk: Builder, foliage: Builder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...trunk.pos, ...foliage.pos], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([...trunk.nor, ...foliage.nor], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([...trunk.uv, ...foliage.uv], 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([...trunk.col, ...foliage.col], 3));
  geo.addGroup(0, trunk.vertexCount, 0);
  geo.addGroup(trunk.vertexCount, foliage.vertexCount, 1);
  geo.computeBoundingSphere();
  return geo;
}

/* ---------------- foliage puffs (displaced icosahedra) ---------------- */

interface PuffBase {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  shade: Float32Array; // per-vertex 0..1 noise (dark crevices)
  count: number;
}

function makePuffBase(detail: number, seed: number): PuffBase {
  const src = new THREE.IcosahedronGeometry(1, detail);
  const posAttr = src.getAttribute('position');
  const uvAttr = src.getAttribute('uv');
  const out = new Float32Array(posAttr.count * 3);
  const shade = new Float32Array(posAttr.count);
  const v = new THREE.Vector3();
  const s0 = seed * 0.131;
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    const d = v.clone().normalize();
    let n =
      Math.sin(d.x * 7.3 + d.y * 3.1 + s0) * 0.45 +
      Math.sin(d.y * 9.1 + d.z * 5.7 + s0 * 1.7) * 0.35 +
      Math.sin((d.x - d.z) * 13.7 + s0 * 0.6) * 0.28;
    n = Math.max(-1, Math.min(1, n)) * 0.26;
    out[i * 3] = d.x * (1 + n);
    out[i * 3 + 1] = d.y * (1 + n);
    out[i * 3 + 2] = d.z * (1 + n);
    shade[i] = clamp01((n / 0.26 + 1) / 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
  geo.computeVertexNormals();
  const nor = (geo.getAttribute('normal').array as Float32Array).slice();
  const uv = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    uv[i * 2] = uvAttr ? uvAttr.getX(i) : 0;
    uv[i * 2 + 1] = uvAttr ? uvAttr.getY(i) : 0;
  }
  return { pos: out, nor, uv, shade, count: posAttr.count };
}

let puffLo: PuffBase | null = null; // detail 0 (20 tris)
let puffHi: PuffBase | null = null; // detail 1 (80 tris)
function puffBases(): { lo: PuffBase; hi: PuffBase } {
  if (!puffLo) {
    puffLo = makePuffBase(0, 17);
    puffHi = makePuffBase(1, 43);
  }
  return { lo: puffLo, hi: puffHi! };
}

/** Appends one transformed puff with per-vertex shading into the builder. */
function puffAt(
  b: Builder,
  base: PuffBase,
  pos: V3,
  quat: THREE.Quaternion,
  sx: number,
  sy: number,
  sz: number,
  color: THREE.Color,
  jitter: number,
) {
  const m = new THREE.Matrix4().compose(pos, quat, V(sx, sy, sz));
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < base.count; i++) {
    p.set(base.pos[i * 3], base.pos[i * 3 + 1], base.pos[i * 3 + 2]).applyMatrix4(m);
    n.set(base.nor[i * 3], base.nor[i * 3 + 1], base.nor[i * 3 + 2]).applyMatrix3(nm).normalize();
    const sh = base.shade[i];
    c.copy(color).multiplyScalar(jitter * (0.72 + sh * 0.42));
    b.pos.push(p.x, p.y, p.z);
    b.nor.push(n.x, n.y, n.z);
    b.uv.push(base.uv[i * 2], base.uv[i * 2 + 1]);
    b.col.push(c.r, c.g, c.b);
  }
}

/* ---------------- materials ---------------- */

let barkMat: THREE.Material | null = null;
let foliageMat: THREE.MeshStandardMaterial | null = null;
const windMats: THREE.MeshStandardMaterial[] = [];

function patchWind(mat: THREE.MeshStandardMaterial, strength: number, key: string) {
  mat.customProgramCacheKey = () => 'treepuff-' + key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = { value: 0 };
    mat.userData.shader = shader;
    shader.vertexShader = ('uniform float uTreeTime;\n' + shader.vertexShader).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 ip = vec3(0.0);
        #ifdef USE_INSTANCING
          ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float swayPh = uTreeTime * 1.15 + ip.x * 0.35 + ip.z * 0.27;
        float swayBend = clamp( position.y / 9.0, 0.0, 1.0 );
        transformed.x += sin( swayPh ) * ${strength.toFixed(3)} * swayBend;
        transformed.z += cos( swayPh * 0.83 + 1.2 ) * ${(strength * 0.6).toFixed(3)} * swayBend;
      }`,
    );
  };
  windMats.push(mat);
}

/** Advances the shared canopy sway clock (called from the game loop). */
export function updateTreeWind(t: number) {
  for (const m of windMats) {
    const sh = m.userData.shader as { uniforms?: Record<string, { value: number }> } | undefined;
    if (sh?.uniforms?.uTreeTime) sh.uniforms.uTreeTime.value = t;
  }
}

function ensureMats() {
  if (barkMat) return;
  const hasDoc = typeof document !== 'undefined';
  barkMat = hasDoc
    ? surface('pine_bark', { metres: 1.4, tint: '#ffffff', key: 'windisle-bark' })
    : new THREE.MeshStandardMaterial({ color: '#5d4230', roughness: 1 });
  foliageMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  patchWind(foliageMat, 0.055, 'foliage');
  puffBases();
}

/* ---------------- branch growth ---------------- */

interface BranchEnd {
  pos: V3;
  dir: V3;
}

function grow(
  b: Builder,
  start: V3,
  dir: V3,
  len: number,
  radius: number,
  depth: number,
  maxDepth: number,
  rnd: () => number,
  ends: BranchEnd[],
  spread = 0.55,
) {
  const bendSide = V(rnd() - 0.5, 0, rnd() - 0.5).multiplyScalar(0.16 * len);
  const p0 = start.clone();
  const p1 = start.clone().addScaledVector(dir, len * 0.5).add(bendSide);
  const p2 = start.clone().addScaledVector(dir, len).addScaledVector(bendSide, 1.6);
  b.tube([p0, p1, p2], [radius, radius * 0.72, radius * 0.42], depth === 0 ? 7 : 5);
  if (depth >= maxDepth) {
    ends.push({ pos: p2, dir: dir.clone() });
    return;
  }
  const kids = depth === 0 ? 3 : 2;
  for (let k = 0; k < kids; k++) {
    const rv = V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
    const perp = rv.clone().addScaledVector(dir, -rv.dot(dir));
    if (perp.lengthSq() < 1e-4) perp.set(1, 0, 0);
    perp.normalize();
    const ang = spread * (0.6 + rnd() * 0.7);
    const nd = dir.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang));
    nd.y += 0.12;
    nd.normalize();
    grow(b, p1.clone().lerp(p2, 0.35 + rnd() * 0.3), nd, len * (0.62 + rnd() * 0.16), radius * 0.6, depth + 1, maxDepth, rnd, ends, spread);
  }
}

/* ---------------- public builders ---------------- */

export interface TreeBuild {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

export type TreeLod = 'full' | 'mid' | 'far';

export function buildBlossomTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const { lo, hi } = puffBases();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const fol = new Builder();
  const lean = (rnd() - 0.5) * 0.5;
  const trunkTop = V(lean * 0.5, 3.1, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.25, 1.5, 0), trunkTop], [0.34, 0.25, 0.17], 7);
  const ends: BranchEnd[] = [];
  const maxDepth = lod === 'full' ? 3 : lod === 'mid' ? 2 : 1;
  const nStart = lod === 'full' ? 4 : 3;
  for (let i = 0; i < nStart; i++) {
    const a = (i / nStart) * Math.PI * 2 + rnd() * 0.9;
    const dir = V(Math.cos(a) * 0.55, 0.9 + rnd() * 0.3, Math.sin(a) * 0.55).normalize();
    grow(trunk, trunkTop.clone(), dir, 2.2 + rnd() * 0.6, 0.115, 0, maxDepth, rnd, ends, 0.6);
  }
  const white = new THREE.Color('#ffffff');
  const pink = new THREE.Color('#f2c6d6');
  const deepPink = new THREE.Color('#e3a7c2');
  const leafGreen = new THREE.Color('#7fae56');
  const col = new THREE.Color();
  if (lod === 'far') {
    const centre = V(trunkTop.x, trunkTop.y + 2.4, trunkTop.z);
    for (let i = 0; i < 12; i++) {
      const off = V(gauss(rnd) * 2.1, gauss(rnd) * 1.1, gauss(rnd) * 2.1);
      col.copy(white).lerp(pink, rnd() * 0.7);
      const sc = 1.0 + rnd() * 0.6;
      puffAt(fol, lo, centre.clone().add(off), randQuat(rnd), sc, sc * 0.72, sc * (0.85 + rnd() * 0.3), col, 0.9 + rnd() * 0.2);
    }
  } else {
    const target = lod === 'full' ? CONFIG.veg.blossomPuffsFull : CONFIG.veg.blossomPuffsMid;
    const base = lod === 'full' ? hi : lo;
    let placed = 0;
    let guard = 0;
    while (placed < target && guard++ < target * 6) {
      const end = ends[Math.floor(rnd() * ends.length)];
      const off = V(gauss(rnd) * 1.7, gauss(rnd) * 1.15, gauss(rnd) * 1.7);
      const dn = Math.hypot(off.x / 1.7, off.y / 1.15, off.z / 1.7);
      if (rnd() > 1.2 - dn * 0.9) continue; // sparse at the outer rim
      const centre = end.pos.clone().add(off).addScaledVector(end.dir, 0.3);
      col.copy(white).lerp(pink, clamp01((1 - dn) * 0.5 + rnd() * 0.3));
      if (dn < 0.45) col.lerp(deepPink, 0.35); // darker pink toward cluster cores
      if (rnd() < 0.1) col.lerp(leafGreen, 0.65);
      const sc = (lod === 'full' ? 0.5 : 0.62) + rnd() * 0.5;
      puffAt(fol, base, centre, randQuat(rnd), sc, sc * (0.66 + rnd() * 0.2), sc * (0.85 + rnd() * 0.3), col, 0.9 + rnd() * 0.2);
      placed++;
    }
  }
  return { geometry: mergeGrouped(trunk, fol), materials: [barkMat!, foliageMat!] };
}

export function buildWeepingTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const { lo, hi } = puffBases();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const fol = new Builder();
  const lean = (rnd() - 0.5) * 0.6;
  const trunkTop = V(lean * 0.5, 3.3, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.25, 1.6, 0), trunkTop], [0.36, 0.26, 0.17], 7);
  const ends: BranchEnd[] = [];
  const maxDepth = lod === 'far' ? 1 : 2;
  const nStart = lod === 'full' ? 5 : 4;
  for (let i = 0; i < nStart; i++) {
    const a = (i / nStart) * Math.PI * 2 + rnd() * 0.8;
    const dir = V(Math.cos(a) * 0.9, 0.45 + rnd() * 0.2, Math.sin(a) * 0.9).normalize();
    grow(trunk, trunkTop.clone(), dir, 2.8 + rnd() * 0.7, 0.12, 0, maxDepth, rnd, ends, 0.8);
  }
  const col = new THREE.Color();
  const greenA = new THREE.Color('#6d9a49');
  const greenB = new THREE.Color('#93bd68');
  const purpleTop = new THREE.Color('#c58ae0');
  const purpleBot = new THREE.Color('#8a4fc4');
  if (lod === 'far') {
    const centre = V(trunkTop.x, trunkTop.y + 1.7, trunkTop.z);
    for (let i = 0; i < 12; i++) {
      const off = V(gauss(rnd) * 2.4, gauss(rnd) * 0.8, gauss(rnd) * 2.4);
      col.copy(greenA).lerp(greenB, rnd());
      if (rnd() < 0.3) col.lerp(purpleTop, 0.6);
      const sc = 0.95 + rnd() * 0.5;
      puffAt(fol, lo, centre.clone().add(off), randQuat(rnd), sc, sc * 0.68, sc, col, 0.9 + rnd() * 0.2);
    }
    for (let i = 0; i < 6; i++) {
      const a = rnd() * Math.PI * 2;
      const p = centre.clone().add(V(Math.cos(a) * 2.4, -0.4 - rnd() * 0.5, Math.sin(a) * 2.4));
      col.copy(purpleTop).lerp(purpleBot, rnd());
      puffAt(fol, lo, p, new THREE.Quaternion(), 0.34, 0.95 + rnd() * 0.5, 0.34, col, 0.9 + rnd() * 0.2);
    }
    return { geometry: mergeGrouped(trunk, fol), materials: [barkMat!, foliageMat!] };
  }
  // Green crown puffs (soft leaves massing at the top).
  const crownN = lod === 'full' ? 26 : 16;
  const crownBase = lod === 'full' ? hi : lo;
  const crownC = V(trunkTop.x, trunkTop.y + 1.5, trunkTop.z);
  for (let i = 0; i < crownN; i++) {
    const off = V(gauss(rnd) * 2.4, gauss(rnd) * 0.9, gauss(rnd) * 2.4);
    col.copy(greenA).lerp(greenB, rnd());
    if (rnd() < 0.3) col.lerp(purpleTop, 0.55);
    const sc = 0.5 + rnd() * 0.45;
    puffAt(fol, crownBase, crownC.clone().add(off), randQuat(rnd), sc, sc * 0.7, sc, col, 0.88 + rnd() * 0.24);
  }
  // Hanging strands: chains of elongated purple puffs along a bowing curve.
  const anchors: { pos: V3; out: V3 }[] = [];
  for (const e of ends) {
    for (let k = 0; k < 3; k++) {
      const p = e.pos.clone().addScaledVector(e.dir, (rnd() - 0.3) * 1.4);
      p.y -= rnd() * 0.4;
      anchors.push({ pos: p, out: V(e.dir.x, 0, e.dir.z).normalize() });
    }
  }
  const targetStrands = lod === 'full' ? CONFIG.veg.weepingStrandsFull : CONFIG.veg.weepingStrandsMid;
  while (anchors.length < targetStrands) {
    const a = rnd() * Math.PI * 2;
    const r = 1.9 + rnd() * 2.1;
    anchors.push({
      pos: V(trunkTop.x + Math.cos(a) * r, trunkTop.y + 1.9 + rnd() * 1.0, trunkTop.z + Math.sin(a) * r),
      out: V(Math.cos(a), 0, Math.sin(a)),
    });
  }
  const segs = lod === 'full' ? 4 : 3;
  const upVec = V(0, 1, 0);
  for (const an of anchors.slice(0, targetStrands)) {
    const len = 2.3 + rnd() * 2.1;
    const bow = 0.3 + rnd() * 0.4;
    const kCurve = Math.PI * 0.55;
    for (let sIdx = 0; sIdx <= segs; sIdx++) {
      const t = sIdx / segs;
      const pos = an.pos.clone()
        .addScaledVector(an.out, Math.sin(t * kCurve) * bow)
        .add(V((rnd() - 0.5) * 0.08, -len * t, (rnd() - 0.5) * 0.08));
      const tangent = V(
        an.out.x * kCurve * bow * Math.cos(t * kCurve),
        -len,
        an.out.z * kCurve * bow * Math.cos(t * kCurve),
      ).normalize();
      const quat = new THREE.Quaternion().setFromUnitVectors(upVec, tangent);
      col.copy(purpleTop).lerp(purpleBot, t);
      const wdt = 0.17 + rnd() * 0.05;
      const segLen = (len / segs) * 0.62;
      puffAt(fol, lo, pos, quat, wdt, segLen, wdt, col, 0.88 + rnd() * 0.24);
    }
  }
  return { geometry: mergeGrouped(trunk, fol), materials: [barkMat!, foliageMat!] };
}

export function buildPineTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const { lo, hi } = puffBases();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const fol = new Builder();
  const leanX = (rnd() - 0.5) * 0.5;
  const leanZ = (rnd() - 0.5) * 0.5;
  const H = 10.2;
  trunk.tube(
    [V(0, -0.3, 0), V(leanX * 0.3, H * 0.35, leanZ * 0.3), V(leanX * 0.7, H * 0.7, leanZ * 0.7), V(leanX, H, leanZ)],
    [0.2, 0.14, 0.08, 0.02],
    6,
  );
  const tiers = lod === 'full' ? CONFIG.veg.pineTiersFull : lod === 'mid' ? CONFIG.veg.pineTiersMid : 5;
  const ringN = lod === 'full' ? 7 : lod === 'mid' ? 6 : 0;
  const deep = new THREE.Color('#2c4a34');
  const light = new THREE.Color('#4a7050');
  const col = new THREE.Color();
  const centreBase = lod === 'full' ? hi : lo;
  for (let ti = 0; ti < tiers; ti++) {
    const t = ti / (tiers - 1); // 0 bottom .. 1 top
    const y = 2.1 + t * (H - 3.1);
    const cx = leanX * (y / H);
    const cz = leanZ * (y / H);
    const R = 2.7 * (1 - t * 0.72) * (0.92 + rnd() * 0.16);
    col.copy(deep).lerp(light, t * 0.85);
    // Central flattened tier puff.
    const cJitter = 0.88 + rnd() * 0.24;
    puffAt(
      fol, centreBase, V(cx, y, cz),
      new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), rnd() * Math.PI * 2),
      R * 0.88, lod === 'far' ? 0.6 : 0.44, R * 0.88, col, cJitter,
    );
    // Drooping ring puffs around the tier edge (solid 3D, radial elongation).
    for (let k = 0; k < ringN; k++) {
      const a = (k / ringN) * Math.PI * 2 + rnd() * 0.5 + ti * 0.4;
      const radial = V(Math.cos(a), 0, Math.sin(a));
      const pos = V(cx, y - 0.38, cz).addScaledVector(radial, R * 0.72);
      const q = new THREE.Quaternion()
        .setFromAxisAngle(V(0, 1, 0), -a)
        .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -0.5));
      col.copy(deep).lerp(light, t * 0.85 + rnd() * 0.15);
      puffAt(fol, lo, pos, q, R * 0.62, 0.3, R * 0.4, col, 0.88 + rnd() * 0.24);
    }
  }
  return { geometry: mergeGrouped(trunk, fol), materials: [barkMat!, foliageMat!] };
}

/** Opaque depth material for tree builds (solid canopies — kept for API parity). */
const depthCache = new WeakMap<TreeBuild, THREE.MeshDepthMaterial>();
export function treeDepthMaterial(build: TreeBuild): THREE.MeshDepthMaterial {
  let m = depthCache.get(build);
  if (!m) {
    m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depthCache.set(build, m);
  }
  return m;
}
