import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/* World layout, in metres. Roads run along node lines, blocks sit between them. */
export const N = 7;
export const PITCH = 90;
export const HALF = (N * PITCH) / 2;
export const ROAD_HALF = 9;
export const BLOCK_HALF = PITCH / 2 - ROAD_HALF;
export const EDGE = HALF + 10;
export const BRIDGE_Z = 45;
export const BRIDGE_END = 642;
export const nodePos = (i: number) => -HALF + i * PITCH;
export const blockPos = (i: number) => -HALF + PITCH / 2 + i * PITCH;

export type Box = { x0: number; x1: number; z0: number; z1: number; h: number; small?: boolean };

let seed = 90210;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const rr = (a: number, b: number) => a + rnd() * (b - a);
const choose = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];

/* ---------- shared toon materials ---------- */
const ramp = new THREE.DataTexture(new Uint8Array([95, 165, 225, 255]), 4, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;
export const toon = (p: THREE.MeshToonMaterialParameters = {}) => new THREE.MeshToonMaterial({ gradientMap: ramp, ...p });
export const plainMat = toon({ vertexColors: true });

/** Bake a colour into a geometry so many parts can be merged into one mesh. */
export function paint(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(arr, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
export const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs, false)!;

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, srgb = true) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------- facade textures: 8 x 8 window bays each ---------- */
type Style = 'brick' | 'stone' | 'glass' | 'deco';
function facade(wall: string, trim: string, glass: string, style: Style) {
  const lit = Array.from({ length: 64 }, () => rnd() < (style === 'glass' ? 0.1 : 0.16));
  /* glass rect per tile — shared by the colour map and the emissive map */
  const glassRect = (i: number, j: number): [number, number, number, number] => {
    const x = i * 64, y = j * 64;
    if (style === 'glass') return [x + 4, y + 4, 56, 46];
    if (style === 'deco') return [x + 22, y + 11, 20, 42];
    if (style === 'stone') return [x + 18, y + 12, 28, 40];
    return [x + 18, y + 14, 28, 36];
  };
  const map = canvasTex(512, 512, (c) => {
    c.fillStyle = wall;
    c.fillRect(0, 0, 512, 512);
    if (style === 'brick') {
      for (let y = 0; y < 512; y += 8)
        for (let x = 0; x < 512; x += 16) {
          c.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '255,210,180'},${0.05 + rnd() * 0.13})`;
          c.fillRect(x + ((y / 8) % 2) * 8, y, 15, 7);
        }
      c.fillStyle = 'rgba(30,18,16,.16)';
      for (let y = 0; y < 512; y += 8) c.fillRect(0, y, 512, 1);
    }
    if (style === 'stone') {
      c.strokeStyle = 'rgba(52,40,58,.28)'; c.lineWidth = 2;
      for (let y = 0; y <= 512; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(512, y); c.stroke(); }
      for (let r2 = 0; r2 < 16; r2++) for (let x = (r2 % 2) * 64; x < 512; x += 128) { c.beginPath(); c.moveTo(x, r2 * 32); c.lineTo(x, r2 * 32 + 32); c.stroke(); }
    }
    for (let j = 0; j < 8; j++)
      for (let i = 0; i < 8; i++) {
        const x = i * 64, y = j * 64;
        const [gx, gy, gw, gh] = glassRect(i, j);
        if (style === 'glass') {
          const g = c.createLinearGradient(x, y, x + 64, y + 64);
          g.addColorStop(0, glass); g.addColorStop(1, wall);
          c.fillStyle = g; c.fillRect(gx, gy, gw, gh);
          if (lit[j * 8 + i]) { c.fillStyle = 'rgba(255,190,100,.75)'; c.fillRect(gx + 3, gy + 3, gw - 6, gh - 6); }
          c.fillStyle = 'rgba(255,255,255,.16)';
          c.beginPath(); c.moveTo(gx + 6, gy + gh); c.lineTo(gx + 30, gy); c.lineTo(gx + 44, gy); c.lineTo(gx + 20, gy + gh); c.fill();
          c.fillStyle = '#1d2c3a';
          c.fillRect(gx - 2, gy - 2, gw + 4, 3); c.fillRect(gx - 2, gy + gh - 1, gw + 4, 3);
          c.fillRect(gx - 2, gy, 3, gh); c.fillRect(gx + gw - 1, gy, 3, gh);
          c.fillRect(gx, gy + gh * 0.52, gw, 2);
          c.fillStyle = 'rgba(18,30,44,.55)';
          c.fillRect(gx, gy + gh - 9, gw, 9);
          c.fillRect(gx + 8, gy + gh - 6, 10, 2); c.fillRect(gx + gw - 18, gy + gh - 6, 10, 2);
          continue;
        }
        const wx = gx - 3, wy = gy - 3, ww = gw + 6, wh = gh + 6;
        /* recessed opening: dark reveal, stone lintel + sill, shadow beneath */
        c.fillStyle = '#241f38'; c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        c.fillStyle = trim;
        c.fillRect(wx - 5, wy - 8, ww + 10, 6);
        c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(wx - 5, wy - 2, ww + 10, 2);
        c.fillStyle = trim; c.fillRect(wx - 5, wy + wh + 2, ww + 10, 5);
        c.fillStyle = 'rgba(255,255,255,.5)'; c.fillRect(wx - 5, wy + wh + 2, ww + 10, 2);
        c.fillStyle = 'rgba(0,0,0,.3)'; c.fillRect(wx - 5, wy + wh + 7, ww + 10, 3);
        if (style === 'stone') {
          c.fillStyle = trim;
          c.fillRect(wx - 6, wy - 2, 4, wh + 4); c.fillRect(wx + ww + 2, wy - 2, 4, wh + 4);
          c.fillStyle = 'rgba(0,0,0,.22)';
          c.fillRect(wx + ww + 2, wy - 2, 2, wh + 4);
          c.strokeStyle = 'rgba(70,52,66,.5)'; c.lineWidth = 2;
          c.strokeRect(wx - 2, gy + gh + 5, ww + 4, 6);
        }
        if (style === 'deco') {
          const pg = c.createLinearGradient(x, 0, x + 14, 0);
          pg.addColorStop(0, 'rgba(255,246,224,.5)'); pg.addColorStop(1, 'rgba(255,246,224,0)');
          c.fillStyle = pg; c.fillRect(x, y, 14, 64);
          c.fillStyle = 'rgba(60,44,60,.35)'; c.fillRect(x + 12, y, 3, 64);
          c.strokeStyle = '#caa15e'; c.lineWidth = 2.5;
          c.beginPath();
          const cy2 = gy + gh + 5;
          c.moveTo(wx - 2, cy2); c.lineTo(wx + ww / 2, cy2 - 6); c.lineTo(wx + ww + 2, cy2);
          c.stroke();
        }
        /* glass: sky gradient, mullions, reflection, occasional curtain */
        const gg = c.createLinearGradient(0, gy, 0, gy + gh);
        gg.addColorStop(0, glass); gg.addColorStop(1, '#31445e');
        c.fillStyle = gg; c.fillRect(gx, gy, gw, gh);
        c.save(); c.beginPath(); c.rect(gx, gy, gw, gh); c.clip();
        c.fillStyle = 'rgba(255,255,255,.20)';
        c.beginPath(); c.moveTo(gx + 3, gy + gh * 0.7); c.lineTo(gx + gw * 0.55, gy); c.lineTo(gx + gw * 0.8, gy); c.lineTo(gx + gw * 0.25, gy + gh * 0.7); c.fill();
        c.fillStyle = 'rgba(12,16,30,.30)'; c.fillRect(gx, gy + gh * 0.72, gw, gh * 0.28);
        if (style === 'brick' && (i * 8 + j) % 7 === 3) {
          c.fillStyle = 'rgba(236,224,200,.92)';
          c.fillRect(gx, gy, gw, gh * 0.42);
          c.fillStyle = 'rgba(180,120,110,.55)';
          for (let a = 0; a < 4; a++) { c.beginPath(); c.arc(gx + (a + 0.5) * (gw / 4), gy + gh * 0.42, gw / 8, 0, Math.PI); c.fill(); }
        }
        c.restore();
        c.fillStyle = '#2b2740';
        c.fillRect(gx + gw / 2 - 1, gy, 3, gh);
        c.fillRect(gx, gy + gh * (style === 'deco' ? 0.3 : 0.42), gw, 3);
        c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(x, y + 62, 64, 2);
        c.fillStyle = 'rgba(0,0,0,.18)'; c.fillRect(x, y + 60, 64, 2);
      }
  });
  const emissiveMap = canvasTex(512, 512, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 512, 512);
    lit.forEach((on, k) => {
      if (!on) return;
      const [gx, gy, gw, gh] = glassRect(k % 8, Math.floor(k / 8));
      c.fillStyle = style === 'glass' ? '#ffc06a' : '#ffb65c';
      c.fillRect(gx, gy, gw, gh);
    });
  });
  return toon({ map, emissiveMap, emissive: '#ffffff', emissiveIntensity: 0.75, vertexColors: true });
}

export type City = {
  blocks: Box[][];
  extras: Box[];
  parkBlocks: Set<number>;
  mapCanvas: HTMLCanvasElement;
  update: (t: number, axis: SignalState, night?: number) => void;
};
export type SignalState = { x: 'g' | 'y' | 'r'; z: 'g' | 'y' | 'r' };

export function buildCity(scene: THREE.Scene, renderer?: THREE.WebGLRenderer): City {
  seed = 90210;
  const mats: Record<string, THREE.Material> = {
    plain: plainMat,
    red: facade('#b4553f', '#ecd3b0', '#6f8fb0', 'brick'),
    brown: facade('#7d4a45', '#c99b7c', '#7796ab', 'brick'),
    tan: facade('#d39a62', '#f4dfb9', '#5f86a6', 'brick'),
    cream: facade('#e5cfae', '#fbeccf', '#5d7ea6', 'stone'),
    grey: facade('#a99fb3', '#ddd3dd', '#577a9d', 'stone'),
    blue: facade('#3e78a8', '#cfe3ea', '#91d3e2', 'glass'),
    teal: facade('#2f8286', '#d8e8d8', '#8fe0cb', 'glass'),
    violet: facade('#66529a', '#e3cfe6', '#d59ed0', 'glass'),
  };
  const facadeMats = Object.values(mats) as THREE.MeshToonMaterial[];
  const shopNames = ['RAMEN', 'SUSHI', 'MANGA', 'ARCADE', 'NEKO CAFE', 'SODA', 'BONSAI', 'KARAOKE'];
  const shopCols = ['#e8604c', '#2d8a86', '#efac3d', '#5b4b9a', '#c7486b', '#3f78b5', '#5b9a55', '#d9773b'];
  mats.shop = toon({
    vertexColors: true,
    emissive: '#ffffff',
    emissiveIntensity: 0.22,
    map: canvasTex(2048, 128, (c) => {
      shopNames.forEach((s, i) => {
        const x = i * 256;
        c.fillStyle = '#3a3047'; c.fillRect(x, 0, 256, 128);
        c.fillStyle = shopCols[i]; c.fillRect(x + 6, 4, 244, 34);
        c.fillStyle = '#fff3dc'; c.font = '900 27px sans-serif'; c.textAlign = 'center';
        c.fillText(s, x + 128, 31);
        c.fillStyle = '#ffd99b'; c.fillRect(x + 12, 58, 150, 58);
        c.fillStyle = '#7fb0b8'; c.fillRect(x + 180, 56, 58, 72);
        for (let k = 0; k < 9; k++) {
          c.fillStyle = k % 2 ? '#fff3dc' : shopCols[i];
          c.fillRect(x + 6 + k * 27.1, 40, 27.2, 14);
        }
        c.fillStyle = 'rgba(80,45,80,.45)';
        for (let k = 0; k < 5; k++) c.fillRect(x + 22 + k * 28, 84 + (k % 2) * 10, 17, 32);
      });
    }),
  });
  (mats.shop as THREE.MeshToonMaterial).emissiveMap = (mats.shop as THREE.MeshToonMaterial).map;
  /* standard-material buckets: real glass/metal response to sun + sky env */
  mats.metal = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.72, roughness: 0.42, envMapIntensity: 0.9 });
  mats.shopglass = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.8, roughness: 0.14, envMapIntensity: 1.25 });
  mats.trimglow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  mats.pool = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false });
  if (renderer) {
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      (mats.metal as THREE.MeshStandardMaterial).envMap = envTex;
      (mats.shopglass as THREE.MeshStandardMaterial).envMap = envTex;
      pmrem.dispose();
    } catch { /* glass falls back to plain sun specular */ }
  }
  const batch: Record<string, THREE.BufferGeometry[]> = {};
  const add = (m: string, g: THREE.BufferGeometry) => (batch[m] ??= []).push(g);
  const blocks: Box[][] = Array.from({ length: N * N }, () => []);
  const extras: Box[] = [];
  const parkBlocks = new Set<number>([1 * N + 4, 5 * N + 1]);

  const box = (x: number, y: number, z: number, w: number, h: number, d: number, col: THREE.ColorRepresentation) =>
    add('plain', paint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), col));
  const cyl = (x: number, y: number, z: number, r0: number, r1: number, h: number, col: THREE.ColorRepresentation, s = 10) =>
    add('plain', paint(new THREE.CylinderGeometry(r1, r0, h, s).translate(x, y + h / 2, z), col));

  /** Convex tower with window bays that always line up with its corners. */
  function prism(m: string, pts: [number, number][], y: number, h: number) {
    const pos: number[] = [], uv: number[] = [], nor: number[] = [];
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const shop = m === 'shop';
    const off = Math.floor(rnd() * 8) / 8;
    const v1 = shop ? 1 : Math.max(1, Math.round(h / 3.6)) / 8;
    for (let i = 0; i < pts.length; i++) {
      let a = pts[i], b = pts[(i + 1) % pts.length];
      let nx = b[1] - a[1], nz = -(b[0] - a[0]);
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) {
        [a, b] = [b, a]; nx = -nx; nz = -nz;
      }
      const len = Math.hypot(nx, nz); nx /= len; nz /= len;
      const u1 = off + Math.max(1, Math.round(len / (shop ? 8 : 3.8))) / 8;
      pos.push(b[0], y, b[1], a[0], y, a[1], a[0], y + h, a[1], b[0], y, b[1], a[0], y + h, a[1], b[0], y + h, b[1]);
      uv.push(off, 0, u1, 0, u1, v1, off, 0, u1, v1, off, v1);
      for (let k = 0; k < 6; k++) nor.push(nx, 0, nz);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    add(m, paint(g, m === 'plain' ? '#ecd6b4' : '#ffffff'));
    // roof
    const rp: number[] = [], rn: number[] = [], ru: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      let a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a[1] - cz) * (b[0] - cx) - (a[0] - cx) * (b[1] - cz) < 0) [a, b] = [b, a];
      rp.push(cx, y + h, cz, a[0], y + h, a[1], b[0], y + h, b[1]);
      rn.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      ru.push(0, 0, 0, 0, 0, 0);
    }
    const r = new THREE.BufferGeometry();
    r.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    r.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3));
    r.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
    add('plain', paint(r, '#8a7680'));
  }
  const rect = (x: number, z: number, w: number, d: number): [number, number][] => [
    [x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2],
  ];
  const solid = (b: number, x: number, z: number, w: number, d: number, h: number, small = false) =>
    blocks[b].push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h, small });
  const beacons: THREE.Vector3[] = [];
  /* instanced detail collected during layout, built once at the end */
  const glassXforms: THREE.Matrix4[] = [], litXforms: THREE.Matrix4[] = [];
  const lampXforms: { x: number; z: number; yaw: number }[] = [];
  const bolXforms: THREE.Matrix4[] = [];
  /** Curtain-wall glass panes for a tower prism: real geometry proud of the
   *  textured mullion grid behind, ~1 in 11 panes flagged to glow at night. */
  const glassCurWall = (pts: [number, number][], y0: number, h: number) => {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const floors = Math.floor(h / 3.6);
    pts.forEach((a, ei) => {
      const b = pts[(ei + 1) % pts.length];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const L = Math.hypot(dx, dz); dx /= L; dz /= L;
      let nx = dz, nz = -dx;
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      const bays = Math.max(1, Math.round(L / 3.4)), pw = L / bays - 0.24;
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(nx, nz));
      for (let i = 0; i < bays; i++) {
        const along = -L / 2 + ((i + 0.5) * L) / bays;
        const px = (a[0] + b[0]) / 2 + dx * along + nx * 0.09;
        const pz = (a[1] + b[1]) / 2 + dz * along + nz * 0.09;
        for (let f = 0; f < floors; f++) {
          const m = new THREE.Matrix4().compose(new THREE.Vector3(px, y0 + f * 3.6 + 1.85, pz), q, new THREE.Vector3(pw, 3.05, 1));
          ((i * 7 + f * 13 + ei * 3) % 11 === 0 ? litXforms : glassXforms).push(m);
        }
      }
    });
  };

  /* ---------- props ---------- */
  function tree(b: number, x: number, z: number, s = 1) {
    cyl(x, 0.1, z, 0.22 * s, 0.14 * s, 2.7 * s, '#75503f', 6);
    const cols = ['#e79a3e', '#d9793a', '#7fa04a', '#94ab4d'];
    const pinks = ['#f4a9c4', '#f7c3d9', '#f9c8d8'];
    const hash = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
    const col = hash < 0.42 ? pinks[Math.floor(hash * 37) % pinks.length] : choose(cols);
    for (let k = 0; k < 4; k++) {
      const g = new THREE.IcosahedronGeometry(rr(1, 1.5) * s, 1);
      g.translate(x + rr(-0.9, 0.9) * s, (3.3 + rr(0, 1.7)) * s, z + rr(-0.9, 0.9) * s);
      add('plain', paint(g, new THREE.Color(col).offsetHSL(0, 0, rr(-0.04, 0.05))));
    }
    solid(b, x, z, 0.4, 0.4, 3, true);
  }
  function lamp(b: number, x: number, z: number, dx: number, dz: number) {
    lampXforms.push({ x, z, yaw: Math.atan2(dx, dz) });
    add('pool', paint(new THREE.CircleGeometry(2.7, 18).rotateX(-Math.PI / 2).translate(x + dx * 1.8, 0.045, z + dz * 1.8), '#ffc978'));
    solid(b, x, z, 0.3, 0.3, 6, true);
  }
  function waterTank(x: number, y: number, z: number) {
    for (const [a2, c2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(x + a2, y, z + c2, 0.22, 2, 0.22, '#4c3a44');
    for (const s of [-1, 1]) {
      add('plain', paint(new THREE.BoxGeometry(0.12, 2.7, 0.12).rotateZ(0.62).translate(x, y + 1, z + s), '#4c3a44'));
      add('plain', paint(new THREE.BoxGeometry(0.12, 2.7, 0.12).rotateX(0.62).translate(x + s, y + 1, z), '#4c3a44'));
    }
    /* stave barrel with per-plank tone variation + steel bands */
    for (let k = 0; k < 12; k++) {
      const a2 = (k / 12) * Math.PI * 2;
      const g = new THREE.BoxGeometry(0.88, 3, 0.14).rotateY(-a2 + Math.PI / 2).translate(x + Math.cos(a2) * 1.62, y + 3.5, z + Math.sin(a2) * 1.62);
      add('plain', paint(g, k % 2 ? '#96604a' : '#86543f'));
    }
    for (const by of [2.45, 3.75, 4.8]) cyl(x, y + by, z, 1.76, 1.76, 0.17, '#3c3a46', 14);
    cyl(x, y + 5, z, 1.95, 0.08, 1.5, '#5b4250', 14);
    box(x, y + 6.5, z, 0.3, 0.4, 0.3, '#3c3a46');
    for (const s2 of [-0.25, 0.25]) box(x + 1.88, y + 2, z + s2, 0.08, 3.4, 0.08, '#3c3a46');
    for (let k = 0; k < 5; k++) box(x + 1.88, y + 2.4 + k * 0.65, z, 0.07, 0.07, 0.5, '#3c3a46');
  }
  const roofClutter = (x: number, y: number, z: number, w: number, d: number) => {
    const ac = (ax: number, az: number, aw: number, ad: number, ah: number) => {
      box(ax, y, az, aw, ah, ad, '#9aa0a4');
      cyl(ax, y + ah, az, Math.min(aw, ad) * 0.3, Math.min(aw, ad) * 0.3, 0.18, '#3c3a46', 12);
      box(ax, y + ah + 0.19, az, aw * 0.68, 0.05, 0.1, '#55545e');
      box(ax, y + ah + 0.19, az, 0.1, 0.05, ad * 0.68, '#55545e');
      box(ax, y + ah * 0.3, az + ad / 2 + 0.03, aw * 0.8, ah * 0.45, 0.06, '#4a4652');
    };
    ac(x + w * 0.2, z - d * 0.18, 3.4, 2.6, 1.7);
    ac(x + w * 0.02, z + d * 0.26, 2.6, 2.2, 1.4);
    /* stair bulkhead with sloped cap and door */
    box(x - w * 0.22, y, z - d * 0.2, 4.2, 3, 4.2, '#79606b');
    add('plain', paint(new THREE.BoxGeometry(4.5, 0.18, 4.5).rotateX(0.18).translate(x - w * 0.22, y + 3.15, z - d * 0.2), '#5d4956'));
    box(x - w * 0.22, y, z - d * 0.2 + 2.12, 1.1, 2.2, 0.08, '#38324a');
    /* vent pipe with rain cap */
    cyl(x + w * 0.3, y, z + d * 0.22, 0.32, 0.32, 2.2, '#8b8f96', 8);
    cyl(x + w * 0.3, y + 2.2, z + d * 0.22, 0.55, 0.12, 0.5, '#6d7076', 8);
    if (rnd() < 0.7) waterTank(x - w * 0.18, y, z + d * 0.2);
    if (y > 45) {
      cyl(x + w * 0.34, y, z - d * 0.3, 0.12, 0.05, 8, '#dfd5db', 6);
      box(x + w * 0.34, y + 6.4, z - d * 0.3, 2.2, 0.1, 0.1, '#dfd5db');
      beacons.push(new THREE.Vector3(x + w * 0.34, y + 8.2, z - d * 0.3));
    }
  };
  const cornice = (x: number, y: number, z: number, w: number, d: number, col: string) => {
    box(x, y, z, w + 1, 0.7, d + 1, col);
    /* dentil row under the crown, all four sides */
    const nx = Math.max(2, Math.round(w / 1.05)), nz = Math.max(2, Math.round(d / 1.05));
    for (let i = 0; i < nx; i++) {
      const o = -w / 2 + ((i + 0.5) * w) / nx;
      box(x + o, y - 0.42, z - d / 2 - 0.42, 0.34, 0.42, 0.3, col);
      box(x + o, y - 0.42, z + d / 2 + 0.42, 0.34, 0.42, 0.3, col);
    }
    for (let i = 0; i < nz; i++) {
      const o = -d / 2 + ((i + 0.5) * d) / nz;
      box(x - w / 2 - 0.42, y - 0.42, z + o, 0.3, 0.42, 0.34, col);
      box(x + w / 2 + 0.42, y - 0.42, z + o, 0.3, 0.42, 0.34, col);
    }
    box(x, y + 0.7, z, w + 0.4, 0.5, d + 0.4, col);
    box(x, y + 1.21, z, w - 0.8, 0.02, d - 0.8, '#7d6b78');
  };
  /* ---------- facade relief + street furniture helpers ---------- */
  const ledgeRing = (x: number, z: number, w: number, d: number, y: number, col: string) => {
    box(x, y, z + d / 2 + 0.02, w + 0.3, 0.22, 0.3, col);
    box(x, y, z - d / 2 - 0.02, w + 0.3, 0.22, 0.3, col);
    box(x + w / 2 + 0.02, y, z, 0.3, 0.22, d + 0.3, col);
    box(x - w / 2 - 0.02, y, z, 0.3, 0.22, d + 0.3, col);
  };
  const parapet = (x: number, z: number, w: number, d: number, y: number, col: string) => {
    box(x, y, z + d / 2 - 0.15, w, 0.55, 0.3, col);
    box(x, y, z - d / 2 + 0.15, w, 0.55, 0.3, col);
    box(x + w / 2 - 0.15, y, z, 0.3, 0.55, d - 0.6, col);
    box(x - w / 2 + 0.15, y, z, 0.3, 0.55, d - 0.6, col);
  };
  const pilasterCorners = (x: number, z: number, w: number, d: number, y0: number, y1: number, col: string) => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      box(x + sx * (w / 2 + 0.04), y0, z + sz * (d / 2 + 0.04), 0.55, y1 - y0, 0.55, col);
  };
  /** A band that follows every edge of a footprint (shop glass, neon trim). */
  const edgeBand = (pts: [number, number][], cy: number, hgt: number, thick: number, col: string, bucket: string, out = 0.04) => {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const L = Math.hypot(dx, dz); dx /= L; dz /= L;
      let nx = dz, nz = -dx;
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      const g = new THREE.BoxGeometry(L - 0.25, hgt, thick).rotateY(Math.atan2(-dz, dx))
        .translate((a[0] + b[0]) / 2 + nx * (thick / 2 + out), cy, (a[1] + b[1]) / 2 + nz * (thick / 2 + out));
      add(bucket, paint(g, col));
    }
  };
  /** Striped awning slabs (plus valance) following every edge of a footprint. */
  const awningAlong = (pts: [number, number][], y: number) => {
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const cols = ['#b83a5c', '#f3e2c7'];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      let dx = b[0] - a[0], dz = b[1] - a[1];
      const L = Math.hypot(dx, dz); dx /= L; dz /= L;
      let nx = dz, nz = -dx;
      if (nx * ((a[0] + b[0]) / 2 - cx) + nz * ((a[1] + b[1]) / 2 - cz) < 0) { nx = -nx; nz = -nz; }
      const yaw = Math.atan2(nx, nz);
      const segs = Math.max(2, Math.round(L / 2.4)), segL = L / segs;
      for (let k = 0; k < segs; k++) {
        const along = -L / 2 + ((k + 0.5) * L) / segs;
        const mx = (a[0] + b[0]) / 2 + dx * along, mz = (a[1] + b[1]) / 2 + dz * along;
        add('plain', paint(new THREE.BoxGeometry(segL - 0.07, 0.07, 1.15).rotateX(0.45).rotateY(yaw).translate(mx + nx * 0.62, y, mz + nz * 0.62), cols[k % 2]));
        add('plain', paint(new THREE.BoxGeometry(segL - 0.07, 0.26, 0.05).rotateY(yaw).translate(mx + nx * 1.14, y - 0.34, mz + nz * 1.14), cols[k % 2]));
      }
    }
  };
  const planter = (x: number, z: number, yaw: number, greens: string[]) => {
    const dx = Math.cos(yaw), dz = -Math.sin(yaw);
    add('plain', paint(new THREE.BoxGeometry(1.8, 0.5, 0.6).rotateY(yaw).translate(x, 0.4, z), '#8a5f4d'));
    add('plain', paint(new THREE.BoxGeometry(1.66, 0.1, 0.48).rotateY(yaw).translate(x, 0.68, z), '#4a3a30'));
    [-0.55, 0, 0.55].forEach((o, k) => {
      const g = new THREE.IcosahedronGeometry(0.34, 0).scale(1, 0.75, 1).translate(x + dx * o, 0.92, z + dz * o);
      add('plain', paint(g, greens[k % greens.length]));
    });
  };
  /** Street-level treatment for a shop podium: glass band, neon trim,
   *  striped awnings and planters flanking the frontage. */
  const shopfront = (x: number, z: number, w: number, d: number) => {
    const pts = rect(x, z, w, d);
    edgeBand(pts, 1.8, 2.5, 0.1, '#a8dadd', 'shopglass', 0.03);
    edgeBand(pts, 3.55, 0.2, 0.16, '#ffb52e', 'trimglow', 0.05);
    awningAlong(pts, 3.3);
    const greens = ['#5d8a46', '#6fa055', '#4d7a3e'];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      let nx = mz - z, nz = -(mx - x);
      const nl = Math.hypot(nx, nz) || 1; nx /= nl; nz /= nl;
      const yaw = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      const dx = Math.cos(yaw), dz = -Math.sin(yaw);
      for (const s of [-1, 1]) planter(mx + dx * s * Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.28 + nx * 0.8, mz + dz * s * Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.28 + nz * 0.8, yaw, greens);
    }
  };

  /* ---------- building archetypes ---------- */
  function brownstones(b: number, cx: number, cz: number) {
    for (const side of [-1, 1]) {
      let x = cx - 31;
      for (let k = 0; k < 5; k++) {
        const w = 12.4, d = 18, h = 3.6 * Math.floor(rr(4, 7));
        const bx = x + w / 2, bz = cz + side * 19.5;
        const m = choose(['red', 'brown', 'tan', 'red']);
        prism(m, rect(bx, bz, w, d), 0.15, h);
        const trim = choose(['#ecd3b0', '#5f4752', '#d9a47d']);
        const fz = bz + side * (d / 2);
        box(bx, h, bz, w, 0.6, d + 0.9, trim);
        for (let q = -2; q <= 2; q++) box(bx + q * 2.6, h - 0.6, fz + side * 0.25, 0.35, 0.6, 0.5, trim);
        /* door canopy */
        add('plain', paint(new THREE.BoxGeometry(2.4, 0.12, 0.9).rotateX(side * 0.3).translate(bx - 3, 2.85, fz + side * 0.45), trim));
        planter(bx - 0.4, fz + side * 1.0, 0, ['#5d8a46', '#6fa055']);
        // stoop, door and railing
        for (let s = 0; s < 4; s++) box(bx - 3, 0.15, fz + side * (0.3 + (3 - s) * 0.4), 2.2, (s + 1) * 0.28, 0.42, '#b99379');
        box(bx - 3, 1.2, fz + side * 0.06, 1.5, 2.6, 0.14, choose(shopCols));
        box(bx - 3, 3.8, fz + side * 0.3, 2.3, 0.25, 0.7, trim);
        if (k % 2) {
          for (let f = 1; f * 3.6 + 1 < h; f++) {
            const y = 0.2 + f * 3.6;
            box(bx + 2.6, y, fz + side * 0.65, 4.4, 0.1, 1.2, '#38324a');
            box(bx + 2.6, y + 0.9, fz + side * 1.22, 4.4, 0.07, 0.07, '#38324a');
            for (let q = 0; q < 6; q++) box(bx + 0.5 + q * 0.84, y, fz + side * 1.22, 0.05, 0.9, 0.05, '#38324a');
            const st = paint(new THREE.BoxGeometry(0.5, 0.08, 4.6).rotateX(0.9).rotateY(Math.PI / 2).translate(bx + 2.6, y - 1.75, fz + side * 0.7), '#38324a');
            if (f > 1) add('plain', st);
          }
        }
        if (rnd() < 0.5) waterTank(bx + 1, h + 0.6, bz);
        solid(b, bx, bz, w, d, h);
        x += w;
      }
    }
    for (let k = 0; k < 4; k++) tree(b, cx - 22 + k * 15, cz + rr(-4, 4), 1.1);
    box(cx, 0.15, cz, 60, 0.03, 20, '#93a35a');
  }
  function midrise(b: number, cx: number, cz: number, tall: number) {
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const w = rr(25, 28), d = rr(25, 28), h = 3.6 * Math.floor(rr(6, 10) * tall);
        const x = cx + sx * (31 - w / 2), z = cz + sz * (31 - d / 2);
        prism('shop', rect(x, z, w + 0.3, d + 0.3), 0.15, 4.4);
        prism(choose(['cream', 'grey', 'red', 'tan', 'brown']), rect(x, z, w, d), 4.5, h);
        box(x, 4.4, z, w + 0.9, 0.4, d + 0.9, '#e8d2b0');
        cornice(x, h + 4.5, z, w, d, choose(['#e8d2b0', '#6a4f5b', '#c98d68']));
        pilasterCorners(x, z, w, d, 4.5, h + 4.5, '#e2cfae');
        for (let f = 1; f * 3.6 < h - 3; f++) ledgeRing(x, z, w, d, 4.5 + f * 3.6, '#dcc6a2');
        parapet(x, z, w, d, h + 5.6, '#8a7269');
        shopfront(x, z, w + 0.3, d + 0.3);
        roofClutter(x, h + 5.7, z, w, d);
        solid(b, x, z, w, d, h + 5);
      }
  }
  function glassTower(b: number, x: number, z: number, w: number, h: number) {
    const m = choose(['blue', 'teal', 'violet']);
    prism('shop', rect(x, z, w + 6, w + 6), 0.15, 5);
    prism('grey', rect(x, z, w + 6, w + 6), 5.15, 7.2);
    box(x, 12.3, z, w + 7, 0.5, w + 7, '#e8d2b0');
    shopfront(x, z, w + 6, w + 6);
    const c = w * 0.2, q = w / 2;
    const oct: [number, number][] = [[x - q + c, z - q], [x + q - c, z - q], [x + q, z - q + c], [x + q, z + q - c], [x + q - c, z + q], [x - q + c, z + q], [x - q, z + q - c], [x - q, z - q + c]];
    const up1 = h * 0.72;
    prism(m, oct, 12.6, up1);
    glassCurWall(oct, 12.6, up1);
    const up2 = h * 0.28;
    prism(m, rect(x, z, w * 0.72, w * 0.72), 12.6 + up1, up2);
    glassCurWall(rect(x, z, w * 0.72, w * 0.72), 12.6 + up1, up2);
    const top = 12.6 + h;
    /* metal crown: parapet, panelled mechanical floor, spire */
    parapet(x, z, w * 0.72, w * 0.72, top + 0.3, '#e8d2b0');
    box(x, top, z, w * 0.5, 4, w * 0.5, '#5a5a78');
    cyl(x, top + 4, z, 0.5, 0.1, 18, '#dfd5db', 6);
    beacons.push(new THREE.Vector3(x, top + 22, z));
    solid(b, x, z, w + 6, w + 6, 12);
    solid(b, x, z, w, w, h + 12);
  }
  function decoTower(b: number, x: number, z: number, w: number, h: number, landmark = false) {
    const m = landmark ? 'cream' : choose(['cream', 'grey', 'tan']);
    const fin = landmark ? '#f6dfb8' : '#e6cfb3';
    let y = 0.15;
    const tiers: [number, number][] = [[1, 0.16], [0.78, 0.2], [0.58, 0.42], [0.42, 0.14], [0.28, 0.08]];
    for (const [s, f] of tiers) {
      const tw = w * s, th = h * f;
      prism(m, rect(x, z, tw, tw), y, th);
      /* floor-line ledges on the shaft */
      for (let f = 1; f * 3.6 < th - 1; f++) ledgeRing(x, z, tw, tw, y + f * 3.6, fin);
      const n = Math.max(3, Math.round(tw / 5));
      for (let i = 0; i <= n; i++) {
        const o = -tw / 2 + (tw * i) / n;
        for (const sd of [-1, 1]) {
          box(x + o, y, z + (sd * tw) / 2, 0.6, th + 1.4, 0.6, fin);
          box(x + (sd * tw) / 2, y, z + o, 0.6, th + 1.4, 0.6, fin);
        }
      }
      y += th;
      box(x, y - 0.5, z, tw + 0.7, 0.6, tw + 0.7, fin);
    }
    const r = w * 0.14;
    cyl(x, y, z, r, r * 0.75, h * 0.05, '#e6a54f', 8);
    cyl(x, y + h * 0.05, z, r * 0.7, r * 0.3, h * 0.06, '#d78a45', 8);
    cyl(x, y + h * 0.11, z, r * 0.2, 0.05, h * 0.14, '#f4d9a0', 6);
    beacons.push(new THREE.Vector3(x, y + h * 0.25, z));
    box(x, y - 0.3, z, w * 0.28 + 0.8, 0.7, w * 0.28 + 0.8, fin);
    box(x, y + h * 0.05, z, w * 0.14 + 0.55, 0.6, w * 0.14 + 0.55, '#c9984f');
    shopfront(x, z, w + 0.4, w + 0.4);
    prism('shop', rect(x, z, w + 0.4, w + 0.4), 0.15, 5);
    solid(b, x, z, w, w, h * 0.16);
    solid(b, x, z, w * 0.78, w * 0.78, h);
  }
  function flatiron(b: number, cx: number, cz: number) {
    // 1902-style wedge building: narrow rounded prow, limestone base, deep cornice
    const wedge = (g: number): [number, number][] => [
      [cx - 1.6 - g * 0.3, cz - 30 - g], [cx + 1.6 + g * 0.3, cz - 30 - g], [cx + 16 + g, cz + 26 + g], [cx - 16 - g, cz + 26 + g],
    ];
    prism('shop', wedge(0.25), 0.15, 5);
    edgeBand(wedge(0.27), 1.8, 2.5, 0.1, '#a8dadd', 'shopglass', 0.03);
    edgeBand(wedge(0.28), 3.55, 0.2, 0.16, '#ffb52e', 'trimglow', 0.05);
    awningAlong(wedge(0.27), 3.3);
    prism('cream', wedge(0), 5, 14.4);
    prism('tan', wedge(0), 19.4, 50.4);
    prism('cream', wedge(0), 69.8, 7.2);
    for (const [y, g, h] of [[19, 0.6, 0.6], [69.4, 0.6, 0.6], [77, 1.6, 0.9], [77.9, 0.9, 0.8]] as const) {
      prism('plain', wedge(g), y, h);
    }
    /* corner pilasters + floor-line ledges following the wedge */
    for (const [vx, vz] of wedge(0)) box(vx, 5, vz, 0.7, 72, 0.7, '#e5cfae');
    for (let f = 1; f <= 19; f++) edgeBand(wedge(0), 5 + f * 3.6 + 0.11, 0.22, 0.34, '#e5cfae', 'plain', 0);
    for (let k = 0; k < 7; k++) {
      const z0 = -30 + k * 8, w = 3.2 + ((k + 0.7) / 7) * 28.8;
      solid(b, cx, cz + z0 + 4, w, 8, 77);
    }
    tree(b, cx - 24, cz - 22, 1.2); tree(b, cx + 24, cz - 22, 1.2); tree(b, cx - 25, cz - 2); tree(b, cx + 25, cz - 2);
  }
  function park(b: number, cx: number, cz: number, arch: boolean) {
    box(cx, 0.15, cz, 62, 0.04, 62, '#8fa653');
    box(cx, 0.17, cz, 5, 0.05, 62, '#e6c99c');
    box(cx, 0.17, cz, 62, 0.05, 5, '#e6c99c');
    cyl(cx, 0.17, cz, 13, 13, 0.07, '#e6c99c', 28);
    if (arch) {
      const s = new THREE.Shape();
      s.moveTo(-9, 0); s.lineTo(9, 0); s.lineTo(9, 17); s.lineTo(-9, 17);
      const hole = new THREE.Path();
      hole.moveTo(-4, 0.01); hole.lineTo(-4, 9); hole.absarc(0, 9, 4, Math.PI, 0, true); hole.lineTo(4, 0.01);
      s.holes.push(hole);
      add('plain', paint(new THREE.ExtrudeGeometry(s, { depth: 5, bevelEnabled: false, curveSegments: 14 }).translate(cx, 0.2, cz - 2.5), '#f2dfc2'));
      box(cx, 13.8, cz, 19.4, 0.8, 6.4, '#dcbf9a');
      box(cx, 17.2, cz, 20, 1, 7, '#dcbf9a');
      box(cx, 18.2, cz, 16, 1.6, 4.6, '#f2dfc2');
      for (const q of [-6.6, 6.6]) for (const e of [-1, 1]) {
        box(cx + q, 0.2, cz + e * 2.9, 3.4, 1.4, 0.9, '#dcbf9a');
        cyl(cx + q, 1.6, cz + e * 2.9, 0.55, 0.45, 11.6, '#f9ead0', 10);
      }
      solid(b, cx - 6.6, cz, 5, 6.6, 18); solid(b, cx + 6.6, cz, 5, 6.6, 18);
    } else {
      cyl(cx, 0.2, cz, 7, 7, 0.8, '#d9bd9d', 24);
      cyl(cx, 0.4, cz, 6.4, 6.4, 0.65, '#55b3bf', 24);
      cyl(cx, 0.4, cz, 0.9, 0.6, 3, '#d9bd9d', 10);
      cyl(cx, 3.2, cz, 0.6, 2.4, 0.6, '#d9bd9d', 14);
      cyl(cx, 3.7, cz, 2, 2, 0.15, '#8fdcdc', 14);
      solid(b, cx, cz, 12.4, 12.4, 1.2);
    }
    /* vermillion torii gate across the north path + stone lanterns */
    for (const q of [-3.4, 3.4]) {
      cyl(cx + q, 0.15, cz - 27, 0.55, 0.42, 6.4, '#d83a26', 10);
      box(cx + q, 0.15, cz - 27, 1.5, 0.4, 1.5, '#7d6b78');
    }
    box(cx, 6.1, cz - 27, 12.5, 0.7, 1, '#d83a26');
    box(cx - 6.1, 6.35, cz - 27, 1.8, 0.5, 0.9, '#b92c1c');
    box(cx + 6.1, 6.35, cz - 27, 1.8, 0.5, 0.9, '#b92c1c');
    box(cx, 4.9, cz - 27, 9.4, 0.55, 0.8, '#c23322');
    box(cx, 5.5, cz - 27, 0.7, 1.1, 0.85, '#a5281a');
    solid(b, cx - 3.4, cz - 27, 1.6, 1.6, 6.4, true); solid(b, cx + 3.4, cz - 27, 1.6, 1.6, 6.4, true);
    for (const q of [-16, 16]) for (const e of [-1, 1]) {
      const lx = cx + e * 4.2, lz = cz + q;
      cyl(lx, 0.15, lz, 0.42, 0.3, 0.5, '#9a8a94', 6);
      cyl(lx, 0.6, lz, 0.16, 0.13, 1.1, '#9a8a94', 6);
      add('glow', paint(new THREE.BoxGeometry(0.62, 0.55, 0.62).translate(lx, 1.95, lz), '#ffe1a0'));
      cyl(lx, 2.25, lz, 0.62, 0.08, 0.55, '#5b4a5e', 4);
      solid(b, lx, lz, 0.7, 0.7, 2.4, true);
    }
    if (!arch) {
      /* little pagoda in the fountain park corner */
      const px = cx + 23, pz = cz + 23;
      box(px, 0.15, pz, 8, 2.2, 8, '#b99379');
      let py = 2.35;
      for (let k = 0; k < 3; k++) {
        const w = 6.4 - k * 1.5;
        box(px, py, pz, w, 1.9, w, k === 1 ? '#d83a26' : '#f2dfc2');
        add('plain', paint(new THREE.ConeGeometry(w * 0.95, 1.5, 4).rotateY(Math.PI / 4).translate(px, py + 2.6, pz), '#2f6f78'));
        py += 3.4;
      }
      cyl(px, py, pz, 0.09, 0.05, 2.4, '#e6a54f', 6);
      solid(b, px, pz, 8, 8, 12);
    }
    for (let k = 0; k < 22; k++) {
      const x = rr(-28, 28), z = rr(-28, 28);
      if (Math.abs(x) < 5 || Math.abs(z) < 5 || Math.hypot(x, z) < 16) continue;
      if (Math.hypot(x - 23, z - 23) < 8) continue;
      tree(b, cx + x, cz + z, rr(1.1, 1.7));
    }
    for (const q of [-1, 1]) for (const e of [-18, 18]) {
      box(cx + e, 0.55, cz + q * 3.6, 2.6, 0.12, 0.7, '#a96a46');
      box(cx + e, 0.6, cz + q * 3.95, 2.6, 0.7, 0.1, '#a96a46');
    }
  }

  /* ---------- lay out every block ---------- */
  const screens: THREE.Mesh[] = [];
  const ads = [['KOI SODA', '#ff7a59', '#fff0cf'], ['ORBIT FM 98', '#4b3d95', '#ffcf6b'], ['TIDE HOTEL', '#1f8a8c', '#ffe7c2']];
  const adMats = ads.map(([t, bg, fg]) => {
    const tex = canvasTex(1024, 256, (c) => {
      c.fillStyle = bg; c.fillRect(0, 0, 1024, 256);
      c.fillStyle = 'rgba(255,255,255,.12)';
      for (let k = 0; k < 8; k++) { c.beginPath(); c.arc(k * 128 + 60, 128, 100, 0, 7); c.fill(); }
      c.fillStyle = fg; c.font = '900 130px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(t, 512, 134);
    });
    return new THREE.MeshBasicMaterial({ map: tex });
  });
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const b = i * N + j, cx = blockPos(i), cz = blockPos(j);
      box(cx, 0, cz, BLOCK_HALF * 2, 0.15, BLOCK_HALF * 2, '#c9b3a8');
      box(cx, 0.001, cz, BLOCK_HALF * 2 + 0.5, 0.13, BLOCK_HALF * 2 + 0.5, '#e9d9c4');
      const c = Math.hypot(i - 3, j - 3);
      if (parkBlocks.has(b)) park(b, cx, cz, i === 1);
      else if (i === 3 && j === 3) decoTower(b, cx, cz, 50, 205, true);
      else if (i === 3 && j === 4) flatiron(b, cx, cz);
      else if (c < 1.6) {
        if (rnd() < 0.5) glassTower(b, cx, cz, rr(28, 34), rr(100, 150));
        else decoTower(b, cx, cz, 46, rr(110, 145));
      } else if (c < 2.9) {
        const k = rnd();
        if (k < 0.35) {
          glassTower(b, cx - 15, cz - 14, 22, rr(55, 100));
          decoTower(b, cx + 16, cz + 15, 26, rr(55, 85));
        } else midrise(b, cx, cz, k < 0.7 ? 1.7 : 1.1);
      } else if (rnd() < 0.62) brownstones(b, cx, cz);
      else midrise(b, cx, cz, 0.8);

      for (const o of [-24, 0, 24]) {
        lamp(b, cx + o, cz - 35.2, 0, -1); lamp(b, cx + o, cz + 35.2, 0, 1);
        lamp(b, cx - 35.2, cz + o, -1, 0); lamp(b, cx + 35.2, cz + o, 1, 0);
      }
      /* bollards lining the pavement edges of every block */
      {
        const bm = new THREE.Matrix4();
        for (const o of [-27, -18, -9, 0, 9, 18, 27]) for (const s of [-1, 1]) {
          bolXforms.push(bm.clone().makeTranslation(cx + o, 0.15, cz + s * 34.6));
          bolXforms.push(bm.clone().makeTranslation(cx + s * 34.6, 0.15, cz + o));
        }
      }
      for (const o of [-13, 12]) {
        if (rnd() < 0.7) tree(b, cx + o, cz - 34.9, 0.8);
        if (rnd() < 0.7) tree(b, cx + o, cz + 34.9, 0.8);
        if (rnd() < 0.7) tree(b, cx - 34.9, cz + o, 0.8);
        if (rnd() < 0.7) tree(b, cx + 34.9, cz + o, 0.8);
      }
      cyl(cx + 30, 0.15, cz - 35.1, 0.17, 0.15, 0.7, '#e8604c', 8);
      box(cx - 30, 0.15, cz - 34.9, 0.8, 1.1, 0.7, choose(['#3f78b5', '#e8604c', '#5b9a55']));
    }
  // animated ad screens around the centre
  ([[-37, 0, -Math.PI / 2, 0], [37, 0, Math.PI / 2, 1], [0, -37, Math.PI, 2]] as const).forEach(([x, z, r, k]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(22, 7), adMats[k]);
    m.position.set(x * 0.69, 15, z * 0.69);
    m.rotation.y = r;
    scene.add(m);
    screens.push(m);
  });
  /* big Shibuya-style anime billboards */
  const poster = (title: string, sub: string, bg1: string, bg2: string, hair: string, top: string) => canvasTex(768, 512, (c) => {
    const g = c.createLinearGradient(0, 0, 768, 512);
    g.addColorStop(0, bg1); g.addColorStop(1, bg2);
    c.fillStyle = g; c.fillRect(0, 0, 768, 512);
    c.fillStyle = 'rgba(255,255,255,.16)';
    for (let k = 0; k < 26; k++) { c.beginPath(); c.arc((k * 97) % 768, (k * 57) % 512, 14 + (k % 4) * 7, 0, 7); c.fill(); }
    c.fillStyle = hair;
    c.beginPath(); c.ellipse(560, 235, 118, 150, 0, 0, 7); c.fill();
    c.fillStyle = '#ffd9bd';
    c.beginPath(); c.ellipse(560, 265, 84, 100, 0, 0, 7); c.fill();
    c.fillStyle = hair;
    c.beginPath(); c.ellipse(560, 205, 92, 62, 0, Math.PI, 0); c.fill();
    c.fillRect(462, 205, 26, 130); c.fillRect(632, 205, 26, 130);
    c.fillStyle = '#33253a';
    c.beginPath(); c.ellipse(528, 272, 9, 15, 0, 0, 7); c.fill();
    c.beginPath(); c.ellipse(592, 272, 9, 15, 0, 0, 7); c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(531, 266, 3.4, 0, 7); c.fill(); c.beginPath(); c.arc(595, 266, 3.4, 0, 7); c.fill();
    c.fillStyle = 'rgba(244,120,150,.55)';
    c.beginPath(); c.ellipse(512, 305, 15, 9, 0, 0, 7); c.fill();
    c.beginPath(); c.ellipse(608, 305, 15, 9, 0, 0, 7); c.fill();
    c.strokeStyle = '#b5526a'; c.lineWidth = 4;
    c.beginPath(); c.arc(560, 308, 12, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    c.fillStyle = top;
    c.beginPath(); c.moveTo(478, 512); c.lineTo(505, 395); c.lineTo(615, 395); c.lineTo(642, 512); c.closePath(); c.fill();
    c.fillStyle = '#fff3dc'; c.fillRect(545, 400, 30, 60);
    c.fillStyle = '#2a2038'; c.fillRect(0, 408, 768, 6);
    c.fillStyle = 'rgba(42,32,56,.9)'; c.fillRect(28, 120, 330, 150);
    c.fillStyle = '#ffc14d'; c.font = '900 54px sans-serif'; c.textAlign = 'left';
    title.split('\n').forEach((ln, li) => c.fillText(ln, 46, 172 + li * 58));
    c.fillStyle = '#fff3dc'; c.font = '900 25px sans-serif';
    c.fillText(sub, 30, 320);
    c.fillStyle = 'rgba(255,243,220,.85)';
    for (let k = 0; k < 4; k++) c.fillRect(30, 348 + k * 16, 200 - k * 28, 8);
  });
  const posterMats = [
    new THREE.MeshBasicMaterial({ map: poster('SILK\nFEST', 'LIVE IN HARBOUR CITY', '#ff8fb3', '#7a5fd0', '#5b4b9a', '#ff6a55'), fog: false }),
    new THREE.MeshBasicMaterial({ map: poster('NEKO\nBAND', 'NEW TOUR 2026', '#37b6d9', '#2d5fd0', '#33253a', '#f3e2c7'), fog: false }),
    new THREE.MeshBasicMaterial({ map: poster('SAKURA\nCUP', 'STREET RACING GP', '#ffb52e', '#ff6a55', '#f28bb4', '#fff3dc'), fog: false }),
  ];
  const billboard = (x: number, y: number, z: number, ry: number, w: number, h: number, k: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), posterMats[k % posterMats.length]);
    m.position.set(x, y, z); m.rotation.y = ry; scene.add(m);
  };
  billboard(0, 21, 25.6, 0, 24, 13, 0);
  billboard(0, 21, -25.6, Math.PI, 24, 13, 1);
  billboard(25.6, 21, 0, Math.PI / 2, 24, 13, 2);
  billboard(-25.6, 21, 0, -Math.PI / 2, 24, 13, 0);
  ([[39, 39], [-39, 39], [39, -39], [-39, -39]] as const).forEach(([x, z], k) => {
    cyl(x, 0.15, z, 0.35, 0.25, 13, '#35324a', 8);
    box(x, 12.8, z, 17.5, 0.5, 0.5, '#35324a');
    const tx = Math.sign(x) * 45, tz = Math.sign(z) * 45;
    billboard(x, 15.5, z, Math.atan2(tx - x, tz - z), 16.5, 10.5, k + 1);
    extras.push({ x0: x - 0.6, x1: x + 0.6, z0: z - 0.6, z1: z + 0.6, h: 13, small: true });
  });
  /* vertical neon signs on downtown corners — pure anime city energy */
  const neonDefs: [string, string][] = [['RAMEN', '#ff5f8f'], ['SUSHI', '#37c8d9'], ['ARCADE', '#9a7bff'], ['KARAOKE', '#ffb52e'], ['MANGA', '#ff7a59'], ['NEKO', '#5fd68a']];
  const neonMats = neonDefs.map(([word, col]) => {
    const tex = canvasTex(128, 512, (c) => {
      c.fillStyle = '#241d33'; c.fillRect(0, 0, 128, 512);
      c.strokeStyle = col; c.lineWidth = 6; c.strokeRect(7, 7, 114, 498);
      c.fillStyle = col; c.font = '900 62px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      const letters = word.split('');
      letters.forEach((ch, k) => c.fillText(ch, 64, 62 + k * ((512 - 110) / Math.max(1, letters.length - 1 || 1))));
      c.fillStyle = '#fff3dc'; c.beginPath(); c.arc(64, 478, 13, 0, 7); c.fill();
    });
    return new THREE.MeshBasicMaterial({ map: tex, fog: false });
  });
  const neonSpots: [number, number][] = [[2, 3], [4, 3], [3, 2], [3, 4], [4, 4], [2, 4], [5, 3], [3, 5]];
  neonSpots.forEach(([ni, nj], k) => {
    const x = nodePos(ni) + 13, z = nodePos(nj) + 13;
    cyl(x, 0.15, z, 0.22, 0.16, 8.5, '#35324a', 8);
    box(x, 8.2, z, 1.6, 0.35, 0.35, '#35324a');
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 9.2), neonMats[k % neonMats.length]);
    sign.position.set(x, 7.4, z);
    sign.rotation.y = Math.atan2(nodePos(ni) - x, nodePos(nj) - z);
    scene.add(sign);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 9.2), new THREE.MeshBasicMaterial({ color: '#241d33', fog: false }));
    back.position.set(x - Math.sin(sign.rotation.y) * 0.09, 7.4, z - Math.cos(sign.rotation.y) * 0.09);
    back.rotation.y = sign.rotation.y + Math.PI;
    scene.add(back);
  });

  /* ---------- ground, markings, quay ---------- */
  box(0, -5, 0, EDGE * 2 + 4, 5, EDGE * 2 + 4, '#66607a');
  const mark = (x: number, z: number, w: number, d: number, col = '#f5e6cc') =>
    add('mark', paint(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, 0.025, z), col));
  for (let i = 0; i <= N; i++) {
    const r = nodePos(i);
    for (let k = 0; k < N; k++) {
      const c = blockPos(k);
      for (const o of [-0.18, 0.18]) { mark(r + o, c, 0.13, 64, '#f0b44c'); mark(c, r + o, 64, 0.13, '#f0b44c'); }
      for (let q = -30; q <= 30; q += 6) for (const s of [-5.9, 5.9]) { mark(r + s, c + q, 0.12, 2.6); mark(c + q, r + s, 2.6, 0.12); }
      for (const s of [-1, 1]) {
        for (let q = -8; q <= 8; q += 1.6) {
          mark(r + q, c + s * 34.4, 0.8, 2.6); mark(c + s * 34.4, r + q, 2.6, 0.8);
        }
        mark(r - s * 4.4, c + s * 32.3, 8, 0.35); mark(c + s * 32.3, r + s * 4.4, 0.35, 8);
      }
    }
  }
  /* Shibuya-style scramble crossings around the centre */
  for (const ni of [3, 4]) for (const nj of [3, 4]) {
    const nx = nodePos(ni), nz = nodePos(nj);
    for (const s of [-1, 1]) {
      for (let q = -7.5; q <= 7.5; q += 2.5) {
        mark(nx + q, nz + s * 11.5, 1.5, 3.6);
        mark(nx + s * 11.5, nz + q, 3.6, 1.5);
      }
    }
  }
  for (const s of [-1, 1]) {
    for (let q = -EDGE; q <= EDGE; q += 5) {
      box(q, 0, s * (EDGE + 1), 0.2, 1.1, 0.2, '#f1dcc0');
      if (!(s > 0 && Math.abs(q - BRIDGE_Z) < 9)) box(s * (EDGE + 1), 0, q, 0.2, 1.1, 0.2, '#f1dcc0');
    }
    box(0, 1, s * (EDGE + 1), EDGE * 2, 0.14, 0.2, '#f1dcc0');
  }
  box(-EDGE - 1, 1, 0, 0.2, 0.14, EDGE * 2, '#f1dcc0');
  box(EDGE + 1, 1, (BRIDGE_Z - 9 - EDGE) / 2, 0.2, 0.14, EDGE + BRIDGE_Z - 9, '#f1dcc0');
  box(EDGE + 1, 1, (BRIDGE_Z + 9 + EDGE) / 2, 0.2, 0.14, EDGE - BRIDGE_Z - 9, '#f1dcc0');

  /* ---------- stone-tower suspension bridge (drivable) ---------- */
  const len = BRIDGE_END + 60 - EDGE;
  box(EDGE + len / 2, -1.2, BRIDGE_Z, len, 1.2, 19, '#66607a');
  for (let x = EDGE + 6; x < BRIDGE_END + 50; x += 8) mark(x, BRIDGE_Z, 3, 0.2, '#f0b44c');
  const towers = [EDGE + 60, EDGE + 210];
  for (const x of towers) {
    for (const s of [-1, 0, 1]) box(x, -5, BRIDGE_Z + s * 11, s ? 7 : 3, s ? 55 : 0, 4.5, '#cfa27f');
    const sh = new THREE.Shape();
    sh.moveTo(-13.2, 16); sh.lineTo(13.2, 16); sh.lineTo(13.2, 50); sh.lineTo(-13.2, 50);
    for (const o of [-4.5, 4.5]) {
      const h = new THREE.Path();
      h.moveTo(o - 3.6, 16.05); h.lineTo(o - 3.6, 32); h.quadraticCurveTo(o - 3, 38, o, 41); h.quadraticCurveTo(o + 3, 38, o + 3.6, 32); h.lineTo(o + 3.6, 16.05);
      sh.holes.push(h);
    }
    add('plain', paint(new THREE.ExtrudeGeometry(sh, { depth: 5, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x - 2.5, 0, BRIDGE_Z), '#d8ad87'));
    box(x, 50, BRIDGE_Z, 8, 1.6, 29, '#e6c29b');
    for (const s of [-1, 1]) extras.push({ x0: x - 3.5, x1: x + 3.5, z0: BRIDGE_Z + s * 11 - 2.3, z1: BRIDGE_Z + s * 11 + 2.3, h: 50 });
  }
  for (const s of [-1, 1]) {
    const z = BRIDGE_Z + s * 9.4;
    box(EDGE + len / 2, 0, z, len, 1, 0.3, '#a35d4d');
    const cable = (x: number) => {
      const [a, b2] = towers;
      if (x < a) return 2 + 48 * Math.pow((x - EDGE) / (a - EDGE), 1.6);
      if (x > b2) return 2 + 48 * Math.pow(Math.max(0, 1 - (x - b2) / 110), 1.6);
      const t = (x - (a + b2) / 2) / ((b2 - a) / 2);
      return 9 + 41 * t * t;
    };
    const pts: THREE.Vector3[] = [];
    for (let x = EDGE; x <= EDGE + 318; x += 6) {
      pts.push(new THREE.Vector3(x, cable(x), z));
      box(x, 0, z, 0.09, cable(x), 0.09, '#51465c');
    }
    add('plain', paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, 0.35, 6), '#51465c'));
  }

  /* visible end barrier — the deck stops here instead of road vanishing */
  for (let k = 0; k < 9; k++) {
    const col = k % 2 ? '#f5e6cc' : '#e8604c';
    box(645, 0.15, BRIDGE_Z - 8 + k * 2, 1.1, 1.05, 2, col);
    box(645, 1.2, BRIDGE_Z - 8 + k * 2, 1.15, 0.16, 2.02, '#3a3047');
  }
  const endSignTex = canvasTex(1024, 192, (c) => {
    c.fillStyle = '#2a2038'; c.fillRect(0, 0, 1024, 192);
    c.fillStyle = '#ffc14d'; c.font = '900 92px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('BRIDGE CLOSED', 512, 100);
  });
  const endSign = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.1), new THREE.MeshBasicMaterial({ map: endSignTex, fog: false }));
  endSign.position.set(643.6, 3.1, BRIDGE_Z);
  endSign.rotation.y = -Math.PI / 2;
  scene.add(endSign);
  for (const s of [-1, 1]) cyl(644, 0, BRIDGE_Z + s * 8.6, 0.18, 0.14, 4.4, '#35324a', 8);

  /* ---------- traffic signals: one emissive material per axis and colour ---------- */
  const on = { g: '#5dffa0', y: '#ffd04f', r: '#ff5548' }, off = { g: '#18402d', y: '#493a17', r: '#4d1a1c' };
  const sig: Record<string, THREE.MeshBasicMaterial> = {};
  for (const ax of ['x', 'z']) for (const c of ['r', 'y', 'g']) {
    sig[ax + c] = new THREE.MeshBasicMaterial();
    mats['sig' + ax + c] = sig[ax + c];
  }
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= N; j++) {
      const x = nodePos(i), z = nodePos(j);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        // far-side mast over the lane of cars heading (dx, dz)
        const rx = -dz, rz = dx;
        const px = x + dx * 10.2 + rx * 10.2, pz = z + dz * 10.2 + rz * 10.2;
        if (Math.abs(px) > EDGE + 0.5 || Math.abs(pz) > EDGE + 0.5) continue;
        cyl(px, 0, pz, 0.14, 0.1, 6, '#35324a', 6);
        box(px - rx * 3, 5.8, pz - rz * 3, Math.abs(rx) * 6 + 0.12, 0.12, Math.abs(rz) * 6 + 0.12, '#35324a');
        const hx = px - rx * 5.8, hz = pz - rz * 5.8;
        box(hx, 4.7, hz, 0.5, 1.5, 0.5, '#35324a');
        (['r', 'y', 'g'] as const).forEach((c, k) =>
          add('sig' + (dx ? 'x' : 'z') + c, paint(new THREE.SphereGeometry(0.17, 8, 6).translate(hx - dx * 0.24, 5.9 - k * 0.45, hz - dz * 0.24), '#fff')));
      }
    }

  /* deco facade is created here so its rnd() use cannot shift the layout seed */
  mats.deco = facade('#cdb894', '#fbeccf', '#54748f', 'deco');
  facadeMats.push(mats.deco as THREE.MeshToonMaterial);
  mats.glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  mats.mark = toon({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const [k, gs] of Object.entries(batch)) {
    const m = new THREE.Mesh(merge(gs), mats[k]);
    const flat = k === 'mark' || k === 'glow' || k === 'pool' || k.startsWith('sig');
    m.castShadow = !flat;
    m.receiveShadow = !k.startsWith('sig') && k !== 'pool';
    m.frustumCulled = false;
    scene.add(m);
    gs.forEach((g) => g.dispose());
  }

  /* ---------- instanced glass panes, lamps, bollards ---------- */
  const buildInstanced = (geo: THREE.BufferGeometry, bucket: string, xs: THREE.Matrix4[], cast: boolean) => {
    if (!xs.length) return;
    const im = new THREE.InstancedMesh(geo, mats[bucket], xs.length);
    xs.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast;
    im.receiveShadow = true;
    im.frustumCulled = false;
    scene.add(im);
  };
  const paneGeo = paint(new THREE.BoxGeometry(1, 1, 0.08), '#ffffff');
  buildInstanced(paneGeo, 'shopglass', glassXforms, true);
  buildInstanced(paneGeo, 'trimglow', litXforms, false);
  if (lampXforms.length) {
    const mn = new THREE.Matrix4(), q0 = new THREE.Quaternion();
    const lampMeshes = (geo: THREE.BufferGeometry, bucket: string, cast: boolean) => {
      const im = new THREE.InstancedMesh(geo, mats[bucket], lampXforms.length);
      lampXforms.forEach((L, i) => {
        q0.setFromAxisAngle(new THREE.Vector3(0, 1, 0), L.yaw);
        mn.compose(new THREE.Vector3(L.x, 0.15, L.z), q0, new THREE.Vector3(1, 1, 1));
        im.setMatrixAt(i, mn);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = cast; im.receiveShadow = true; im.frustumCulled = false;
      scene.add(im);
    };
    lampMeshes(paint(new THREE.CylinderGeometry(0.09, 0.14, 6.4, 6).translate(0, 3.2, 0), '#35324a'), 'plain', true);
    lampMeshes(paint(new THREE.BoxGeometry(0.12, 0.12, 2).translate(0, 6.35, 1), '#35324a'), 'plain', true);
    lampMeshes(paint(new THREE.BoxGeometry(0.7, 0.14, 0.7).translate(0, 6.28, 1.8), '#ffe1a0'), 'glow', false);
  }
  if (bolXforms.length) {
    const bolGeo = merge([
      paint(new THREE.CylinderGeometry(0.16, 0.18, 0.85, 8).translate(0, 0.43, 0), '#3c3a46'),
      paint(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 8).translate(0, 0.8, 0), '#ffc14d'),
    ]);
    buildInstanced(bolGeo, 'plain', bolXforms, true);
  }

  /* ---------- water and distant skyline ---------- */
  const wt = canvasTex(256, 256, (c) => {
    c.fillStyle = '#3f8b9e'; c.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 46; k++) {
      c.fillStyle = k % 3 ? 'rgba(255,205,150,.4)' : 'rgba(25,75,110,.35)';
      c.beginPath(); c.ellipse(rnd() * 256, rnd() * 256, rr(6, 26), rr(1, 2.6), 0, 0, 7); c.fill();
    }
  });
  wt.repeat.set(90, 90);
  const waterMat = new THREE.MeshBasicMaterial({ map: wt });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3600).rotateX(-Math.PI / 2), waterMat);
  water.position.y = -3;
  scene.add(water);
  const far: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 130; k++) {
    const a = (k / 130) * Math.PI * 2, r = rr(760, 900), h = rr(20, 90) * (rnd() < 0.15 ? 1.9 : 1);
    far.push(paint(new THREE.BoxGeometry(rr(25, 60), h, 30).rotateY(-a + Math.PI / 2).translate(Math.cos(a) * r, h / 2 - 3, Math.sin(a) * r), '#c07a86'));
  }
  scene.add(new THREE.Mesh(merge(far), new THREE.MeshBasicMaterial({ vertexColors: true })));

  /* distant anime mountains, Mt. Fuji big to the north-west */
  const fuji = (x: number, z: number, r: number, h: number, col: string) => {
    const mtn = new THREE.Mesh(new THREE.ConeGeometry(r, h, 9, 1).translate(x, h / 2 - 6, z), new THREE.MeshBasicMaterial({ color: col, fog: false }));
    scene.add(mtn);
    const snow = new THREE.Mesh(new THREE.ConeGeometry(r * 0.34, h * 0.34, 9, 1).translate(x, h - 6 - h * 0.17, z), new THREE.MeshBasicMaterial({ color: '#fff1e0', fog: false }));
    scene.add(snow);
  };
  fuji(-760, -680, 400, 310, '#6f6aa8');
  fuji(880, -560, 330, 230, '#7d76b4');
  fuji(-920, 480, 300, 200, '#8779ad');
  fuji(760, 820, 360, 240, '#756da9');
  /* green anime hills ringing the harbour (reference-style backdrop) */
  const hill = (x: number, z: number, r: number, h: number, col: string) => {
    scene.add(new THREE.Mesh(new THREE.ConeGeometry(r, h, 8, 1).translate(x, h / 2 - 8, z), new THREE.MeshBasicMaterial({ color: col, fog: false })));
  };
  hill(-1150, -250, 380, 230, '#7fae5a');
  hill(-1020, 350, 320, 180, '#93b96b');
  hill(-350, -1150, 420, 250, '#8ab464');
  hill(450, -1080, 340, 200, '#7fae5a');
  hill(1150, -350, 360, 215, '#93b96b');
  hill(1080, 520, 330, 190, '#83b25f');
  hill(250, 1150, 400, 210, '#7fae5a');
  hill(-520, 980, 330, 175, '#8ab464');
  hill(1260, 45, 430, 270, '#7fae5a'); /* backdrop at the bridge end */
  hill(1180, -420, 300, 170, '#93b96b');

  /* drifting Ghibli-style cumulus clouds with pink-lit bellies */
  const cloudParts: THREE.BufferGeometry[] = [];
  const blob = (x: number, y: number, z: number, r: number, col: string) =>
    cloudParts.push(paint(new THREE.SphereGeometry(r, 10, 8).scale(1.35, 0.55, 1).translate(x, y, z), col));
  blob(0, 0, 0, 6, '#ffffff'); blob(-7, -0.6, 1, 4.4, '#ffffff'); blob(7.5, -0.4, -1, 4.8, '#fff6ee');
  blob(-3, 2.2, -1, 4.6, '#ffffff'); blob(4, 1.8, 1.5, 4, '#ffffff'); blob(0, -2.4, 0, 5.2, '#ffd9d4');
  const cloudGeo = merge(cloudParts);
  const cloudMat = toon({ vertexColors: true }); cloudMat.fog = false;
  const clouds: { m: THREE.Mesh; baseX: number; speed: number }[] = [];
  for (let k = 0; k < 16; k++) {
    const m = new THREE.Mesh(cloudGeo, cloudMat);
    const a = rr(0, Math.PI * 2), rad = rr(240, 820);
    m.position.set(Math.cos(a) * rad, rr(185, 285), Math.sin(a) * rad - 80);
    m.scale.setScalar(rr(1.6, 3.6));
    m.rotation.y = rr(0, Math.PI * 2);
    scene.add(m);
    clouds.push({ m, baseX: m.position.x, speed: rr(1.2, 3.2) });
  }

  const beaconMat = new THREE.PointsMaterial({ color: '#ff5a4a', size: 5, transparent: true, depthWrite: false });
  scene.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(beacons), beaconMat));

  /* ---------- pre-rendered map, 1 px = 1 m, covering +-700 m ---------- */
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = mapCanvas.height = 1400;
  const mc = mapCanvas.getContext('2d')!;
  mc.fillStyle = '#2c6374'; mc.fillRect(0, 0, 1400, 1400);
  mc.translate(700, 700);
  mc.fillStyle = '#f2e3cb';
  mc.fillRect(-EDGE, -EDGE, EDGE * 2, EDGE * 2);
  mc.fillRect(EDGE, BRIDGE_Z - 9, len, 18);
  for (let b = 0; b < N * N; b++) {
    const cx = blockPos(Math.floor(b / N)), cz = blockPos(b % N);
    mc.fillStyle = parkBlocks.has(b) ? '#8dab62' : '#6d5f7e';
    mc.fillRect(cx - 36, cz - 36, 72, 72);
    for (const q of blocks[b]) {
      if (q.small) continue;
      const l = Math.min(1, q.h / 130);
      mc.fillStyle = `rgb(${135 + l * 105},${108 + l * 70},${140 - l * 25})`;
      mc.fillRect(q.x0, q.z0, q.x1 - q.x0, q.z1 - q.z0);
    }
  }

  return {
    blocks, extras, parkBlocks, mapCanvas,
    update(t, s, night = 0) {
      wt.offset.set(t * 0.012, t * 0.02);
      beaconMat.opacity = Math.sin(t * 3) > 0 ? 1 : 0.15;
      screens.forEach((_, k) => { adMats[k].map!.offset.x = Math.floor(t * 0.12 + k * 0.3) + THREE.MathUtils.smoothstep((t * 0.12 + k * 0.3) % 1, 0.8, 1); });
      for (const ax of ['x', 'z'] as const) for (const c of ['r', 'y', 'g'] as const) sig[ax + c].color.set(s[ax] === c ? on[c] : off[c]);
      /* day/sunset/night mood: windows glow up, water cools, signs pulse */
      const win = 0.75 + night * 1.25;
      facadeMats.forEach((m) => { m.emissiveIntensity = win; });
      (mats.shop as THREE.MeshToonMaterial).emissiveIntensity = 0.22 + night * 0.55;
      (mats.glow as THREE.MeshBasicMaterial).color.setScalar(1 + night * 1.1);
      waterMat.color.setRGB(1 - night * 0.5, 1 - night * 0.42, 1 - night * 0.08);
      neonMats.forEach((m, k) => m.color.setScalar((0.9 + 0.1 * Math.sin(t * 2.1 + k * 1.7)) * (1 + night * 0.45)));
      for (const c of clouds) c.m.position.x = (((c.baseX + t * c.speed + 950) % 1900) + 1900) % 1900 - 950;
    },
  };
}
