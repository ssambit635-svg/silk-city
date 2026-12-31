import * as THREE from 'three';
import { surface } from '../../render/kit/look.js';
import { CONFIG } from '../../config';

/*
 * Procedural realistic trees (original geometry + canvas-generated textures;
 * bark/rock scans come from the kit's CC0 surface()). No primitive blobs:
 * every tree is tapered bent branch tubes plus alpha-tested cards.
 *
 *   - Blossom: dark branching limbs with a sparse-edged crown of crossed
 *     blossom cards (white / pale pink, darker pink centres).
 *   - Weeping: wide limbs carrying hanging purple strand ribbons with soft
 *     green leaf cards between them.
 *   - Pine: thin trunk with 14–18 drooping rings of needle cards.
 *   - LOD 'mid' = fewer cards/branches; LOD 'far' = crossed silhouette
 *     billboards on a simple trunk (spec: full <60 m, mid 60–150 m,
 *     billboard beyond — distances are applied by the chunk/central bands).
 *
 * Geometry is merged per tree into two draw groups: [bark, cards], so one
 * InstancedMesh with a material array draws a whole forest type in 2 calls.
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

/* ---------------- geometry builder (non-indexed, groups by part) ---------------- */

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
    // a-b-c-d around; uvRect = [u0, u1, v0, v1]
    this.tri(a, b, c, color, [[uvRect[0], uvRect[2]], [uvRect[1], uvRect[2]], [uvRect[1], uvRect[3]]]);
    this.tri(a, c, d, color, [[uvRect[0], uvRect[2]], [uvRect[1], uvRect[3]], [uvRect[0], uvRect[3]]]);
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
    // Tip cap point.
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

function merge3(a: Builder, b: Builder, c: Builder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...a.pos, ...b.pos, ...c.pos], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([...a.nor, ...b.nor, ...c.nor], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([...a.uv, ...b.uv, ...c.uv], 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([...a.col, ...b.col, ...c.col], 3));
  geo.addGroup(0, a.vertexCount, 0);
  geo.addGroup(a.vertexCount, b.vertexCount, 1);
  geo.addGroup(a.vertexCount + b.vertexCount, c.vertexCount, 2);
  geo.computeBoundingSphere();
  return geo;
}

function mergeGrouped(trunk: Builder, cards: Builder): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([...trunk.pos, ...cards.pos], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([...trunk.nor, ...cards.nor], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([...trunk.uv, ...cards.uv], 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute([...trunk.col, ...cards.col], 3));
  geo.addGroup(0, trunk.vertexCount, 0);
  geo.addGroup(trunk.vertexCount, cards.vertexCount, 1);
  geo.computeBoundingSphere();
  return geo;
}

/* ---------------- canvas textures (original, generated at boot) ---------------- */

function blossomTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(7717);
  const petalCols = ['#ffffff', '#ffffff', '#fff5f8', '#f6e3ea', '#f2c6d6', '#f8dce8'];
  // A few green leaves behind the flowers.
  for (let i = 0; i < 26; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI * 2);
    ctx.fillStyle = rnd() < 0.5 ? 'rgba(94,122,62,0.85)' : 'rgba(116,146,78,0.8)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 7 + rnd() * 6, 3.5 + rnd() * 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // 12–20 blossoms, each 5 petals + darker pink centre.
  const n = 12 + Math.floor(rnd() * 8);
  for (let i = 0; i < n; i++) {
    const x = 16 + rnd() * 224;
    const y = 16 + rnd() * 224;
    const r = 14 + rnd() * 16;
    const base = petalCols[Math.floor(rnd() * petalCols.length)];
    const rot = rnd() * Math.PI * 2;
    for (let p = 0; p < 5; p++) {
      const a = rot + (p / 5) * Math.PI * 2;
      ctx.save();
      ctx.translate(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55);
      ctx.rotate(a);
      ctx.fillStyle = base;
      ctx.globalAlpha = 0.96;
      ctx.beginPath();
      ctx.ellipse(r * 0.35, 0, r * 0.52, r * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#d97b9c';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#a34a70';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.1, 0, Math.PI * 2);
    ctx.fill();
  }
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
  // Needle spray fanning downward from the top-centre of the card.
  for (let i = 0; i < 240; i++) {
    const x0 = 64 + (rnd() - 0.5) * 22;
    const len = 60 + rnd() * 170;
    const ang = Math.PI / 2 + (rnd() - 0.5) * 1.9; // mostly downward
    const x1 = x0 + Math.cos(ang) * len * 0.55;
    const y1 = 8 + Math.sin(ang) * len;
    const greens = ['#22392a', '#2c4a34', '#38543c', '#46684a', '#1d3125'];
    ctx.strokeStyle = greens[Math.floor(rnd() * greens.length)];
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.6 + rnd() * 1.8;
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

function pineSilhouetteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(991);
  const tiers = 9;
  for (let t = 0; t < tiers; t++) {
    const yTop = 18 + t * 24;
    const halfW = 118 - t * 10; // widest at the bottom
    const cx = 128 + (rnd() - 0.5) * 8;
    ctx.fillStyle = t % 2 ? '#263d2d' : '#2e4a36';
    ctx.beginPath();
    ctx.moveTo(cx - halfW * 0.25, yTop);
    ctx.lineTo(cx + halfW * 0.25, yTop);
    // Jagged drooping skirt.
    const steps = 16;
    for (let sIdx = 0; sIdx <= steps; sIdx++) {
      const fx = cx + halfW * 0.25 + ((halfW * 0.75) / steps) * sIdx;
      const fy = yTop + 16 + (1 - sIdx / steps) * 6 + rnd() * 9;
      ctx.lineTo(fx, fy);
    }
    for (let sIdx = steps; sIdx >= 0; sIdx--) {
      const fx = cx - halfW * 0.25 - ((halfW * 0.75) / steps) * sIdx;
      const fy = yTop + 16 + (1 - sIdx / steps) * 6 + rnd() * 9;
      ctx.lineTo(fx, fy);
    }
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function blossomSilhouetteTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cnv = document.createElement('canvas');
  cnv.width = cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const rnd = mulberry32(5150);
  const cols = ['#f7eef2', '#ffffff', '#f3dbe6', '#eec9da', '#e3b3c9'];
  for (let i = 0; i < 900; i++) {
    // Elliptical canopy blob, sparse at the rim.
    const a = rnd() * Math.PI * 2;
    const rr = Math.pow(rnd(), 0.65);
    const x = 128 + Math.cos(a) * rr * 112;
    const y = 118 + Math.sin(a) * rr * 82;
    if (rr > 0.82 && rnd() < 0.55) continue; // sky shows through the edges
    ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.ellipse(x, y, 3 + rnd() * 5, 2 + rnd() * 3.5, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------- materials (shared) ---------------- */

let barkMat: THREE.Material | null = null;
let blossomCardMat: THREE.MeshStandardMaterial | null = null;
let needleCardMat: THREE.MeshStandardMaterial | null = null;
let leafCardMat: THREE.MeshStandardMaterial | null = null;
let pineSilMat: THREE.Material | null = null;
let blossomSilMat: THREE.Material | null = null;
const windMats: THREE.MeshStandardMaterial[] = [];

function patchCardWind(mat: THREE.MeshStandardMaterial, strength: number, key: string) {
  mat.customProgramCacheKey = () => 'treecard-' + key;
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
        float swayBend = clamp( position.y / 7.0, 0.0, 1.0 );
        transformed.x += sin( swayPh ) * ${strength.toFixed(3)} * swayBend;
        transformed.z += cos( swayPh * 0.83 + 1.2 ) * ${(strength * 0.6).toFixed(3)} * swayBend;
      }`,
    );
  };
  windMats.push(mat);
}

/** Advances the shared crown/strand sway clock (called from the game loop). */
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
  blossomCardMat = new THREE.MeshStandardMaterial({
    map: hasDoc ? (blossomTexture() ?? undefined) : undefined,
    alphaTest: hasDoc ? 0.45 : 0,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.35,
  });
  patchCardWind(blossomCardMat, 0.06, 'blossom');
  needleCardMat = new THREE.MeshStandardMaterial({
    map: hasDoc ? (needleTexture() ?? undefined) : undefined,
    alphaTest: hasDoc ? 0.35 : 0,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.3,
  });
  patchCardWind(needleCardMat, 0.035, 'needle');
  leafCardMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0,
    envMapIntensity: 0.3,
  });
  patchCardWind(leafCardMat, 0.05, 'leaf');
  pineSilMat = new THREE.MeshStandardMaterial({
    map: hasDoc ? (pineSilhouetteTexture() ?? undefined) : undefined,
    alphaTest: hasDoc ? 0.5 : 0,
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0,
  });
  blossomSilMat = new THREE.MeshStandardMaterial({
    map: hasDoc ? (blossomSilhouetteTexture() ?? undefined) : undefined,
    alphaTest: hasDoc ? 0.5 : 0,
    side: THREE.DoubleSide,
    roughness: 0.95,
    metalness: 0,
  });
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
    // Random perpendicular spread.
    const rv = V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5);
    const perp = rv.clone().addScaledVector(dir, -rv.dot(dir));
    if (perp.lengthSq() < 1e-4) perp.set(1, 0, 0);
    perp.normalize();
    const ang = spread * (0.6 + rnd() * 0.7);
    const nd = dir.clone().multiplyScalar(Math.cos(ang)).addScaledVector(perp, Math.sin(ang));
    nd.y += 0.12; // branches reach for light
    nd.normalize();
    grow(b, p1.clone().lerp(p2, 0.35 + rnd() * 0.3), nd, len * (0.62 + rnd() * 0.16), radius * 0.6, depth + 1, maxDepth, rnd, ends, spread);
  }
}

function cardQuad(
  b: Builder,
  center: V3,
  w: number,
  h: number,
  yaw: number,
  tiltX: number,
  color: THREE.Color,
) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, yaw, 0));
  const hw = w / 2;
  const hh = h / 2;
  const local: V3[] = [V(-hw, -hh, 0), V(hw, -hh, 0), V(hw, hh, 0), V(-hw, hh, 0)];
  const pts = local.map((p) => p.clone().applyQuaternion(q).add(center));
  b.quad(pts[0], pts[1], pts[2], pts[3], color);
}

function gauss(rnd: () => number) {
  return (rnd() + rnd() + rnd()) / 1.5 - 1; // -1..1, centre-weighted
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
  const cards = new Builder();
  const lean = (rnd() - 0.5) * 0.5;
  const trunkTop = V(lean * 0.4, 2.6, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.2, 1.2, 0), trunkTop], [0.3, 0.22, 0.15], 7);
  const ends: BranchEnd[] = [];
  const maxDepth = lod === 'full' ? 3 : 2;
  const nStart = lod === 'full' ? 4 : 3;
  for (let i = 0; i < nStart; i++) {
    const a = (i / nStart) * Math.PI * 2 + rnd() * 0.9;
    const dir = V(Math.cos(a) * 0.55, 0.85 + rnd() * 0.3, Math.sin(a) * 0.55).normalize();
    grow(trunk, trunkTop.clone(), dir, 1.9 + rnd() * 0.5, 0.11, 0, maxDepth, rnd, ends, 0.6);
  }
  if (lod === 'far') {
    // Crossed silhouette billboards over a simple crown volume.
    const sil = new Builder();
    const c = V(lean * 0.4, 4.6, 0);
    cardQuad(sil, c, 5.6, 3.6, 0.3, 0, new THREE.Color('#ffffff'));
    cardQuad(sil, c, 5.6, 3.6, Math.PI / 2 + 0.3, 0, new THREE.Color('#ffffff'));
    return { geometry: mergeGrouped(trunk, sil), materials: [barkMat!, blossomSilMat!] };
  }
  // Crown clusters at (and beyond) the branch ends.
  const target = lod === 'full' ? CONFIG.veg.blossomClustersFull : CONFIG.veg.blossomClustersMid;
  const white = new THREE.Color('#ffffff');
  const pinkDeep = new THREE.Color('#e9b7cb');
  const tmp = new THREE.Color();
  let placed = 0;
  let guard = 0;
  while (placed < target && guard++ < target * 6) {
    const end = ends[Math.floor(rnd() * ends.length)];
    const spread = V(1.5, 1.05, 1.5);
    const off = V(gauss(rnd) * spread.x, gauss(rnd) * spread.y, gauss(rnd) * spread.z);
    const dn = Math.hypot(off.x / spread.x, off.y / spread.y, off.z / spread.z);
    if (rnd() > 1.15 - dn * 0.85) continue; // sparse at the outer edges
    const center = end.pos.clone().add(off).addScaledVector(end.dir, 0.35);
    // Darker pink toward each cluster core, white at the fringe.
    tmp.copy(white).lerp(pinkDeep, (1 - dn) * 0.55).multiplyScalar(0.9 + rnd() * 0.18);
    const size = (lod === 'full' ? 0.55 : 0.85) + rnd() * 0.45;
    const yaw = rnd() * Math.PI;
    const tilt = (rnd() - 0.5) * 0.8;
    cardQuad(cards, center, size, size * 0.85, yaw, tilt, tmp);
    if (lod === 'full') cardQuad(cards, center, size, size * 0.85, yaw + Math.PI / 2, tilt, tmp);
    placed++;
  }
  return { geometry: mergeGrouped(trunk, cards), materials: [barkMat!, blossomCardMat!] };
}

export function buildWeepingTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const cards = new Builder();
  const leaves = new Builder();
  const lean = (rnd() - 0.5) * 0.6;
  const trunkTop = V(lean * 0.4, 2.8, (rnd() - 0.5) * 0.4);
  trunk.tube([V(0, -0.3, 0), V(lean * 0.2, 1.4, 0), trunkTop], [0.32, 0.23, 0.16], 7);
  const ends: BranchEnd[] = [];
  const maxDepth = lod === 'full' ? 2 : 1;
  const nStart = lod === 'full' ? 5 : 4;
  for (let i = 0; i < nStart; i++) {
    const a = (i / nStart) * Math.PI * 2 + rnd() * 0.8;
    const dir = V(Math.cos(a) * 0.85, 0.55 + rnd() * 0.25, Math.sin(a) * 0.85).normalize();
    grow(trunk, trunkTop.clone(), dir, 2.4 + rnd() * 0.7, 0.12, 0, maxDepth, rnd, ends, 0.75);
  }
  if (lod === 'far') {
    const sil = new Builder();
    const c = V(lean * 0.4, 4.4, 0);
    cardQuad(sil, c, 6.2, 4.2, 0.5, 0, new THREE.Color('#ffffff'));
    cardQuad(sil, c, 6.2, 4.2, Math.PI / 2 + 0.5, 0, new THREE.Color('#ffffff'));
    return { geometry: mergeGrouped(trunk, sil), materials: [barkMat!, blossomSilMat!] };
  }
  // Hanging strands from branch ends + crown rim anchors.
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
    const r = 1.8 + rnd() * 1.9;
    anchors.push({
      pos: V(trunkTop.x + Math.cos(a) * r, trunkTop.y + 1.6 + rnd() * 0.9, trunkTop.z + Math.sin(a) * r),
      out: V(Math.cos(a), 0, Math.sin(a)),
    });
  }
  const topCol = new THREE.Color('#c58ae0');
  const botCol = new THREE.Color('#8a4fc4');
  const tmp = new THREE.Color();
  const segs = lod === 'full' ? 5 : 3;
  for (const an of anchors.slice(0, targetStrands)) {
    const yaw = rnd() * Math.PI;
    const right = V(Math.cos(yaw), 0, -Math.sin(yaw));
    const len = 1.7 + rnd() * 1.6;
    const bow = 0.25 + rnd() * 0.35;
    const jitter = 0.88 + rnd() * 0.24;
    let prevL: V3 | null = null;
    let prevR: V3 | null = null;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const c = an.pos.clone()
        .addScaledVector(an.out, Math.sin(t * Math.PI * 0.55) * bow)
        .add(V(0, -len * t, 0));
      const wdt = (0.5 - t * 0.34) * (0.85 + rnd() * 0.1);
      const L = c.clone().addScaledVector(right, -wdt / 2);
      const R = c.clone().addScaledVector(right, wdt / 2);
      tmp.copy(topCol).lerp(botCol, t).multiplyScalar(jitter);
      if (prevL && prevR) {
        cards.quad(prevL, prevR, R, L, tmp, [0, 1, 1 - t, 1 - (t - 1 / segs)]);
      }
      prevL = L;
      prevR = R;
    }
  }
  // Soft green leaves between the strands.
  const leafCols = [new THREE.Color('#7fae56'), new THREE.Color('#6d9a49'), new THREE.Color('#93bd68')];
  const leafN = lod === 'full' ? 52 : 24;
  for (let i = 0; i < leafN; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 0.8 + rnd() * 2.8;
    const c = V(trunkTop.x + Math.cos(a) * r, trunkTop.y + 0.9 + rnd() * 1.5, trunkTop.z + Math.sin(a) * r);
    cardQuad(leaves, c, 0.55 + rnd() * 0.3, 0.45 + rnd() * 0.25, rnd() * Math.PI, (rnd() - 0.5) * 0.9, leafCols[i % 3]);
  }
  return { geometry: merge3(trunk, cards, leaves), materials: [barkMat!, blossomCardMat!, leafCardMat!] };
}

export function buildPineTree(seed: number, lod: TreeLod): TreeBuild {
  ensureMats();
  const rnd = mulberry32(seed);
  const trunk = new Builder();
  const cards = new Builder();
  const leanX = (rnd() - 0.5) * 0.5;
  const leanZ = (rnd() - 0.5) * 0.5;
  const H = 8.4;
  trunk.tube(
    [V(0, -0.3, 0), V(leanX * 0.3, H * 0.35, leanZ * 0.3), V(leanX * 0.7, H * 0.7, leanZ * 0.7), V(leanX, H, leanZ)],
    [0.17, 0.12, 0.07, 0.02],
    6,
  );
  if (lod === 'far') {
    const sil = new Builder();
    const c = V(leanX * 0.55, H * 0.52, leanZ * 0.55);
    cardQuad(sil, c, 4.4, 7.6, 0.4, 0, new THREE.Color('#ffffff'));
    cardQuad(sil, c, 4.4, 7.6, Math.PI / 2 + 0.4, 0, new THREE.Color('#ffffff'));
    return { geometry: mergeGrouped(trunk, sil), materials: [barkMat!, pineSilMat!] };
  }
  // Drooping card rings (full: 16 rings, mid: 9).
  const rings = lod === 'full' ? CONFIG.veg.pineRingsFull : CONFIG.veg.pineRingsMid;
  const perRing = lod === 'full' ? 9 : 7;
  const y0 = 1.7;
  const y1 = H - 0.7;
  const deep = new THREE.Color('#2c4a34');
  const light = new THREE.Color('#57755a');
  const tmp = new THREE.Color();
  for (let ri = 0; ri < rings; ri++) {
    const t = ri / (rings - 1); // 0 bottom .. 1 top
    const y = y0 + (y1 - y0) * t;
    const cx = leanX * (y / H);
    const cz = leanZ * (y / H);
    const ringR = 2.35 * (1 - t * 0.72) * (0.92 + rnd() * 0.16);
    for (let k = 0; k < perRing; k++) {
      const a = (k / perRing) * Math.PI * 2 + rnd() * 0.5 + ri * 0.35;
      const dirH = V(Math.cos(a), 0, Math.sin(a));
      const tang = V(-Math.sin(a), 0, Math.cos(a));
      const jitter = 0.85 + rnd() * 0.35;
      const R = ringR * jitter;
      const P0 = V(cx, y + 0.34, cz).addScaledVector(dirH, R * 0.32);
      const P1 = V(cx, y + 0.06, cz).addScaledVector(dirH, R * 0.78);
      const P2 = V(cx, y - 0.52, cz).addScaledVector(dirH, R * 1.08);
      const w0 = 0.34;
      const w1 = 0.4;
      const w2 = 0.16;
      tmp.copy(deep).lerp(light, rnd() * 0.55).multiplyScalar(0.9 + rnd() * 0.2);
      const L0 = P0.clone().addScaledVector(tang, -w0 / 2);
      const R0 = P0.clone().addScaledVector(tang, w0 / 2);
      const L1 = P1.clone().addScaledVector(tang, -w1 / 2);
      const R1 = P1.clone().addScaledVector(tang, w1 / 2);
      const L2 = P2.clone().addScaledVector(tang, -w2 / 2);
      const R2 = P2.clone().addScaledVector(tang, w2 / 2);
      cards.quad(L0, R0, R1, L1, tmp, [0, 1, 0.5, 1]);
      cards.quad(L1, R1, R2, L2, tmp, [0, 1, 0, 0.5]);
    }
  }
  return { geometry: mergeGrouped(trunk, cards), materials: [barkMat!, needleCardMat!] };
}

/** Alpha-tested shadow depth material for a tree build (cached per build). */
const depthCache = new WeakMap<TreeBuild, THREE.MeshDepthMaterial>();
export function treeDepthMaterial(build: TreeBuild): THREE.MeshDepthMaterial {
  let m = depthCache.get(build);
  if (!m) {
    const map = (build.materials[1] as THREE.MeshStandardMaterial | undefined)?.map ?? undefined;
    const params: THREE.MeshDepthMaterialParameters = {
      depthPacking: THREE.RGBADepthPacking,
      alphaTest: map ? 0.45 : 0,
    };
    if (map) params.map = map;
    m = new THREE.MeshDepthMaterial(params);
    depthCache.set(build, m);
  }
  return m;
}
