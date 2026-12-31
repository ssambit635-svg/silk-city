import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CONFIG, clamp, lerp } from '../config';
import { injectHeightFog } from './heightfog';
import { mulberry32, paint, type CircleObstacle } from './props';
import { plankSurface } from '../render/groundMaterials';
import { addCircle, addObb } from './collision';
import { DEM_RAW } from './demdata';
import type { Heightfield } from './heightfield';

/*
 * Timber-frame village houses (Phase 1.20, Part A) — DEM mode only.
 *
 * Four house types (farmhouse / longhouse / cottage / storehouse) built at
 * true scale (1 unit = 1 m): ~6x5 m footprint, ~3 m walls on a 0.44 m stone
 * plinth, posts every <=1.8 m, top+mid beams, vertical weathered-plank walls
 * (kit surface 'weathered_planks', 2 m tile, world triplanar) with one light
 * plaster panel, steep curved roofs (0.8 m overhang, ridge ornaments;
 * procedural strand canvas texture for thatch, shingle canvas for tile),
 * sliding wooden doors (2.0x0.9), shoji paper windows with warm glow,
 * engawa veranda with railing, and per-house props (stone lantern, firewood,
 * barrel, hanging herbs). Repeated parts are InstancedMesh (one per part per
 * type per weathering variant); per-house variation = instance matrix
 * (small yaw jitter, scale 0.95-1.08) + baked weathering variants (mossy
 * back wall, darker base, a few missing roof tiles). No two neighbours share
 * a type. Villages: clusters of houses ring a dirt courtyard on the flattened
 * DEM pads baked by the heightfield (no floating houses), with a well or
 * shrine at the centre of the first clusters, ring fences with gaps where
 * the dirt paths enter, and soft contact shadows under every house/prop.
 */

const PLINTH_TOP = 0.48; // wall base height (floor raised ~0.4 m on stone)

interface HouseTypeDef {
  name: string;
  w: number;
  d: number;
  wallH: number;
  roofH: number;
  roof: 'thatch' | 'tile';
  porch: number; // engawa depth (m)
  plasterWall: 'front' | 'back' | 'left' | 'right';
}

const TYPES: HouseTypeDef[] = [
  { name: 'farmhouse', w: 6.4, d: 5.2, wallH: 3.0, roofH: 2.7, roof: 'thatch', porch: 1.0, plasterWall: 'front' },
  { name: 'longhouse', w: 7.2, d: 4.8, wallH: 2.8, roofH: 2.2, roof: 'tile', porch: 0.9, plasterWall: 'right' },
  { name: 'cottage', w: 5.4, d: 4.6, wallH: 2.7, roofH: 3.1, roof: 'thatch', porch: 1.2, plasterWall: 'front' },
  { name: 'storehouse', w: 6.0, d: 5.0, wallH: 3.4, roofH: 1.9, roof: 'tile', porch: 0.8, plasterWall: 'back' },
];

/** Bake a vertical colour gradient (local Y in metres) into geometry. */
function paintGrad(geo: THREE.BufferGeometry, fn: (y: number) => THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const col = fn(pos.getY(i));
    arr[i * 3] = col.r;
    arr[i * 3 + 1] = col.g;
    arr[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const C = {
  frameDark: new THREE.Color('#463322'),
  frameMid: new THREE.Color('#5d4630'),
  plankLo: new THREE.Color('#8a7357'), // wall base: darker, weathered
  plankHi: new THREE.Color('#cbb59b'), // wall top: sun-bleached
  moss: new THREE.Color('#77864f'), // mossy north/back wall tint
  plaster: new THREE.Color('#e9dec4'),
  plasterLo: new THREE.Color('#cdbfa4'),
  stone: new THREE.Color('#8b8478'),
  stoneDark: new THREE.Color('#6f695e'),
  doorPanel: new THREE.Color('#7a5a3c'),
  recess: new THREE.Color('#17100b'),
  paper: new THREE.Color('#ffc978'),
  deck: new THREE.Color('#9a7c5c'),
  apron: new THREE.Color('#7d6f5c'),
};

function wallColor(y: number, wallH: number, mossy: boolean): THREE.Color {
  const t = clamp(y / wallH, 0, 1);
  const c = C.plankLo.clone().lerp(C.plankHi, t);
  if (mossy) c.lerp(C.moss, clamp((0.5 - t) * 1.4, 0, 0.65)); // creeping up from the base
  return c;
}

/* ---------------- procedural roof textures (canvas) ---------------- */

function makeThatchTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#77603d';
  g.fillRect(0, 0, s, s);
  const rnd = mulberry32(4242);
  // Vertical strands (high-frequency strokes running down-slope = V axis).
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * s;
    const y = rnd() * s;
    const len = 14 + rnd() * 44;
    const light = rnd() < 0.5;
    g.strokeStyle = light ? `rgba(214,188,140,${0.10 + rnd() * 0.22})` : `rgba(52,38,22,${0.12 + rnd() * 0.26})`;
    g.lineWidth = 1 + rnd() * 1.4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 3, y + len);
    g.stroke();
  }
  // Layered courses: shadow line + lit lip every ~42 px.
  for (let y = 0; y < s; y += 42) {
    g.fillStyle = 'rgba(40,29,15,0.5)';
    g.fillRect(0, y + 36, s, 5);
    g.fillStyle = 'rgba(226,204,156,0.35)';
    g.fillRect(0, y + 33, s, 3);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeTileTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const s = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#4c4540';
  g.fillRect(0, 0, s, s);
  const rnd = mulberry32(777);
  const rowH = 32;
  const tileW = 42;
  for (let ry = 0; ry < s / rowH; ry++) {
    const off = (ry % 2) * (tileW / 2);
    for (let tx = -1; tx < s / tileW + 1; tx++) {
      const x = tx * tileW + off;
      const y = ry * rowH;
      const shade = 0.82 + rnd() * 0.36;
      const base = [76 * shade, 69 * shade, 64 * shade];
      g.fillStyle = `rgb(${base[0] | 0},${base[1] | 0},${base[2] | 0})`;
      g.fillRect(x + 1, y + 1, tileW - 2, rowH - 2);
      g.fillStyle = 'rgba(210,200,185,0.28)'; // top lip catches light
      g.fillRect(x + 1, y + 1, tileW - 2, 3);
      g.fillStyle = 'rgba(12,10,9,0.55)'; // shadow under the course above
      g.fillRect(x + 1, y + rowH - 4, tileW - 2, 3);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/* ---------------- curved roof geometry ---------------- */

function roofGeometry(t: HouseTypeDef, typeIdx: number, variant: number): THREE.BufferGeometry {
  const wallTop = PLINTH_TOP + t.wallH;
  const ridgeY = wallTop + t.roofH;
  const eaveY = wallTop - 0.22;
  const halfSpan = t.d / 2 + 0.8; // 0.8 m overhang every side
  const halfLen = t.w / 2 + 0.8;
  const exp = t.roof === 'thatch' ? 1.35 : 1.12;
  const yAt = (z: number) => eaveY + (ridgeY - eaveY) * (1 - Math.pow(Math.abs(z) / halfSpan, exp));

  const profZ: number[] = [];
  const N = 12;
  for (let i = 0; i <= N; i++) profZ.push(-halfSpan + (2 * halfSpan * i) / N);
  const profile: [number, number][] = [[-halfSpan + 0.32, eaveY - 0.26]]; // eave return lip
  for (const z of profZ) profile.push([z, yAt(z)]);
  profile.push([halfSpan - 0.32, eaveY - 0.26]);
  // Arc length from one eave (texture V follows the slope).
  const arc: number[] = [0];
  for (let i = 1; i < profile.length; i++) {
    arc.push(arc[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  }

  const NX = 8;
  const xs: number[] = [];
  for (let i = 0; i <= NX; i++) xs.push(-halfLen + (2 * halfLen * i) / NX);

  const rnd = mulberry32(1000 + typeIdx * 37 + variant * 101);
  const ridgeC = t.roof === 'thatch' ? new THREE.Color('#6b543a') : new THREE.Color('#3f3a36');
  const eaveC = t.roof === 'thatch' ? new THREE.Color('#9a8560') : new THREE.Color('#6a625b');
  const holeC = new THREE.Color('#241d18'); // missing tiles show dark underlay
  // Missing-tile patches (tile roofs, variant 1): column ranges per row band.
  const patches: { row: number; c0: number; c1: number }[] = [];
  if (t.roof === 'tile' && variant === 1) {
    for (let k = 0; k < 3; k++) {
      const row = 3 + Math.floor(rnd() * 8);
      const c0 = Math.floor(rnd() * (NX - 1));
      patches.push({ row, c0, c1: c0 + 1 });
    }
  }
  const colJitter: number[] = [];
  for (let i = 0; i <= NX; i++) colJitter.push(0.94 + rnd() * 0.12); // thatch weather streaks

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Color();
  const vert = (xi: number, zi: number) => {
    const [z, y] = profile[zi];
    const x = xs[xi];
    let yy = y;
    const tone = Math.abs(z) / halfSpan; // 0 ridge → 1 eave
    tmp.copy(ridgeC).lerp(eaveC, tone * tone * 0.8 + tone * 0.2);
    if (t.roof === 'thatch') tmp.multiplyScalar(colJitter[xi]);
    let missing = false;
    for (const p of patches) if (zi === p.row && xi >= p.c0 && xi <= p.c1) missing = true;
    if (missing) {
      tmp.copy(holeC);
      yy -= 0.04;
    } else if (variant === 1 && t.roof === 'tile') {
      tmp.multiplyScalar(0.92 + ((xi * 7 + zi * 13) % 5) * 0.03);
    }
    positions.push(x, yy, z);
    colors.push(tmp.r, tmp.g, tmp.b);
    uvs.push((x + halfLen) / 1.15, arc[zi] / 1.15);
  };
  for (let zi = 0; zi < profile.length; zi++) for (let xi = 0; xi <= NX; xi++) vert(xi, zi);
  const cols = NX + 1;
  for (let zi = 0; zi < profile.length - 1; zi++) {
    for (let xi = 0; xi < NX; xi++) {
      const A = zi * cols + xi;
      const B = A + 1;
      const Cc = A + cols;
      const D = Cc + 1;
      indices.push(A, Cc, D, A, D, B);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ---------------- one house type (variant 0/1 weathering) ---------------- */

interface HouseGeos {
  frame: THREE.BufferGeometry;
  plank: THREE.BufferGeometry;
  plaster: THREE.BufferGeometry;
  stone: THREE.BufferGeometry;
  roof: THREE.BufferGeometry;
  win: THREE.BufferGeometry;
}

function buildHouseGeos(t: HouseTypeDef, typeIdx: number, variant: number): HouseGeos {
  const frame: THREE.BufferGeometry[] = [];
  const plank: THREE.BufferGeometry[] = [];
  const plaster: THREE.BufferGeometry[] = [];
  const stone: THREE.BufferGeometry[] = [];
  const win: THREE.BufferGeometry[] = [];
  const wallBot = PLINTH_TOP;
  const wallTop = PLINTH_TOP + t.wallH;
  const hw = t.w / 2;
  const hd = t.d / 2;
  const mossVariant = variant === 1;

  const box = (
    list: THREE.BufferGeometry[],
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    color: THREE.ColorRepresentation, ry = 0, rz = 0,
  ) => {
    let g = new THREE.BoxGeometry(w, h, d);
    if (rz) g.rotateZ(rz);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    list.push(paint(g, color));
  };

  // Apron + stone plinth (floor raised ~0.44 m) + wood floor slab.
  box(stone, t.w + 2.4, 0.14, t.d + 2.4 + t.porch, 0, 0.04, t.porch / 2 - 0.3, C.apron);
  box(stone, t.w + 0.5, 0.42, t.d + 0.5, 0, 0.25, 0, C.stone);
  box(stone, t.w + 0.62, 0.1, t.d + 0.62, 0, 0.44, 0, C.stoneDark);
  box(frame, t.w + 0.3, 0.08, t.d + 0.3, 0, PLINTH_TOP - 0.04, 0, C.frameMid);

  // Wall segments between posts (<=1.8 m bays), one plaster panel per house.
  const baysX = Math.max(2, Math.round(t.w / 1.8));
  const baysZ = Math.max(2, Math.round(t.d / 1.8));
  const xs: number[] = [];
  for (let i = 0; i <= baysX; i++) xs.push(-hw + (t.w * i) / baysX);
  const zs: number[] = [];
  for (let i = 0; i <= baysZ; i++) zs.push(-hd + (t.d * i) / baysZ);

  const segWall = (
    x0: number, x1: number, fixed: number, ry: number,
    isPlaster: boolean, mossy: boolean,
  ) => {
    const len = Math.abs(x1 - x0);
    const cx = (x0 + x1) / 2;
    const g = new THREE.BoxGeometry(len - 0.14, t.wallH, 0.09);
    const grad = paintGrad(g, (y) => (isPlaster
      ? C.plasterLo.clone().lerp(C.plaster, clamp((y + t.wallH / 2) / t.wallH, 0, 1))
      : wallColor(y + t.wallH / 2, t.wallH, mossy)));
    if (ry) grad.rotateY(ry);
    const wx = ry ? fixed : cx;
    const wz = ry ? cx : fixed;
    grad.translate(wx, wallBot + t.wallH / 2, wz);
    (isPlaster ? plaster : plank).push(grad);
  };

  for (let i = 0; i < baysX; i++) {
    const mid = (xs[i] + xs[i + 1]) / 2;
    const frontPlaster = t.plasterWall === 'front' && i === Math.floor(baysX / 2) - (baysX > 2 ? 1 : 0);
    const backPlaster = t.plasterWall === 'back' && i === Math.floor(baysX / 2);
    segWall(xs[i], xs[i + 1], hd, 0, frontPlaster, false);
    segWall(xs[i], xs[i + 1], -hd, 0, backPlaster, mossVariant);
    void mid;
  }
  for (let i = 0; i < baysZ; i++) {
    const rightPlaster = t.plasterWall === 'right' && i === Math.floor(baysZ / 2);
    const leftPlaster = t.plasterWall === 'left' && i === Math.floor(baysZ / 2);
    segWall(zs[i], zs[i + 1], hw, Math.PI / 2, rightPlaster, false);
    segWall(zs[i], zs[i + 1], -hw, Math.PI / 2, leftPlaster, mossVariant);
  }

  // Posts at every bay boundary (corners heavier) + sill/mid/top beams.
  for (const bx of xs) {
    const corner = Math.abs(Math.abs(bx) - hw) < 0.01;
    const s = corner ? 0.26 : 0.2;
    box(frame, s, t.wallH, s, bx, wallBot + t.wallH / 2, hd, C.frameDark);
    box(frame, s, t.wallH, s, bx, wallBot + t.wallH / 2, -hd, C.frameDark);
  }
  for (let i = 1; i < baysZ; i++) {
    box(frame, 0.2, t.wallH, 0.2, hw, wallBot + t.wallH / 2, zs[i], C.frameDark);
    box(frame, 0.2, t.wallH, 0.2, -hw, wallBot + t.wallH / 2, zs[i], C.frameDark);
  }
  box(frame, t.w + 0.18, 0.18, t.d + 0.18, 0, wallBot + 0.09, 0, C.frameDark); // sill
  box(frame, t.w + 0.14, 0.15, t.d + 0.14, 0, wallBot + t.wallH * 0.52, 0, C.frameDark); // mid beam
  box(frame, t.w + 0.2, 0.2, t.d + 0.2, 0, wallTop - 0.1, 0, C.frameDark); // top beam

  // Sliding door (2.0 x 0.9) on the front wall: dark recess, frame, panel slid left.
  const doorX = t.w * 0.18;
  box(frame, 0.98, 2.02, 0.1, doorX, wallBot + 1.01, hd + 0.02, C.recess);
  box(frame, 0.15, 2.24, 0.15, doorX - 0.56, wallBot + 1.12, hd + 0.06, C.frameDark);
  box(frame, 0.15, 2.24, 0.15, doorX + 0.56, wallBot + 1.12, hd + 0.06, C.frameDark);
  box(frame, 1.55, 0.17, 0.16, doorX, wallBot + 2.26, hd + 0.06, C.frameDark);
  box(frame, 0.95, 1.98, 0.06, doorX - 0.66, wallBot + 0.99, hd + 0.1, C.doorPanel);
  for (const gx of [-0.28, 0, 0.28]) box(frame, 0.05, 1.8, 0.04, doorX - 0.66 + gx, wallBot + 0.99, hd + 0.14, C.frameDark);
  box(stone, 1.3, 0.14, 0.5, doorX, 0.3, hd + 0.32, C.stoneDark); // threshold

  // Shoji windows: dark frame + warm paper pane + lattice bars.
  const shoji = (x: number, y: number, z: number, ry: number, w: number, h: number) => {
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    const frameG = new THREE.BoxGeometry(w + 0.18, h + 0.18, 0.1);
    frameG.applyMatrix4(m4);
    frame.push(paint(frameG, C.frameDark));
    const pane = new THREE.BoxGeometry(w, h, 0.05);
    pane.applyMatrix4(m4);
    win.push(paint(pane, C.paper));
    for (const off of [-w / 6, w / 6]) {
      const bar = new THREE.BoxGeometry(0.045, h, 0.04).translate(off, 0, 0.06);
      bar.applyMatrix4(m4);
      frame.push(paint(bar, C.frameDark));
    }
    for (const off of [-h / 6, h / 6]) {
      const bar = new THREE.BoxGeometry(w, 0.045, 0.04).translate(0, off, 0.06);
      bar.applyMatrix4(m4);
      frame.push(paint(bar, C.frameDark));
    }
  };
  const winY = wallBot + t.wallH * 0.62;
  shoji(-t.w * 0.27, winY, hd + 0.02, 0, 1.05, 0.82); // front
  shoji(hw + 0.02, winY, -t.d * 0.08, Math.PI / 2, 0.85, 0.72); // right side
  shoji(t.w * 0.12, winY, -hd - 0.02, Math.PI, 0.85, 0.72); // back
  if (t.name === 'storehouse') shoji(-t.w * 0.25, wallBot + t.wallH * 0.8, hd + 0.02, 0, 0.7, 0.5);

  // Engawa veranda: deck, corner posts up to the eave, railing with step gap.
  const deckZ = hd + t.porch / 2 + 0.02;
  const deck = new THREE.BoxGeometry(t.w * 0.94, 0.09, t.porch);
  deck.translate(0, 0.46, deckZ);
  plank.push(paint(deck, C.deck));
  const eaveYAt = (z: number) => {
    const halfSpan = hd + 0.8;
    const ridgeY = wallTop + t.roofH;
    const eaveY = wallTop - 0.22;
    const e = t.roof === 'thatch' ? 1.35 : 1.12;
    return eaveY + (ridgeY - eaveY) * (1 - Math.pow(Math.abs(z) / halfSpan, e));
  };
  const frontZ = hd + t.porch - 0.1;
  for (const sx of [-1, 1]) {
    const px = sx * (t.w * 0.44);
    const topY = eaveYAt(frontZ) - 0.1;
    box(frame, 0.16, topY, 0.16, px, topY / 2 + 0.2, frontZ, C.frameDark);
  }
  // Railing: outer edge in two runs (gap at the door step) + side returns.
  const railRun = (x0: number, x1: number, z: number) => {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    box(frame, len, 0.07, 0.06, cx, 1.36, z, C.frameMid);
    box(frame, len, 0.05, 0.05, cx, 0.96, z, C.frameMid);
    const nb = Math.max(1, Math.round(len / 0.85));
    for (let i = 0; i <= nb; i++) box(frame, 0.055, 0.86, 0.055, x0 + (len * i) / nb, 0.93, z, C.frameMid);
  };
  railRun(-t.w * 0.47, doorX - 0.62, frontZ);
  railRun(doorX + 0.62, t.w * 0.47, frontZ);
  // Stone steps down from the gap.
  box(stone, 1.25, 0.13, 0.42, doorX, 0.3, hd + t.porch + 0.18, C.stone);
  box(stone, 1.4, 0.13, 0.45, doorX, 0.13, hd + t.porch + 0.42, C.stoneDark);

  // Gables (plank for thatch types, plaster for tile types).
  const gableList = t.roof === 'tile' ? plaster : plank;
  for (const sx of [-1, 1]) {
    const gx = sx * (hw - 0.03);
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array([
      gx, wallTop - 0.04, -hd + 0.06,
      gx, wallTop - 0.04, hd - 0.06,
      gx, wallTop + t.roofH - 0.2, 0,
    ]), 3));
    gable.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    gable.computeVertexNormals();
    gableList.push(paint(gable, t.roof === 'tile' ? C.plaster : C.plankHi));
  }

  // Ridge beam + end ornaments.
  const ridgeY = wallTop + t.roofH;
  const ridge = new THREE.CylinderGeometry(0.09, 0.09, t.w + 1.7, 6).rotateZ(Math.PI / 2).translate(0, ridgeY + 0.03, 0);
  frame.push(paint(ridge, '#54402c'));
  for (const sx of [-1, 1]) {
    const ox = sx * (hw + 0.72);
    box(frame, 0.13, 0.52, 0.13, ox, ridgeY + 0.28, 0, C.frameDark);
    box(frame, 0.32, 0.11, 0.32, ox, ridgeY + 0.56, 0, C.frameDark);
    box(frame, 0.1, 0.44, 0.36, ox, ridgeY + 0.3, 0, C.frameMid, 0, sx * 0.5);
  }

  const merge = (gs: THREE.BufferGeometry[]) => {
    const cleaned = gs.map((g) => {
      const c = g.index ? g.toNonIndexed() : g;
      return c;
    });
    return mergeGeometries(cleaned, false)!;
  };
  return {
    frame: merge(frame),
    plank: merge(plank),
    plaster: merge(plaster),
    stone: merge(stone),
    roof: roofGeometry(t, typeIdx, variant),
    win: merge(win),
  };
}

/* ---------------- per-house props (instanced worldwide) ---------------- */

function lanternStoneGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const put = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => parts.push(paint(g, c));
  put(new THREE.BoxGeometry(0.42, 0.14, 0.42).translate(0, 0.07, 0), C.stoneDark);
  put(new THREE.CylinderGeometry(0.075, 0.09, 0.52, 7).translate(0, 0.4, 0), C.stone);
  put(new THREE.BoxGeometry(0.37, 0.08, 0.37).translate(0, 0.7, 0), C.stoneDark);
  put(new THREE.ConeGeometry(0.44, 0.24, 4).rotateY(Math.PI / 4).translate(0, 0.99, 0), C.stone);
  put(new THREE.SphereGeometry(0.07, 6, 5).translate(0, 1.16, 0), C.stoneDark);
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

function lanternGlowGeo(): THREE.BufferGeometry {
  return paint(new THREE.BoxGeometry(0.25, 0.27, 0.25).translate(0, 0.85, 0), C.paper);
}

function firewoodGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const log = (x: number, y: number, z: number) => {
    const g = new THREE.CylinderGeometry(0.07, 0.07, 0.95, 6).rotateZ(Math.PI / 2).translate(x, y, z);
    parts.push(paint(g, '#5d4630'));
  };
  for (const off of [-0.15, 0, 0.15]) log(0, 0.08, off);
  for (const off of [-0.075, 0.075]) log(0, 0.21, off);
  for (const off of [-0.15, 0, 0.15]) log(0, 0.34, off);
  for (const sx of [-1, 1]) {
    parts.push(paint(new THREE.BoxGeometry(0.06, 0.5, 0.06).translate(sx * 0.42, 0.25, 0.18), '#463322'));
    parts.push(paint(new THREE.BoxGeometry(0.06, 0.5, 0.06).translate(sx * 0.42, 0.25, -0.18), '#463322'));
  }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

function barrelGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.3, 0.34, 0.85, 10).translate(0, 0.425, 0), '#7a5a3c'));
  parts.push(paint(new THREE.CylinderGeometry(0.345, 0.345, 0.07, 10).translate(0, 0.2, 0), '#3a2d20'));
  parts.push(paint(new THREE.CylinderGeometry(0.325, 0.325, 0.07, 10).translate(0, 0.66, 0), '#3a2d20'));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

/** Hanging herb bundle; origin at the hanging point (under the eave). */
function herbsGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 4).translate(0, -0.15, 0), '#3a2d20'));
  const cone = new THREE.ConeGeometry(0.17, 0.52, 7).rotateX(Math.PI).translate(0, -0.58, 0);
  parts.push(paint(cone, '#5a7038'));
  parts.push(paint(new THREE.CylinderGeometry(0.05, 0.07, 0.1, 6).translate(0, -0.34, 0), '#8a6a48'));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

function shadowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const s = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(10,8,5,0.52)');
  grad.addColorStop(0.65, 'rgba(10,8,5,0.30)');
  grad.addColorStop(1, 'rgba(10,8,5,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(cv);
}

/* ---------------- village assembly ---------------- */

export function buildVillages(
  heights: Heightfield,
  scene: THREE.Scene,
): { obstacles: CircleObstacle[]; houses: number } {
  const obstacles: CircleObstacle[] = [];
  if (!DEM_RAW) return { obstacles, houses: 0 };
  const villages = DEM_RAW.meta.villages;
  const rndGlobal = mulberry32(CONFIG.world.seed * 17 + 3);

  // Materials.
  const plankMat = plankSurface() as THREE.MeshStandardMaterial;
  plankMat.side = THREE.DoubleSide;
  const frameMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.45 });
  const plasterMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.4 });
  const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.4 });
  const winMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const thatchTex = makeThatchTexture();
  const tileTex = makeTileTexture();
  const thatchMat = new THREE.MeshStandardMaterial({
    color: thatchTex ? '#ffffff' : '#77603d', vertexColors: true, roughness: 1, metalness: 0,
    side: THREE.DoubleSide, envMapIntensity: 0.35,
  });
  if (thatchTex) {
    thatchMat.map = thatchTex;
    thatchMat.bumpMap = thatchTex;
    thatchMat.bumpScale = 0.5;
  }
  const tileMat = new THREE.MeshStandardMaterial({
    color: tileTex ? '#ffffff' : '#4c4540', vertexColors: true, roughness: 0.92, metalness: 0,
    side: THREE.DoubleSide, envMapIntensity: 0.4,
  });
  if (tileTex) {
    tileMat.map = tileTex;
    tileMat.bumpMap = tileTex;
    tileMat.bumpScale = 0.3;
  }
  for (const m of [frameMat, plasterMat, stoneMat, thatchMat, tileMat]) injectHeightFog(m);

  // Build all type x variant geometries once.
  const geos: HouseGeos[][] = TYPES.map((t, ti) => [buildHouseGeos(t, ti, 0), buildHouseGeos(t, ti, 1)]);

  // Instance collectors.
  const inst = new Map<string, THREE.Matrix4[]>();
  const pushInst = (geoKey: string, m: THREE.Matrix4) => {
    const arr = inst.get(geoKey) ?? [];
    arr.push(m);
    inst.set(geoKey, arr);
  };
  const propMats: Record<string, THREE.Matrix4[]> = { lantern: [], lanternGlow: [], wood: [], barrel: [], herbs: [], shadow: [] };
  const fenceGeos: THREE.BufferGeometry[] = [];
  let houseCount = 0;

  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const eu = new THREE.Euler();
  const one = new THREE.Vector3(1, 1, 1);

  villages.forEach((vil, vi) => {
    const rng = mulberry32(7000 + vi * 131 + CONFIG.world.seed);
    const padY = heights.heightAt(vil.x, vil.z);
    const nHouses = (vi === 0 ? 5 : vi === 1 ? 4 : 5) + (rng() < 0.5 ? 1 : 0);

    // Type sequence: shuffled pool, never the same as the previous neighbour.
    const pool: number[] = [];
    while (pool.length < nHouses) {
      const order = [0, 1, 2, 3];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      pool.push(...order);
    }
    const seq: number[] = [];
    let prev = -1;
    for (let i = 0; i < nHouses; i++) {
      let pick = pool[i];
      if (pick === prev) pick = (pick + 1 + Math.floor(rng() * 3)) % 4;
      seq.push(pick);
      prev = pick;
    }
    if (nHouses > 1 && seq[nHouses - 1] === seq[0]) seq[nHouses - 1] = (seq[nHouses - 1] + 1) % 4;

    const ang0 = rng() * Math.PI * 2;
    const ringAngles: number[] = [];
    for (let i = 0; i < nHouses; i++) {
      const ang = ang0 + (i / nHouses) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      const rad = 16 + rng() * 8;
      const hx = vil.x + Math.cos(ang) * rad;
      const hz = vil.z + Math.sin(ang) * rad;
      const t = TYPES[seq[i]];
      const variant = rng() < 0.5 ? 0 : 1;
      const scale = 0.95 + rng() * 0.13;
      const yaw = Math.atan2(vil.x - hx, vil.z - hz) + (rng() - 0.5) * 0.17;
      const gy = heights.heightAt(hx, hz) - 0.08;
      eu.set(0, yaw, 0);
      q4.setFromEuler(eu);
      m4.compose(new THREE.Vector3(hx, gy, hz), q4, new THREE.Vector3(scale, scale, scale));
      const key = `${seq[i]}:${variant}`;
      for (const part of ['frame', 'plank', 'plaster', 'stone', 'roof', 'win'] as const) pushInst(`${part}:${key}`, m4.clone());
      obstacles.push({ x: hx, z: hz, r: Math.max(t.w, t.d) * 0.6 * scale });
      // Phase 1.21 colliders: body box + two front-wall segments flanking
      // the door gap (spec: one footprint box per house, door as a gap;
      // topY is roofline-high so it can never be jump-cleared).
      {
        const topY = gy + 9;
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const toWorld = (lx: number, lz: number) => ({
          x: hx + (lx * cosY + lz * sinY) * scale,
          z: hz + (-lx * sinY + lz * cosY) * scale,
        });
        const body = toWorld(0, -0.1);
        addObb(body.x, body.z, (t.w / 2) * scale, (t.d / 2 - 0.1) * scale, yaw, topY);
        const doorX = t.w * 0.18; // same expression as the prop placement below
        const dx0 = -t.w / 2;
        const dx1 = doorX - 0.5;
        const fl = toWorld((dx0 + dx1) / 2, t.d / 2 - 0.1);
        addObb(fl.x, fl.z, ((dx1 - dx0) / 2) * scale, 0.1 * scale, yaw, topY);
        const dx2 = doorX + 0.5;
        const dx3 = t.w / 2;
        const fr = toWorld((dx2 + dx3) / 2, t.d / 2 - 0.1);
        addObb(fr.x, fr.z, ((dx3 - dx2) / 2) * scale, 0.1 * scale, yaw, topY);
      }
      houseCount++;
      ringAngles.push(ang);

      // Props in house-local space (door +Z).
      const doorX = t.w * 0.18;
      const local = (x: number, y: number, z: number, ry: number) => {
        const lm = new THREE.Matrix4().compose(
          new THREE.Vector3(x, y, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
          one.clone(),
        );
        return m4.clone().multiply(lm);
      };
      propMats.lantern.push(local(doorX + 1.25, 0, t.d / 2 + t.porch + 0.7, rng() * 0.6));
      propMats.lanternGlow.push(propMats.lantern[propMats.lantern.length - 1].clone());
      propMats.wood.push(local(-t.w / 2 - 0.62, 0, 0.4, Math.PI / 2 + (rng() - 0.5) * 0.2));
      propMats.barrel.push(local(t.w * 0.4, 0.5, t.d / 2 + t.porch * 0.45, rng() * Math.PI));
      propMats.herbs.push(local(doorX - 0.95, PLINTH_TOP + t.wallH - 0.28, t.d / 2 + 0.72, (rng() - 0.5) * 0.3));
      // Contact shadow (instanced gradient plane, scaled per house).
      const sm = new THREE.Matrix4().compose(
        new THREE.Vector3(hx, gy + 0.16, hz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
        new THREE.Vector3((t.w + t.porch + 3.4) * scale, 1, (t.d + t.porch + 3.2) * scale),
      );
      propMats.shadow.push(sm);
    }

    // Ring fence on chords between houses, gaps where paths enter the village.
    const exitAngles = villages
      .filter((_, oi) => oi !== vi)
      .map((ov) => Math.atan2(ov.z - vil.z, ov.x - vil.x));
    const fenceRun = (ax: number, az: number, bx: number, bz: number) => {
      const len = Math.hypot(bx - ax, bz - az);
      const yawF = Math.atan2(bx - ax, bz - az);
      const nPost = Math.max(2, Math.round(len / 1.7));
      let prevX = ax;
      let prevZ = az;
      let prevY = heights.heightAt(ax, az);
      for (let i = 1; i <= nPost; i++) {
        const fx = ax + ((bx - ax) * i) / nPost;
        const fz = az + ((bz - az) * i) / nPost;
        const fy = heights.heightAt(fx, fz);
        fenceGeos.push(paint(new THREE.BoxGeometry(0.11, 1.0, 0.11).translate(fx, fy + 0.44, fz), '#5d4630'));
        if (i > 0) {
          const segLen = Math.hypot(fx - prevX, fz - prevZ);
          const my = (fy + prevY) / 2;
          for (const ry of [0.82, 0.52]) {
            const rail = new THREE.BoxGeometry(0.05, 0.07, segLen)
              .rotateY(yawF)
              .translate((fx + prevX) / 2, my + ry, (fz + prevZ) / 2);
            fenceGeos.push(paint(rail, '#6e563e'));
          }
          // Phase 1.21: thin fence collider per segment (topY ~1 m: jumpable).
          addObb((fx + prevX) / 2, (fz + prevZ) / 2, segLen / 2 + 0.06, 0.09, yawF - Math.PI / 2, my + 1.0);
        }
        prevX = fx;
        prevZ = fz;
        prevY = fy;
      }
      void len;
    };
    const ringR = 27.5;
    for (let i = 0; i < ringAngles.length; i++) {
      const a1 = ringAngles[i];
      const a2 = ringAngles[(i + 1) % ringAngles.length];
      let mid = (a1 + a2) / 2;
      if (i === ringAngles.length - 1) mid = a1 + Math.PI / Math.max(1, ringAngles.length);
      const nearExit = exitAngles.some((ea) => {
        let d = Math.abs(((mid - ea) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
        return d < 0.42;
      });
      if (nearExit) continue;
      fenceRun(
        vil.x + Math.cos(a1) * ringR, vil.z + Math.sin(a1) * ringR,
        vil.x + Math.cos(a2) * ringR, vil.z + Math.sin(a2) * ringR,
      );
    }

    // Courtyard dirt disc.
    const courtGeo = new THREE.CircleGeometry(11.5, 26).rotateX(-Math.PI / 2);
    const court = new THREE.Mesh(courtGeo, new THREE.MeshStandardMaterial({ color: '#77644c', roughness: 1 }));
    court.material.polygonOffset = true;
    court.material.polygonOffsetFactor = -1;
    court.position.set(vil.x, padY + 0.05, vil.z);
    court.receiveShadow = true;
    scene.add(court);

    // Centrepieces: well in village 0, shrine in village 1.
    if (vi === 0) buildWell(scene, heights, vil.x, padY, vil.z, obstacles);
    if (vi === 1) buildShrine(scene, heights, vil.x, padY, vil.z, villages[0], obstacles);
    void rndGlobal;
  });

  // Emit instanced house parts.
  const partMats: Record<string, THREE.Material> = {
    frame: frameMat, plank: plankMat, plaster: plasterMat, stone: stoneMat, win: winMat,
  };
  TYPES.forEach((t, ti) => {
    for (let variant = 0; variant < 2; variant++) {
      const g = geos[ti][variant];
      const defs: [string, THREE.BufferGeometry, THREE.Material, boolean][] = [
        ['frame', g.frame, frameMat, true],
        ['plank', g.plank, plankMat, true],
        ['plaster', g.plaster, plasterMat, true],
        ['stone', g.stone, stoneMat, true],
        ['roof', g.roof, t.roof === 'thatch' ? thatchMat : tileMat, true],
        ['win', g.win, winMat, false],
      ];
      for (const [part, geo, mat, cast] of defs) {
        const mats = inst.get(`${part}:${ti}:${variant}`);
        if (!mats?.length) continue;
        const im = new THREE.InstancedMesh(geo, mat, mats.length);
        mats.forEach((mm, i) => im.setMatrixAt(i, mm));
        im.instanceMatrix.needsUpdate = true;
        im.castShadow = cast;
        im.receiveShadow = true;
        im.frustumCulled = false;
        scene.add(im);
      }
    }
  });
  void partMats;

  // Props: one InstancedMesh per prop type (shared geometry worldwide).
  const propGeos: Record<string, THREE.BufferGeometry> = {
    lantern: lanternStoneGeo(), lanternGlow: lanternGlowGeo(), wood: firewoodGeo(), barrel: barrelGeo(), herbs: herbsGeo(),
  };
  const propDefs: [string, THREE.Material, boolean][] = [
    ['lantern', stoneMat, true],
    ['lanternGlow', winMat, false],
    ['wood', frameMat, true],
    ['barrel', frameMat, true],
    ['herbs', frameMat, false],
  ];
  for (const [name, mat, cast] of propDefs) {
    const mats = propMats[name];
    if (!mats.length) continue;
    const im = new THREE.InstancedMesh(propGeos[name], mat, mats.length);
    mats.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast;
    im.receiveShadow = true;
    im.frustumCulled = false;
    scene.add(im);
  }

  // Soft contact shadows under houses.
  const sTex = shadowTexture();
  if (sTex && propMats.shadow.length) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: sTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
    });
    const im = new THREE.InstancedMesh(geo, mat, propMats.shadow.length);
    propMats.shadow.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    im.renderOrder = 2;
    scene.add(im);
  }

  // Ring fences (one merged mesh, world-space).
  if (fenceGeos.length) {
    const merged = mergeGeometries(fenceGeos.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
    const fenceMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    injectHeightFog(fenceMat);
    const fences = new THREE.Mesh(merged, fenceMat);
    fences.castShadow = true;
    fences.receiveShadow = true;
    scene.add(fences);
  }

  console.info(`[houses] built ${houseCount} timber houses in ${villages.length} village clusters`);
  return { obstacles, houses: houseCount };
}

/* ---------------- well + shrine centrepieces ---------------- */

function buildWell(scene: THREE.Scene, heights: Heightfield, x: number, y: number, z: number, obstacles: CircleObstacle[]) {
  const stoneParts: THREE.BufferGeometry[] = [];
  const woodParts: THREE.BufferGeometry[] = [];
  const putStone = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => stoneParts.push(paint(g, c));
  const putWood = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => woodParts.push(paint(g, c));
  putStone(new THREE.CylinderGeometry(0.88, 0.98, 0.92, 10).translate(0, 0.46, 0), '#8b8478');
  putStone(new THREE.CylinderGeometry(0.98, 0.9, 0.14, 10).translate(0, 0.97, 0), '#6f695e');
  for (const sx of [-1, 1]) putWood(new THREE.BoxGeometry(0.13, 1.95, 0.13).translate(sx * 0.95, 0.97, 0), '#463322');
  const bar = new THREE.CylinderGeometry(0.055, 0.055, 2.1, 6).rotateZ(Math.PI / 2).translate(0, 1.78, 0);
  putWood(bar, '#5d4630');
  putWood(new THREE.CylinderGeometry(0.018, 0.018, 0.55, 4).translate(0, 1.5, 0), '#3a2d20');
  putWood(new THREE.CylinderGeometry(0.17, 0.13, 0.26, 7).translate(0, 1.1, 0), '#7a5a3c');
  // Mini gable canopy (thatch-dark slabs).
  for (const s of [-1, 1]) {
    const slab = new THREE.BoxGeometry(2.5, 0.06, 1.05).rotateX(s * 0.62).translate(0, 2.12, s * 0.42);
    putWood(slab, '#6b543a');
  }
  putWood(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 5).rotateZ(Math.PI / 2).translate(0, 2.38, 0), '#54402c');
  const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const woodMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  injectHeightFog(stoneMat);
  injectHeightFog(woodMat);
  const group = new THREE.Group();
  const sm = new THREE.Mesh(mergeGeometries(stoneParts.map((g) => (g.index ? g.toNonIndexed() : g)), false), stoneMat);
  const wm = new THREE.Mesh(mergeGeometries(woodParts.map((g) => (g.index ? g.toNonIndexed() : g)), false), woodMat);
  sm.castShadow = wm.castShadow = true;
  sm.receiveShadow = wm.receiveShadow = true;
  group.add(sm, wm);
  group.position.set(x, y - 0.04, z);
  scene.add(group);
  obstacles.push({ x, z, r: 1.7 });
  addCircle(x, z, 1.7, y + 2.2); // Phase 1.21 well collider
  void heights;
}

function buildShrine(
  scene: THREE.Scene, heights: Heightfield, x: number, y: number, z: number,
  faceToward: { x: number; z: number }, obstacles: CircleObstacle[],
) {
  const yaw = Math.atan2(faceToward.x - x, faceToward.z - z);
  const stoneParts: THREE.BufferGeometry[] = [];
  const woodParts: THREE.BufferGeometry[] = [];
  const putStone = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => stoneParts.push(paint(g, c));
  const putWood = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => woodParts.push(paint(g, c));
  // Gravel apron + plinth.
  putStone(new THREE.CylinderGeometry(2.3, 2.5, 0.1, 18).translate(0, 0.05, 0), '#cfc4a8');
  putStone(new THREE.BoxGeometry(1.5, 0.32, 1.1).translate(0, 0.26, 0), '#8b8478');
  // Hokora body + tiny gable roof.
  for (const sx of [-0.3, 0.3]) for (const sz of [-0.22, 0.22])
    putWood(new THREE.BoxGeometry(0.09, 0.62, 0.09).translate(sx, 0.73, sz), '#463322');
  putWood(new THREE.BoxGeometry(0.72, 0.66, 0.55).translate(0, 0.75, 0), '#6e563e');
  putWood(new THREE.BoxGeometry(0.4, 0.44, 0.04).translate(0, 0.75, 0.29), '#2a1e12');
  for (const s of [-1, 1]) {
    const slab = new THREE.BoxGeometry(1.05, 0.05, 0.62).rotateX(s * 0.55).translate(0, 1.24, s * 0.24);
    putWood(slab, '#54402c');
  }
  // Small torii gate in front (+Z local, faces the path/spawn village).
  for (const sx of [-0.55, 0.55]) putWood(new THREE.CylinderGeometry(0.07, 0.08, 1.85, 7).translate(sx, 0.92, 1.35), '#7a4a38');
  putWood(new THREE.BoxGeometry(1.95, 0.15, 0.18).translate(0, 1.88, 1.35), '#7a4a38');
  putWood(new THREE.BoxGeometry(1.55, 0.11, 0.14).translate(0, 1.5, 1.35), '#7a4a38');
  putStone(new THREE.BoxGeometry(0.34, 0.1, 0.34).translate(-0.55, 0.05, 1.35), '#6f695e');
  putStone(new THREE.BoxGeometry(0.34, 0.1, 0.34).translate(0.55, 0.05, 1.35), '#6f695e');
  const stoneMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const woodMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  injectHeightFog(stoneMat);
  injectHeightFog(woodMat);
  const group = new THREE.Group();
  const sm = new THREE.Mesh(mergeGeometries(stoneParts.map((g) => (g.index ? g.toNonIndexed() : g)), false), stoneMat);
  const wm = new THREE.Mesh(mergeGeometries(woodParts.map((g) => (g.index ? g.toNonIndexed() : g)), false), woodMat);
  sm.castShadow = wm.castShadow = true;
  sm.receiveShadow = wm.receiveShadow = true;
  group.add(sm, wm);
  group.position.set(x, y - 0.03, z);
  group.rotation.y = yaw;
  scene.add(group);
  obstacles.push({ x, z, r: 2.0 });
  addCircle(x, z, 2.0, y + 3.0); // Phase 1.21 shrine collider
  void heights;
}
