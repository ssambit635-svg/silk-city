import * as THREE from 'three';
import { surface } from '../../render/kit/look.js';
import { CONFIG } from '../../config';

/*
 * Realistic procedural trees (v3 — dense-card foliage, the standard game
 * technique done at the right scale).
 *
 * Lessons from v1 (cards too big/sparse → confetti) and v2 (icosahedron
 * puffs → cartoon balls): the fix is MANY SMALL alpha-tested cards with
 * DENSE textures — 850 crossed blossom clusters of 0.3–0.6 m cards whose
 * canvas texture packs 100+ tiny five-petal flowers with a soft irregular
 * silhouette, so the crown reads as one soft photographic mass with sky
 * gaps at the rim. (The pink weeping trees were removed entirely per user
 * feedback — only the white blossom and pine kinds remain; former weeping
 * spots now grow blossom.) Pines use drooping needle-spray cards in crossed
 * pairs. Limbs are tapered bent tubes (3 levels) with the kit's CC0
 * `pine_bark` scan. Far LODs fall back to coarse solid puffs (invisible
 * technique at 150 m+). All textures are original canvas art generated at
 * boot; no photo/game asset is copied.
 *
 * Geometry groups: blossom/pine [bark, cards], weeping [bark, strands,
 * leaves] — one InstancedMesh per kind×variant×LOD = 2–3 draw calls.
 * Card materials get an alpha-tested depth material so shadows follow the
 * blossom shapes; a shared shader clock sways crowns (strands pendulum
 * from the crown, so their sway grows toward the tips).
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
  return (rnd() + rnd() + rnd()) / 1.5 - 1;
}
function randQuat(rnd: () => number): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * Math.PI, rnd() * Math.PI * 2, rnd() * Math.PI));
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

  quad(a: V3, b: V3, c: V3, d: V3, color: THREE.Color, uvRect: [number, number, number, number] = [0, 1, 0, 1]) {
    this.tri(a, b, c, color, [[uvRect[0], uvRect[2]], [uvRect[1], uvRect[2]], [uvRect[1], uvRect[3]]]);
    this.tri(a, c, d, color, [[uvRect[0], uvRect[2]], [uvRect[1], uvRect[3]], [uvRect[0], uvRect[3]]]);
  }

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

function mergeParts(parts: Builder[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const cat = (key: 'pos' | 'nor' | 'uv' | 'col') => parts.flatMap((b) => b[key]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(cat('pos'), 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(cat('nor'), 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(cat('uv'), 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cat('col'), 3));
  let off = 0;
  parts.forEach((b, i) => {
    geo.addGroup(off, b.vertexCount, i);
    off += b.vertexCount;
  });
  geo.computeBoundingSphere();
  return geo;
}

/* ---------------- far-LOD puffs (coarse solid masses, 150 m+) ---------------- */

interface PuffBase {
  pos: Float32Array;
  nor: Float32Array;
  uv: Float32Array;
  shade: Float32Array;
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

let puffLo: PuffBase | null = null;
function puffBase(): PuffBase {
  if (!puffLo) puffLo = makePuffBase(0, 17);
  return puffLo;
}

function puffAt(b: Builder, base: PuffBase, pos: V3, quat: THREE.Quaternion, sx: number, sy: number, sz: number, color: THREE.Color, jitter: number) {
  const m = new THREE.Matrix4().compose(pos, quat, V(sx, sy, sz));
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < base.count; i++) {
    p.set(base.pos[i * 3], base.pos[i * 3 + 1], base.pos[i * 3 + 2]).applyMatrix4(m);
    n.set(base.nor[i * 3], base.nor[i * 3 + 1], base.nor[i * 3 + 2]).applyMatrix3(nm).normalize();
    c.copy(color).multiplyScalar(jitter * (0.72 + base.shade[i] * 0.42));
    b.pos.push(p.x, p.y, p.z);
    b.nor.push(n.x, n.y, n.z);
    b.uv.push(base.uv[i * 2], base.uv[i * 2 + 1]);
    b.col.push(c.r, c.g, c.b);
  }
}

/* ---------------- canvas textures (original art, dense + soft-edged) ---------------- */

function sampleDisc(rnd: () => number, maxR: number, centreBias: number): [number, number, number] {
  const r = maxR * Math.pow(rnd(), centreBias);
  const a = rnd() * Math.PI * 2;
  return [128 + Math.cos(a) * r, 128 + Math.sin(a) * r, r / maxR];
}

function blossomTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(7717);
  // Leafy backing first (dark gaps between flowers).
  for (let i = 0; i < 40; i++) {
    const [x, y] = sampleDisc(rnd, 112, 0.7);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI * 2);
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(84,110,56,0.92)' : 'rgba(104,134,68,0.9)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 8 + rnd() * 7, 4 + rnd() * 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // ~125 small five-petal blossoms, sparse at the card rim.
  const cols = ['#ffffff', '#ffffff', '#fff6f9', '#f6e3ea', '#f2c6d6'];
  let placed = 0;
  let guard = 0;
  while (placed < 125 && guard++ < 700) {
    const [x, y, rf] = sampleDisc(rnd, 120, 0.62);
    if (rnd() > 1.22 - rf * 0.85) continue;
    const R = 8 + rnd() * 7.5;
    const base = cols[Math.floor(rnd() * cols.length)];
    const rot = rnd() * Math.PI * 2;
    for (let pIdx = 0; pIdx < 5; pIdx++) {
      const a = rot + (pIdx / 5) * Math.PI * 2;
      ctx.save();
      ctx.translate(x + Math.cos(a) * R * 0.52, y + Math.sin(a) * R * 0.52);
      ctx.rotate(a);
      ctx.fillStyle = base;
      ctx.globalAlpha = 0.97;
      ctx.beginPath();
      ctx.ellipse(R * 0.3, 0, R * 0.6, R * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#e79bb6';
    ctx.beginPath();
    ctx.arc(x, y, R * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c65d84';
    ctx.beginPath();
    ctx.arc(x, y, R * 0.15, 0, Math.PI * 2);
    ctx.fill();
    placed++;
  }
  // Tiny buds filling the gaps.
  ctx.fillStyle = '#f9ecf3';
  for (let i = 0; i < 50; i++) {
    const [x, y] = sampleDisc(rnd, 116, 0.7);
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(x, y, 1.6 + rnd() * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function needleTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = 128;
  cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(3311);
  const greens = ['#1e3324', '#27402e', '#324f38', '#3e5f44', '#2b4632', '#47684a'];
  for (let i = 0; i < 420; i++) {
    const x0 = 64 + (rnd() - 0.5) * 26;
    const len = 70 + rnd() * 175;
    const ang = Math.PI / 2 + (rnd() - 0.5) * 2.0;
    const x1 = x0 + Math.cos(ang) * len * 0.5;
    const y1 = 6 + Math.sin(ang) * len;
    ctx.strokeStyle = greens[Math.floor(rnd() * greens.length)];
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 1.5 + rnd() * 2.0;
    ctx.beginPath();
    ctx.moveTo(x0, 6);
    ctx.quadraticCurveTo(x0 + (x1 - x0) * 0.4, 6 + (y1 - 6) * 0.45, x1, y1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function blossomSilhouetteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(90210);
  const cols = ['#ffffff', '#fdf3f6', '#f6e3ea', '#f2c6d6', '#eac2d4'];
  for (let i = 0; i < 340; i++) {
    const r = 118 * Math.pow(rnd(), 0.55);
    const a = rnd() * Math.PI * 2;
    const x = 128 + Math.cos(a) * r;
    const y = 124 + Math.sin(a) * r * 0.78;
    if (rnd() > 1.25 - (r / 118) * 1.1) continue; // sparse rim
    const cr = 5 + rnd() * 11;
    const fade = clamp01(1.15 - (r / 118) * 0.9);
    ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
    ctx.globalAlpha = 0.5 * fade;
    ctx.beginPath();
    ctx.arc(x, y, cr * 1.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.85 * fade;
    ctx.beginPath();
    ctx.arc(x, y, cr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function pineSilhouetteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(615);
  const tiers = 9;
  for (let t = 0; t < tiers; t++) {
    const yTop = 16 + t * 25;
    const halfW = 118 - t * 10.5;
    const cx = 128 + (rnd() - 0.5) * 8;
    ctx.fillStyle = t % 2 ? '#263d2d' : '#2e4a36';
    ctx.beginPath();
    ctx.moveTo(cx - halfW * 0.24, yTop);
    ctx.lineTo(cx + halfW * 0.24, yTop);
    const steps = 16;
    for (let sIdx = 0; sIdx <= steps; sIdx++) {
      const fx = cx + halfW * 0.24 + ((halfW * 0.76) / steps) * sIdx;
      const fy = yTop + 17 + (1 - sIdx / steps) * 6 + rnd() * 9;
      ctx.lineTo(fx, fy);
    }
    for (let sIdx = steps; sIdx >= 0; sIdx--) {
      const fx = cx - halfW * 0.24 - ((halfW * 0.76) / steps) * sIdx;
      const fy = yTop + 17 + (1 - sIdx / steps) * 6 + rnd() * 9;
      ctx.lineTo(fx, fy);
    }
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------- materials + wind ---------------- */

let barkMat: THREE.Material | null = null;
let blossomCardMat: THREE.MeshStandardMaterial | null = null;
let needleCardMat: THREE.MeshStandardMaterial | null = null;
let puffMat: THREE.MeshStandardMaterial | null = null;
let blossomBillboardMat: THREE.MeshStandardMaterial | null = null;
let pineBillboardMat: THREE.MeshStandardMaterial | null = null;
const windMats: THREE.MeshStandardMaterial[] = [];

function patchWind(mat: THREE.MeshStandardMaterial, strength: number, key: string, mode: 'up' | 'hang') {
  mat.customProgramCacheKey = () => 'treecard3-' + key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeTime = { value: 0 };
    mat.userData.shader = shader;
    const bendExpr =
      mode === 'up'
        ? 'float swayBend = clamp( position.y / 9.0, 0.0, 1.0 );'
        : 'float swayBend = clamp( 1.0 - position.y / 7.5, 0.0, 1.0 );';
    shader.vertexShader = ('uniform float uTreeTime;\n' + shader.vertexShader).replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        vec3 ip = vec3(0.0);
        #ifdef USE_INSTANCING
          ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float swayPh = uTreeTime * 1.15 + ip.x * 0.35 + ip.z * 0.27;
        ${bendExpr}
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

function cardMaterial(map: THREE.Texture | null, alphaTest: number, strength: number, key: string, mode: 'up' | 'hang') {
  const mat = new THREE.MeshStandardMaterial({
    map: map ?? undefined,
    alphaTest: map ? alphaTest : 0,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.32,
  });
  patchWind(mat, strength, key, mode);
  return mat;
}

function ensureMats() {
  if (barkMat) return;
  const hasDoc = typeof document !== 'undefined';
  barkMat = hasDoc
    ? surface('pine_bark', { metres: 1.4, tint: '#ffffff', key: 'windisle-bark' })
    : new THREE.MeshStandardMaterial({ color: '#5d4230', roughness: 1 });
  blossomCardMat = cardMaterial(hasDoc ? blossomTexture() : null, 0.38, 0.07, 'blossom', 'up');
  needleCardMat = cardMaterial(hasDoc ? needleTexture() : null, 0.3, 0.045, 'needle', 'up');
  blossomBillboardMat = cardMaterial(hasDoc ? blossomSilhouetteTexture() : null, 0.5, 0.05, 'bb-blossom', 'up');
  pineBillboardMat = cardMaterial(hasDoc ? pineSilhouetteTexture() : null, 0.5, 0.04, 'bb-pine', 'up');
  puffMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.3 });
  patchWind(puffMat, 0.04, 'puff', 'up');
  puffBase();
}

/* ---------------- branch growth + cards ---------------- */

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

function cardQuad(b: Builder, center: V3, w: number, h: number, yaw: number, tiltX: number, color: THREE.Color) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, yaw, 0));
  const hw = w / 2;
  const hh = h / 2;
  const local: V3[] = [V(-hw, -hh, 0), V(hw, -hh, 0), V(hw, hh, 0), V(-hw, hh, 0)];
  const pts = local.map((p) => p.clone().applyQuaternion(q).add(center));
  b.quad(pts[0], pts[1], pts[2], pts[3], color);
}

/* ---------------- public builders ---------------- */

export interface TreeBuild {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

export type TreeLod = 'full' | 'mid' | 'far';

export function buildBlossomTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const lean = (rnd() - 0.5) * 0.5;
  const trunkTop = V(lean * 0.5, 3.3, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.25, 1.6, 0), trunkTop], [0.38, 0.28, 0.19], 7);
  const ends: BranchEnd[] = [];
  const maxDepth = lod === 'full' ? 3 : 2;
  const nStart = lod === 'full' ? 4 : 3;
  for (let i = 0; i < nStart; i++) {
    const a = (i / nStart) * Math.PI * 2 + rnd() * 0.9;
    const dir = V(Math.cos(a) * 0.55, 0.9 + rnd() * 0.3, Math.sin(a) * 0.55).normalize();
    grow(trunk, trunkTop.clone(), dir, 2.4 + rnd() * 0.6, 0.13, 0, maxDepth, rnd, ends, 0.6);
  }
  const white = new THREE.Color('#ffffff');
  const pink = new THREE.Color('#f2c6d6');
  const deepPink = new THREE.Color('#e3a7c2');
  const leafy = new THREE.Color('#9db87a');
  const col = new THREE.Color();
  if (lod === 'far') {
    const fol = new Builder();
    const base = puffBase();
    const centre = V(trunkTop.x, trunkTop.y + 2.6, trunkTop.z);
    for (let i = 0; i < 12; i++) {
      const off = V(gauss(rnd) * 2.2, gauss(rnd) * 1.2, gauss(rnd) * 2.2);
      col.copy(white).lerp(pink, rnd() * 0.7);
      const sc = 1.05 + rnd() * 0.6;
      puffAt(fol, base, centre.clone().add(off), randQuat(rnd), sc, sc * 0.72, sc * (0.85 + rnd() * 0.3), col, 0.9 + rnd() * 0.2);
    }
    return { geometry: mergeParts([trunk, fol]), materials: [barkMat!, puffMat!] };
  }
  // Dense crossed-card clusters at the branch ends (sparse at the rim).
  const cards = new Builder();
  const target = lod === 'full' ? CONFIG.veg.blossomClustersFull : CONFIG.veg.blossomClustersMid;
  let placed = 0;
  let guard = 0;
  while (placed < target && guard++ < target * 6) {
    const end = ends[Math.floor(rnd() * ends.length)];
    const off = V(gauss(rnd) * 1.8, gauss(rnd) * 1.2, gauss(rnd) * 1.8);
    const dn = Math.hypot(off.x / 1.8, off.y / 1.2, off.z / 1.8);
    if (rnd() > 1.2 - dn * 0.9) continue;
    const centre = end.pos.clone().add(off).addScaledVector(end.dir, 0.3);
    col.copy(white).lerp(pink, clamp01((1 - dn) * 0.5 + rnd() * 0.3));
    if (dn < 0.45) col.lerp(deepPink, 0.35);
    if (rnd() < 0.08) col.lerp(leafy, 0.5);
    col.multiplyScalar(0.9 + rnd() * 0.18);
    const size = 0.32 + rnd() * 0.26;
    const yaw = rnd() * Math.PI;
    const tilt = (rnd() - 0.5) * 0.9;
    for (let k = 0; k < 3; k++) {
      cardQuad(cards, centre, size, size * 0.9, yaw + (k * Math.PI) / 3 + (rnd() - 0.5) * 0.4, tilt + (rnd() - 0.5) * 0.5, col);
    }
    placed++;
  }
  return { geometry: mergeParts([trunk, cards]), materials: [barkMat!, blossomCardMat!] };
}

export function buildPineTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const leanX = (rnd() - 0.5) * 0.5;
  const leanZ = (rnd() - 0.5) * 0.5;
  const H = 10.5;
  trunk.tube(
    [V(0, -0.3, 0), V(leanX * 0.3, H * 0.35, leanZ * 0.3), V(leanX * 0.7, H * 0.7, leanZ * 0.7), V(leanX, H, leanZ)],
    [0.22, 0.16, 0.09, 0.02],
    6,
  );
  const deep = new THREE.Color('#2c4a34');
  const light = new THREE.Color('#4a7050');
  const col = new THREE.Color();
  if (lod === 'far') {
    const fol = new Builder();
    const base = puffBase();
    for (let ti = 0; ti < 6; ti++) {
      const t = ti / 5;
      const y = 2.2 + t * (H - 3.4);
      const R = 2.9 * (1 - t * 0.72);
      col.copy(deep).lerp(light, t * 0.8);
      puffAt(
        fol, base, V(leanX * (y / H), y, leanZ * (y / H)),
        new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), rnd() * Math.PI * 2),
        R * 0.95, 0.55, R * 0.95, col, 0.88 + rnd() * 0.24,
      );
    }
    return { geometry: mergeParts([trunk, fol]), materials: [barkMat!, puffMat!] };
  }
  // Drooping needle cards in crossed pairs, rings up the trunk.
  const cards = new Builder();
  const rings = lod === 'full' ? CONFIG.veg.pineRingsFull : CONFIG.veg.pineRingsMid;
  const perRing = lod === 'full' ? 12 : 9;
  const y0 = 1.9;
  const y1 = H - 0.8;
  for (let ri = 0; ri < rings; ri++) {
    const t = ri / (rings - 1);
    const y = y0 + (y1 - y0) * t;
    const cx = leanX * (y / H);
    const cz = leanZ * (y / H);
    const R = 2.9 * (1 - t * 0.72) * (0.92 + rnd() * 0.16);
    for (let k = 0; k < perRing; k++) {
      const a = (k / perRing) * Math.PI * 2 + rnd() * 0.5 + ri * 0.35;
      col.copy(deep).lerp(light, t * 0.7 + rnd() * 0.25).multiplyScalar(0.9 + rnd() * 0.25);
      // Main drooping card + a crossed partner card.
      for (const [angOff, lenK] of [[0, 1], [0.85, 0.8]] as const) {
        const aa = a + angOff;
        const dirH = V(Math.cos(aa), 0, Math.sin(aa));
        const tang = V(-Math.sin(aa), 0, Math.cos(aa));
        const RR = R * lenK * (0.85 + rnd() * 0.35);
        const P0 = V(cx, y + 0.32, cz).addScaledVector(dirH, RR * 0.3);
        const P1 = V(cx, y + 0.04, cz).addScaledVector(dirH, RR * 0.78);
        const P2 = V(cx, y - 0.58, cz).addScaledVector(dirH, RR * 1.12);
        const w0 = 0.3;
        const w1 = 0.36;
        const w2 = 0.13;
        const L0 = P0.clone().addScaledVector(tang, -w0 / 2);
        const R0 = P0.clone().addScaledVector(tang, w0 / 2);
        const L1 = P1.clone().addScaledVector(tang, -w1 / 2);
        const R1 = P1.clone().addScaledVector(tang, w1 / 2);
        const L2 = P2.clone().addScaledVector(tang, -w2 / 2);
        const R2 = P2.clone().addScaledVector(tang, w2 / 2);
        cards.quad(L0, R0, R1, L1, col, [0, 1, 0.5, 1]);
        cards.quad(L1, R1, R2, L2, col, [0, 1, 0, 0.5]);
      }
    }
  }
  return { geometry: mergeParts([trunk, cards]), materials: [barkMat!, needleCardMat!] };
}

/** LOW-preset distant trees: simple crossed silhouette billboards. */
export function buildBlossomBillboard(seed: number): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed * 31 + 7);
  const trunk = new Builder();
  const fol = new Builder();
  const lean = (rnd() - 0.5) * 0.5;
  const trunkTop = V(lean * 0.5, 3.3, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.25, 1.6, 0), trunkTop], [0.38, 0.28, 0.19], 7);
  const ends: BranchEnd[] = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + rnd() * 0.9;
    const dir = V(Math.cos(a) * 0.55, 0.9 + rnd() * 0.3, Math.sin(a) * 0.55).normalize();
    grow(trunk, trunkTop.clone(), dir, 2.2 + rnd() * 0.5, 0.12, 0, 1, rnd, ends, 0.6);
  }
  const centre = V(trunkTop.x, trunkTop.y + 2.5, trunkTop.z);
  const white = new THREE.Color('#ffffff');
  cardQuad(fol, centre, 7.4, 4.8, 0.4, 0, white);
  cardQuad(fol, centre, 7.4, 4.8, Math.PI / 2 + 0.4, 0, white);
  return { geometry: mergeParts([trunk, fol]), materials: [barkMat!, blossomBillboardMat!] };
}

export function buildPineBillboard(seed: number): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed * 31 + 11);
  const trunk = new Builder();
  const fol = new Builder();
  const leanX = (rnd() - 0.5) * 0.5;
  const leanZ = (rnd() - 0.5) * 0.5;
  const H = 10.5;
  trunk.tube(
    [V(0, -0.3, 0), V(leanX * 0.3, H * 0.35, leanZ * 0.3), V(leanX * 0.7, H * 0.7, leanZ * 0.7), V(leanX, H, leanZ)],
    [0.22, 0.16, 0.09, 0.02],
    6,
  );
  const centre = V(leanX * 0.55, 5.4, leanZ * 0.55);
  const white = new THREE.Color('#ffffff');
  cardQuad(fol, centre, 5.4, 9.4, 0.35, 0, white);
  cardQuad(fol, centre, 5.4, 9.4, Math.PI / 2 + 0.35, 0, white);
  return { geometry: mergeParts([trunk, fol]), materials: [barkMat!, pineBillboardMat!] };
}

/** Alpha-tested shadow depth material for a card build (cached per build). */
const depthCache = new WeakMap<TreeBuild, THREE.MeshDepthMaterial>();
export function treeDepthMaterial(build: TreeBuild): THREE.MeshDepthMaterial {
  let m = depthCache.get(build);
  if (!m) {
    const map = (build.materials[1] as THREE.MeshStandardMaterial | undefined)?.map ?? undefined;
    const params: THREE.MeshDepthMaterialParameters = {
      depthPacking: THREE.RGBADepthPacking,
      alphaTest: map ? 0.42 : 0,
    };
    if (map) params.map = map;
    m = new THREE.MeshDepthMaterial(params);
    depthCache.set(build, m);
  }
  return m;
}
