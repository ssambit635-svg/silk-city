import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp } from '../config';
import { injectHeightFog } from './heightfog';
import { mulberry32, paint, type CircleObstacle } from './props';
import { plankSurface } from '../render/groundMaterials';
import { addCircle, addObb } from './collision';
import { DEM_RAW } from './demdata';
import { HOUSE_DIMS, VILLAGE_LAYOUT, type Heightfield } from './heightfield';

/*
 * Phase 1.22: ONE Japanese feudal farming village (minka) at the spawn
 * village — replaces the Phase 1.20 scattered ring clusters.
 *
 * Layout (from heightfield.ts VILLAGE_LAYOUT, baked into the terrain):
 * main road along the valley floor, 12 houses on the east slope facing the
 * road (two rows), terraced paddies below the road to the river, shrine on
 * the SE knoll up stone steps (torii at the foot, chozuya basin, bell rope,
 * flanking toro lanterns), cedar/maple by the shrine, one persimmon tree.
 *
 * Architecture: irimoya (hip-and-gable) roofs — steep upper slopes (43 deg
 * thatch / 40 deg tile) over a flared hip skirt, deep 1.1-1.35 m eaves with
 * visible rafter ends, small gable triangles; dark weathered posts/beams,
 * warm plaster infill over a darker lower wood band, shoji paper fronts
 * with warm glow, engawa veranda ~1 m, stone plinth + entrance steps.
 * Three types (farmhouse / cottage / longhouse) + shrine hall; repeated
 * parts are instanced per type (one variant geometry; per-house variation
 * via instance tint + yaw/scale jitter). Colliders: Phase 1.21 OBB system
 * (house body + front segments with door gap, porch rail, fences, stone
 * walls, torii pillars, trees). Steps and paddy banks are walkable (no
 * colliders; the baked terrain is the walking surface).
 */

const PLINTH_TOP = 0.48; // floor raised ~0.4 m on stone

interface HouseTypeDef {
  name: string;
  w: number;
  d: number;
  wallH: number; // floor -> eave underside (interior ceiling ~2.6 m)
  roof: 'thatch' | 'tile';
  porch: number; // engawa depth (m)
}

const TYPES: HouseTypeDef[] = HOUSE_DIMS.map((d, i) => ({
  name: ['farmhouse', 'cottage', 'longhouse'][i],
  w: d.w, d: d.d, wallH: 2.6, roof: d.roof, porch: d.porch,
}));
const SHRINE_TYPE: HouseTypeDef = { name: 'shrine', w: 4.4, d: 3.6, wallH: 2.5, roof: 'tile', porch: 0.7 };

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
  plankLo: new THREE.Color('#6f5942'), // lower band: darker, weathered
  plankHi: new THREE.Color('#8a7357'),
  moss: new THREE.Color('#77864f'), // mossy north/back wall tint
  plaster: new THREE.Color('#eadfc6'),
  plasterLo: new THREE.Color('#d3c4a6'),
  stone: new THREE.Color('#8b8478'),
  stoneDark: new THREE.Color('#6f695e'),
  doorPanel: new THREE.Color('#7a5a3c'),
  recess: new THREE.Color('#17100b'),
  paper: new THREE.Color('#ffc978'),
  deck: new THREE.Color('#9a7c5c'),
  apron: new THREE.Color('#7d6f5c'),
  bamboo: new THREE.Color('#9c8a58'),
  bambooDark: new THREE.Color('#77683f'),
  vermilion: new THREE.Color('#b23a24'),
  gold: new THREE.Color('#c9a94e'),
};

function lowerWallColor(y: number, mossy: boolean): THREE.Color {
  const t = clamp(y / 1.02, 0, 1);
  const c = C.plankLo.clone().lerp(C.plankHi, t * 0.55);
  if (mossy) c.lerp(C.moss, clamp((0.75 - t) * 1.1, 0, 0.6));
  return c;
}
function plasterColor(y: number, mossy: boolean): THREE.Color {
  const c = C.plasterLo.clone().lerp(C.plaster, clamp(y, 0, 1));
  if (mossy) c.lerp(C.moss, 0.28);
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
  // Darker weathering bands across the slope (kayabuki layer lines).
  for (const y0 of [58, 168]) {
    g.fillStyle = 'rgba(38,28,16,0.34)';
    g.fillRect(0, y0, s, 30);
    g.fillStyle = 'rgba(226,204,156,0.20)';
    g.fillRect(0, y0 + 30, s, 4);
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

/* ---------------- irimoya roof ---------------- */

interface RoofParams {
  wallTop: number; eaveY: number; breakY: number; ridgeY: number;
  ov: number; ovB: number; skirtRise: number;
  halfSpanE: number; halfSpanB: number; halfLenE: number; halfLenB: number;
  ridgeHalf: number;
}

function roofParams(t: HouseTypeDef): RoofParams {
  const wallTop = PLINTH_TOP + t.wallH;
  const ov = t.roof === 'thatch' ? 1.35 : 1.1; // deep eaves
  const ovB = ov * 0.45;
  const eaveY = wallTop - 0.32;
  const skirtRise = 0.55;
  const breakY = eaveY + skirtRise;
  const halfSpanB = t.d / 2 + ovB;
  const halfLenB = t.w / 2 + ovB;
  const tanU = t.roof === 'thatch' ? Math.tan((43 * Math.PI) / 180) : Math.tan((40 * Math.PI) / 180);
  const ridgeY = breakY + halfSpanB * tanU;
  const hipRun = halfSpanB * 0.92;
  const ridgeHalf = Math.max(0.35, halfLenB - hipRun);
  return {
    wallTop, eaveY, breakY, ridgeY, ov, ovB, skirtRise,
    halfSpanE: t.d / 2 + ov, halfSpanB, halfLenE: t.w / 2 + ov, halfLenB,
    ridgeHalf,
  };
}

/** Roof-surface height at local z (front slope, ignoring hips) — for rafters/posts. */
function skirtYAt(rp: RoofParams, z: number): number {
  const az = Math.abs(z);
  if (az <= rp.halfSpanB) {
    return rp.ridgeY - (rp.ridgeY - rp.breakY) * (az / rp.halfSpanB);
  }
  const run = Math.max(0.05, rp.ov - rp.ovB);
  return rp.eaveY + (rp.breakY - rp.eaveY) * clamp((rp.halfSpanE - az) / run, 0, 1);
}

function roofGeometry(t: HouseTypeDef, typeIdx: number): THREE.BufferGeometry {
  const rp = roofParams(t);
  const { eaveY, breakY, ridgeY, halfSpanE, halfSpanB, halfLenE, halfLenB, ridgeHalf } = rp;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ridgeC = t.roof === 'thatch' ? new THREE.Color('#6b543a') : new THREE.Color('#3f3a36');
  const eaveC = t.roof === 'thatch' ? new THREE.Color('#9a8560') : new THREE.Color('#6a625b');
  const holeC = new THREE.Color('#241d18');
  const rnd = mulberry32(1000 + typeIdx * 37);
  const colJitter: number[] = [];
  for (let i = 0; i <= 10; i++) colJitter.push(0.94 + rnd() * 0.12);
  const bandFactor = (t01: number) => {
    let f = 1;
    for (const b of [0.42, 0.72]) {
      const d = (t01 - b) / 0.07;
      f -= 0.16 * Math.exp(-d * d);
    }
    return f;
  };
  const slopeLenU = Math.hypot(halfSpanB, ridgeY - breakY);
  const skirtLen = Math.hypot(rp.ov - rp.ovB, rp.skirtRise);

  type V3 = [number, number, number];
  const face = (
    nu: number, nv: number,
    point: (iu: number, iv: number) => V3,
    tOf: (iu: number, iv: number) => number,
    vOf: (iu: number, iv: number, p: V3) => number,
  ) => {
    const grid: number[][] = [];
    for (let iv = 0; iv <= nv; iv++) {
      grid.push([]);
      for (let iu = 0; iu <= nu; iu++) {
        const p = point(iu / nu, iv / nv);
        const t01 = tOf(iu / nu, iv / nv);
        const col = ridgeC.clone().lerp(eaveC, t01 * t01 * 0.8 + t01 * 0.2).multiplyScalar(bandFactor(t01));
        if (t.roof === 'thatch') col.multiplyScalar(colJitter[Math.min(10, iu)]);
        if (t.roof === 'tile' && typeIdx === 1 && iu >= 2 && iu <= 3 && iv >= 1 && iv <= 2) col.copy(holeC);
        positions.push(p[0], p[1], p[2]);
        colors.push(col.r, col.g, col.b);
        uvs.push(p[0] / 1.15, vOf(iu / nu, iv / nv, p) / 1.15);
        grid[iv].push(positions.length / 3 - 1);
      }
    }
    for (let iv = 0; iv < nv; iv++) {
      for (let iu = 0; iu < nu; iu++) {
        const A = grid[iv][iu];
        const B = grid[iv][iu + 1];
        const Cc = grid[iv + 1][iu];
        const D = grid[iv + 1][iu + 1];
        indices.push(A, Cc, D, A, D, B);
      }
    }
  };

  for (const s of [1, -1]) {
    // Upper slope: trapezoid grid ridge segment -> break line; the side
    // edges are the hip lines down to the break corners (no degenerate runs).
    face(10, 4, (uu, tt) => {
      const xTop = -ridgeHalf + 2 * ridgeHalf * uu;
      const xBot = -halfLenB + 2 * halfLenB * uu;
      return [
        xTop + (xBot - xTop) * tt,
        ridgeY + (breakY - ridgeY) * tt,
        s * halfSpanB * tt,
      ];
    }, (_uu, tt) => tt * 0.62, (_uu, tt) => tt * slopeLenU);
    // Hip skirt: break line -> deep eave edge.
    face(10, 2, (uu, tt) => {
      const xb = -halfLenB + 2 * halfLenB * uu;
      const xe = -halfLenE + 2 * halfLenE * uu;
      return [xb + (xe - xb) * tt, breakY + (eaveY - breakY) * tt, s * (halfSpanB + (halfSpanE - halfSpanB) * tt)];
    }, (_uu, tt) => 0.62 + tt * 0.38, (_uu, tt) => slopeLenU + tt * skirtLen);
  }
  for (const s of [1, -1]) {
    // Skirt wrap at the gable ends.
    face(2, 2, (uu, tt) => {
      const zb = -halfSpanB + 2 * halfSpanB * uu;
      const ze = -halfSpanE + 2 * halfSpanE * uu;
      return [s * (halfLenB + (halfLenE - halfLenB) * tt), breakY + (eaveY - breakY) * tt, zb + (ze - zb) * tt];
    }, (_uu, tt) => 0.62 + tt * 0.38, (_uu, tt) => slopeLenU + tt * skirtLen * 0.6);
    // Upper hip end triangle (ridge end -> break corners).
    const R: V3 = [s * ridgeHalf, ridgeY, 0];
    const Bf: V3 = [s * halfLenB, breakY, halfSpanB];
    const Bb: V3 = [s * halfLenB, breakY, -halfSpanB];
    const base = positions.length / 3;
    for (const [p, t01] of [[R, 0.1], [Bf, 0.62], [Bb, 0.62]] as [V3, number][]) {
      const col = ridgeC.clone().lerp(eaveC, t01).multiplyScalar(bandFactor(t01));
      positions.push(p[0], p[1], p[2]);
      colors.push(col.r, col.g, col.b);
      uvs.push(p[0] / 1.15, (1 - t01) * slopeLenU / 1.15);
    }
    indices.push(base, base + 1, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* ---------------- one house type ---------------- */

interface HouseGeos {
  frame: THREE.BufferGeometry;
  plank: THREE.BufferGeometry;
  plaster: THREE.BufferGeometry;
  stone: THREE.BufferGeometry;
  roof: THREE.BufferGeometry;
  win: THREE.BufferGeometry;
}

function buildHouseGeos(t: HouseTypeDef, typeIdx: number): HouseGeos {
  const frame: THREE.BufferGeometry[] = [];
  const plank: THREE.BufferGeometry[] = [];
  const plaster: THREE.BufferGeometry[] = [];
  const stone: THREE.BufferGeometry[] = [];
  const win: THREE.BufferGeometry[] = [];
  const wallBot = PLINTH_TOP;
  const wallTop = PLINTH_TOP + t.wallH;
  const lowerH = 1.02;
  const upperBot = wallBot + lowerH;
  const upperH = t.wallH - lowerH;
  const hw = t.w / 2;
  const hd = t.d / 2;
  const rp = roofParams(t);

  const box = (
    list: THREE.BufferGeometry[],
    w: number, h: number, d: number,
    x: number, y: number, z: number,
    color: THREE.ColorRepresentation, ry = 0, rz = 0, rx = 0,
  ) => {
    let g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    if (rz) g.rotateZ(rz);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    list.push(paint(g, color));
  };

  // Apron + stone plinth (floor raised 0.44 m) + wood floor slab.
  box(stone, t.w + 2.4, 0.14, t.d + 2.4 + t.porch, 0, 0.04, t.porch / 2 - 0.3, C.apron);
  box(stone, t.w + 0.5, 0.42, t.d + 0.5, 0, 0.25, 0, C.stone);
  box(stone, t.w + 0.62, 0.1, t.d + 0.62, 0, 0.44, 0, C.stoneDark);
  box(frame, t.w + 0.3, 0.08, t.d + 0.3, 0, PLINTH_TOP - 0.04, 0, C.frameMid);

  const baysX = Math.max(2, Math.round(t.w / 1.8));
  const baysZ = Math.max(2, Math.round(t.d / 1.8));
  const xs: number[] = [];
  for (let i = 0; i <= baysX; i++) xs.push(-hw + (t.w * i) / baysX);
  const zs: number[] = [];
  for (let i = 0; i <= baysZ; i++) zs.push(-hd + (t.d * i) / baysZ);
  const doorX = t.w * 0.18;
  let doorBay = 0;
  for (let i = 0; i < baysX; i++) if (doorX >= xs[i] && doorX <= xs[i + 1]) doorBay = i;

  // Lower wood band (all walls) — darker weathered boards, mossy on the back.
  const lowerBand = (x0: number, x1: number, fixed: number, ry: number, mossy: boolean) => {
    const len = Math.abs(x1 - x0);
    const cx = (x0 + x1) / 2;
    const g = new THREE.BoxGeometry(len - 0.14, lowerH, 0.09);
    const grad = paintGrad(g, (y) => lowerWallColor(y + lowerH / 2, mossy));
    if (ry) grad.rotateY(ry);
    grad.translate(ry ? fixed : cx, wallBot + lowerH / 2, ry ? cx : fixed);
    plank.push(grad);
  };
  for (let i = 0; i < baysX; i++) {
    if (i !== doorBay) lowerBand(xs[i], xs[i + 1], hd, 0, false);
    lowerBand(xs[i], xs[i + 1], -hd, 0, true);
  }
  for (let i = 0; i < baysZ; i++) {
    lowerBand(zs[i], zs[i + 1], hw, Math.PI / 2, false);
    lowerBand(zs[i], zs[i + 1], -hw, Math.PI / 2, true);
  }

  // Upper walls: plaster infill; front bays are shoji except the door bay.
  const shoji = (x: number, y: number, z: number, ry: number, w: number, h: number) => {
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    const frameG = new THREE.BoxGeometry(w + 0.16, h + 0.16, 0.1);
    frameG.applyMatrix4(m4);
    frame.push(paint(frameG, C.frameDark));
    const pane = new THREE.BoxGeometry(w, h, 0.05);
    pane.applyMatrix4(m4);
    win.push(paint(pane, C.paper));
    for (const off of [-w / 6, w / 6]) {
      const bar = new THREE.BoxGeometry(0.045, h, 0.04).translate(off, 0, 0.07);
      bar.applyMatrix4(m4);
      frame.push(paint(bar, C.frameDark));
    }
    for (const off of [-h / 6, h / 6]) {
      const bar = new THREE.BoxGeometry(w, 0.045, 0.04).translate(0, off, 0.07);
      bar.applyMatrix4(m4);
      frame.push(paint(bar, C.frameDark));
    }
  };
  const upperPanel = (x0: number, x1: number, fixed: number, ry: number, mossy: boolean) => {
    const len = Math.abs(x1 - x0);
    const cx = (x0 + x1) / 2;
    const g = new THREE.BoxGeometry(len - 0.14, upperH, 0.09);
    const grad = paintGrad(g, (y) => plasterColor((y + upperH / 2) / upperH, mossy));
    if (ry) grad.rotateY(ry);
    grad.translate(ry ? fixed : cx, upperBot + upperH / 2, ry ? cx : fixed);
    plaster.push(grad);
  };
  const upperY = upperBot + upperH / 2;
  for (let i = 0; i < baysX; i++) {
    if (i === doorBay) {
      // Full-height plank infill flanking the door within its bay.
      for (const [a, b] of [[xs[i], doorX - 0.52], [doorX + 0.52, xs[i + 1]]] as [number, number][]) {
        if (b - a < 0.06) continue;
        const g = new THREE.BoxGeometry(b - a - 0.06, t.wallH, 0.09);
        const grad = paintGrad(g, (y) => lowerWallColor(clamp((y + t.wallH / 2), 0, 1.4), false));
        grad.translate((a + b) / 2, wallBot + t.wallH / 2, hd);
        plank.push(grad);
      }
    } else {
      const cx = (xs[i] + xs[i + 1]) / 2;
      shoji(cx, upperY, hd + 0.01, 0, (xs[i + 1] - xs[i]) - 0.34, upperH - 0.14);
    }
    upperPanel(xs[i], xs[i + 1], -hd, 0, true);
  }
  for (let i = 0; i < baysZ; i++) {
    upperPanel(zs[i], zs[i + 1], hw, Math.PI / 2, false);
    upperPanel(zs[i], zs[i + 1], -hw, Math.PI / 2, true);
  }
  // One small shoji on the right side wall.
  shoji(hw + 0.01, upperY, 0, Math.PI / 2, 0.85, upperH - 0.3);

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
  box(frame, t.w + 0.14, 0.15, t.d + 0.14, 0, upperBot - 0.02, 0, C.frameDark); // mid beam (band top)
  box(frame, t.w + 0.2, 0.2, t.d + 0.2, 0, wallTop - 0.1, 0, C.frameDark); // top beam

  // Sliding door (2.0 x 0.9) on the front wall: dark recess, frame, panel slid left.
  box(frame, 0.98, 2.02, 0.1, doorX, wallBot + 1.01, hd + 0.02, C.recess);
  box(frame, 0.15, 2.24, 0.15, doorX - 0.56, wallBot + 1.12, hd + 0.06, C.frameDark);
  box(frame, 0.15, 2.24, 0.15, doorX + 0.56, wallBot + 1.12, hd + 0.06, C.frameDark);
  box(frame, 1.55, 0.17, 0.16, doorX, wallBot + 2.26, hd + 0.06, C.frameDark);
  box(frame, 0.95, 1.98, 0.06, doorX - 0.66, wallBot + 0.99, hd + 0.1, C.doorPanel);
  for (const gx of [-0.28, 0, 0.28]) box(frame, 0.05, 1.8, 0.04, doorX - 0.66 + gx, wallBot + 0.99, hd + 0.14, C.frameDark);
  box(stone, 1.3, 0.14, 0.5, doorX, 0.3, hd + 0.32, C.stoneDark); // threshold

  // Engawa veranda: deck, corner posts up to the eave skirt, railing with step gap.
  const deckZ = hd + t.porch / 2 + 0.02;
  const deck = new THREE.BoxGeometry(t.w * 0.94, 0.09, t.porch);
  deck.translate(0, 0.46, deckZ);
  plank.push(paint(deck, C.deck));
  const frontZ = hd + t.porch - 0.06;
  for (const sx of [-1, 1]) {
    const px = sx * (t.w * 0.44);
    const topY = skirtYAt(rp, frontZ) - 0.12;
    box(frame, 0.16, topY, 0.16, px, topY / 2 + 0.2, frontZ, C.frameDark);
  }
  const railRun = (x0: number, x1: number) => {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    box(frame, len, 0.07, 0.06, cx, 1.36, frontZ, C.frameMid);
    box(frame, len, 0.05, 0.05, cx, 0.96, frontZ, C.frameMid);
    const nb = Math.max(1, Math.round(len / 0.85));
    for (let i = 0; i <= nb; i++) box(frame, 0.055, 0.86, 0.055, x0 + (len * i) / nb, 0.93, frontZ, C.frameMid);
  };
  railRun(-t.w * 0.47, doorX - 0.62);
  railRun(doorX + 0.62, t.w * 0.47);
  // Stone entrance steps down from the engawa gap.
  box(stone, 1.25, 0.13, 0.42, doorX, 0.3, hd + t.porch + 0.18, C.stone);
  box(stone, 1.4, 0.13, 0.45, doorX, 0.13, hd + t.porch + 0.42, C.stoneDark);

  // Visible rafter ends under the deep front/back eaves.
  const skirtAng = Math.atan2(rp.skirtRise, Math.max(0.05, rp.ov - rp.ovB));
  for (const s of [1, -1]) {
    const z0 = s * (hd - 0.05);
    const z1 = s * (hd + rp.ov + 0.18);
    const y0 = skirtYAt(rp, z0) - 0.06;
    const y1 = skirtYAt(rp, z1) - 0.06;
    const len = Math.hypot(y0 - y1, Math.abs(z1 - z0)) + 0.1;
    for (let x = -hw + 0.3; x <= hw - 0.2; x += 0.5) {
      box(frame, 0.07, 0.1, len, x, (y0 + y1) / 2, (z0 + z1) / 2, C.frameMid, 0, 0, s * skirtAng);
    }
  }

  // Small gable triangles at the wall planes (below the roof surface).
  const gableList = t.roof === 'tile' ? plaster : plank;
  // Apex must stay under the hip-end roof surface at the wall plane
  // (surface point on the ridge-end -> break-midpoint line at x = hw).
  const hipT = clamp((hw - rp.ridgeHalf) / Math.max(0.05, rp.halfLenB - rp.ridgeHalf), 0, 1);
  const surfY = rp.ridgeY + (rp.breakY - rp.ridgeY) * hipT;
  const apexY = wallTop + (surfY - wallTop) * 0.92;
  for (const sx of [-1, 1]) {
    const gx = sx * (hw - 0.03);
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array([
      gx, wallTop - 0.04, -hd + 0.06,
      gx, wallTop - 0.04, hd - 0.06,
      gx, apexY, 0,
    ]), 3));
    gable.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
    gable.computeVertexNormals();
    gableList.push(paint(gable, t.roof === 'tile' ? C.plaster : C.plankHi));
  }

  // Ridge beam + onigawara end ornaments.
  const ridgeLen = rp.ridgeHalf * 2 + 0.35;
  const ridge = new THREE.CylinderGeometry(0.09, 0.09, ridgeLen, 6).rotateZ(Math.PI / 2).translate(0, rp.ridgeY + 0.04, 0);
  frame.push(paint(ridge, '#54402c'));
  for (const sx of [-1, 1]) {
    const ox = sx * (rp.ridgeHalf + 0.1);
    box(frame, 0.13, 0.5, 0.13, ox, rp.ridgeY + 0.26, 0, C.frameDark);
    box(frame, 0.32, 0.11, 0.32, ox, rp.ridgeY + 0.54, 0, C.frameDark);
    box(frame, 0.1, 0.42, 0.34, ox, rp.ridgeY + 0.28, 0, C.frameMid, 0, sx * 0.5);
  }

  const merge = (gs: THREE.BufferGeometry[]) => {
    const cleaned = gs.map((g) => (g.index ? g.toNonIndexed() : g));
    return mergeGeometries(cleaned, false)!;
  };
  return {
    frame: merge(frame),
    plank: merge(plank),
    plaster: merge(plaster),
    stone: merge(stone),
    roof: roofGeometry(t, typeIdx),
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

/** Rice drying rack: two posts, crossbar, hanging sheaves. Origin at ground centre. */
function riceRackGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const put = (g: THREE.BufferGeometry, c: THREE.ColorRepresentation) => parts.push(paint(g, c));
  for (const sx of [-1.15, 1.15]) {
    put(new THREE.CylinderGeometry(0.045, 0.055, 1.95, 6).translate(sx, 0.97, 0), C.frameMid);
  }
  put(new THREE.CylinderGeometry(0.035, 0.035, 2.9, 6).rotateZ(Math.PI / 2).translate(0, 1.82, 0), C.frameMid);
  put(new THREE.CylinderGeometry(0.03, 0.03, 2.9, 6).rotateZ(Math.PI / 2).translate(0, 1.2, 0), C.frameMid);
  const rnd = mulberry32(515);
  for (let i = 0; i < 7; i++) {
    const x = -1.05 + i * 0.35;
    const top = i % 2 === 0 ? 1.82 : 1.2;
    put(new THREE.ConeGeometry(0.17, 0.62, 6).rotateX(Math.PI).translate(x, top - 0.36, (rnd() - 0.5) * 0.14), C.gold);
    put(new THREE.CylinderGeometry(0.02, 0.03, 0.14, 5).translate(x, top - 0.06, 0), '#8a6a48');
  }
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

/* ---------------- village trees (one merged mesh) ---------------- */

function mergePainted(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;
}

function sugiGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.16, 0.26, 4.6, 7).translate(0, 2.3, 0), '#5a4230'));
  const tiers: [number, number, number][] = [[1.75, 2.7, 3.5], [1.35, 2.4, 5.1], [0.95, 2.1, 6.6], [0.55, 1.7, 8.0]];
  const lo = new THREE.Color('#243d22');
  const hi = new THREE.Color('#3d5c33');
  tiers.forEach(([r, h, y], i) => {
    const cone = new THREE.ConeGeometry(r, h, 9);
    cone.translate(0, y, 0);
    parts.push(paintGrad(cone, (yy) => lo.clone().lerp(hi, clamp((yy - (y - h / 2)) / h, 0, 1) * (0.6 + i * 0.13))));
  });
  return mergePainted(parts);
}

function momijiGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.16, 2.2, 6);
  trunk.translate(0, 1.1, 0);
  parts.push(paint(trunk, '#6a5540'));
  const cols = ['#b5502a', '#a33f26', '#8f6b2f', '#b97a33'];
  const blobs: [number, number, number, number][] = [
    [0, 3.1, 0, 1.35], [-1.1, 2.7, 0.3, 0.95], [1.05, 2.8, -0.25, 1.0], [0.3, 2.9, 0.9, 0.85], [-0.4, 3.3, -0.8, 0.8],
  ];
  blobs.forEach(([x, y, z, r], i) => {
    const branch = new THREE.CylinderGeometry(0.045, 0.07, 1.5, 5);
    branch.translate(0, 0.75, 0);
    const m = new THREE.Matrix4().makeRotationFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(x, y - 1.6, z).normalize()),
    );
    branch.applyMatrix4(m);
    branch.translate(0, 1.6, 0);
    parts.push(paint(branch, '#6a5540'));
    const s = new THREE.SphereGeometry(r, 8, 6);
    s.scale(1.25, 0.72, 1.25);
    s.translate(x, y, z);
    parts.push(paintGrad(s, () => new THREE.Color(cols[i % cols.length])));
  });
  return mergePainted(parts);
}

function persimmonGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(paint(new THREE.CylinderGeometry(0.11, 0.17, 2.0, 6).translate(0, 1.0, 0), '#5d4a38'));
  const crown: [number, number, number, number][] = [[0, 2.9, 0, 1.1], [-0.8, 2.5, 0.2, 0.8], [0.75, 2.6, -0.2, 0.85], [0.1, 3.4, 0.4, 0.75]];
  const lo = new THREE.Color('#3d5c2e');
  const hi = new THREE.Color('#5d7d3a');
  for (const [x, y, z, r] of crown) {
    const s = new THREE.SphereGeometry(r, 8, 6);
    s.translate(x, y, z);
    parts.push(paintGrad(s, (yy) => lo.clone().lerp(hi, clamp((yy - (y - r)) / (2 * r), 0, 1))));
  }
  const rnd = mulberry32(88);
  for (let i = 0; i < 26; i++) {
    const [cx, cy, cz, r] = crown[Math.floor(rnd() * crown.length)];
    const th = rnd() * Math.PI * 2;
    const ph = Math.acos(2 * rnd() - 1);
    const fr = new THREE.SphereGeometry(0.065, 6, 5);
    fr.translate(
      cx + r * Math.sin(ph) * Math.cos(th) * 1.02,
      cy + r * Math.cos(ph) * 1.02,
      cz + r * Math.sin(ph) * Math.sin(th) * 1.02,
    );
    parts.push(paint(fr, '#e07b24'));
  }
  return mergePainted(parts);
}

/* ---------------- village assembly ---------------- */

export function buildVillages(
  heights: Heightfield,
  scene: THREE.Scene,
): { obstacles: CircleObstacle[]; houses: number } {
  const obstacles: CircleObstacle[] = [];
  if (!DEM_RAW || !VILLAGE_LAYOUT) return { obstacles, houses: 0 };
  const L = VILLAGE_LAYOUT;
  const rng = mulberry32(7000 + 131 + 17);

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
  const foliageMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, envMapIntensity: 0.35 });
  for (const m of [frameMat, plasterMat, stoneMat, thatchMat, tileMat, foliageMat]) injectHeightFog(m);

  const geos = TYPES.map((t, ti) => buildHouseGeos(t, ti));
  const shrineGeos = buildHouseGeos(SHRINE_TYPE, 3);

  // Instance collectors.
  const inst = new Map<string, THREE.Matrix4[]>();
  const pushInst = (geoKey: string, m: THREE.Matrix4) => {
    const arr = inst.get(geoKey) ?? [];
    arr.push(m);
    inst.set(geoKey, arr);
  };
  const houseTints: THREE.Color[][] = [[], [], []];
  const propMats: Record<string, THREE.Matrix4[]> = {
    lantern: [], lanternGlow: [], wood: [], barrel: [], herbs: [], rack: [], shadow: [],
  };
  const woodParts: THREE.BufferGeometry[] = []; // fences, torii, racks' posts — frameMat
  const stoneParts: THREE.BufferGeometry[] = []; // steps, stone walls, chozuya — stoneMat

  const at = (u: number, p: number) => ({ x: L.ox + L.ux * u + L.px * p, z: L.oz + L.uz * u + L.pz * p });
  const worldBox = (
    list: THREE.BufferGeometry[], w: number, h: number, d: number,
    x: number, y: number, z: number, color: THREE.ColorRepresentation, ry = 0,
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    list.push(paint(g, color));
  };

  /* ---- houses ---- */
  for (const hs of L.houses) {
    const t = TYPES[hs.type];
    const gy = heights.heightAt(hs.x, hs.z) - 0.06;
    const yaw = hs.yaw;
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(hs.x, gy, hs.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3(hs.scale, hs.scale, hs.scale),
    );
    for (const part of ['frame', 'plank', 'plaster', 'stone', 'roof', 'win'] as const) {
      pushInst(`${part}:${hs.type}`, m4);
    }
    const mossy = rng() < 0.3;
    const tone = 0.92 + rng() * 0.08;
    houseTints[hs.type].push(mossy
      ? new THREE.Color(tone * 0.9, tone * 0.98, tone * 0.84)
      : new THREE.Color(tone, tone * (0.98 + rng() * 0.03), tone * 0.97));
    obstacles.push({ x: hs.x, z: hs.z, r: Math.max(t.w, t.d) * 0.62 * hs.scale });

    // Colliders (Phase 1.21 system): body OBB + front-wall segments with a
    // door gap + porch-rail segments. topY roofline-high = never jumpable.
    const doorX = t.w * 0.18;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toWorld = (lx: number, lz: number) => ({
      x: hs.x + (lx * cosY + lz * sinY) * hs.scale,
      z: hs.z + (-lx * sinY + lz * cosY) * hs.scale,
    });
    const topY = gy + 9;
    const body = toWorld(0, -0.1);
    addObb(body.x, body.z, (t.w / 2) * hs.scale, (t.d / 2 - 0.1) * hs.scale, yaw, topY);
    const fl = toWorld((-t.w / 2 + doorX - 0.5) / 2, t.d / 2 - 0.1);
    addObb(fl.x, fl.z, ((doorX - 0.5 + t.w / 2) / 2) * hs.scale, 0.1 * hs.scale, yaw, topY);
    const fr = toWorld((doorX + 0.5 + t.w / 2) / 2, t.d / 2 - 0.1);
    addObb(fr.x, fr.z, ((t.w / 2 - doorX - 0.5) / 2) * hs.scale, 0.1 * hs.scale, yaw, topY);
    const railTopY = gy + 1.42;
    const rl = toWorld((-t.w * 0.47 + doorX - 0.62) / 2, t.d / 2 + t.porch - 0.06);
    addObb(rl.x, rl.z, ((doorX - 0.62 + t.w * 0.47) / 2) * hs.scale, 0.07, yaw, railTopY);
    const rr = toWorld((doorX + 0.62 + t.w * 0.47) / 2, t.d / 2 + t.porch - 0.06);
    addObb(rr.x, rr.z, ((t.w * 0.47 - doorX - 0.62) / 2) * hs.scale, 0.07, yaw, railTopY);

    // Props in house-local space (door +Z).
    const local = (x: number, y: number, z: number, ry: number) => {
      const lm = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      return m4.clone().multiply(lm);
    };
    const lanternM = local(doorX + 1.35, 0, t.d / 2 + t.porch + 0.8, rng() * 0.6);
    propMats.lantern.push(lanternM);
    propMats.lanternGlow.push(lanternM);
    {
      const lp = new THREE.Vector3().setFromMatrixPosition(lanternM);
      addCircle(lp.x, lp.z, 0.3, gy + 1.3);
    }
    propMats.wood.push(local(-t.w / 2 - 0.62, 0, 0.4, Math.PI / 2 + (rng() - 0.5) * 0.2));
    propMats.barrel.push(local(-t.w * 0.38, 0, t.d / 2 + t.porch + 0.4, rng() * Math.PI));
    propMats.herbs.push(local(doorX - 0.95, PLINTH_TOP + t.wallH - 0.35, t.d / 2 + 0.85, (rng() - 0.5) * 0.3));
    // Rice drying rack by every third house.
    if (Math.floor(hs.u) % 99 === 0 || rng() < 0.18) {
      propMats.rack.push(local(t.w / 2 + 2.4, 0, t.d / 2 + t.porch + 1.2, (rng() - 0.5) * 0.4));
    }
    // Contact shadow (instanced gradient plane, scaled per house).
    const sm = new THREE.Matrix4().compose(
      new THREE.Vector3(hs.x, gy + 0.16, hs.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3((t.w + t.porch + 3.4) * hs.scale, 1, (t.d + t.porch + 3.2) * hs.scale),
    );
    propMats.shadow.push(sm);
  }

  /* ---- fences & dry-stone walls (world-space merged + colliders) ---- */
  const fenceRun = (ax: number, az: number, bx: number, bz: number, bamboo: boolean) => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.4) return;
    const yawF = Math.atan2(bx - ax, bz - az);
    const nPost = Math.max(1, Math.round(len / 1.7));
    let prevX = ax;
    let prevZ = az;
    let prevY = heights.heightAt(ax, az);
    for (let i = 1; i <= nPost; i++) {
      const fx = ax + ((bx - ax) * i) / nPost;
      const fz = az + ((bz - az) * i) / nPost;
      const fy = heights.heightAt(fx, fz);
      const segLen = Math.hypot(fx - prevX, fz - prevZ);
      const my = (fy + prevY) / 2;
      if (bamboo) {
        const nSlat = Math.max(2, Math.round(segLen / 0.3));
        for (let k = 0; k <= nSlat; k++) {
          const t = k / nSlat;
          const sx = prevX + (fx - prevX) * t;
          const sz = prevZ + (fz - prevZ) * t;
          const sy = heights.heightAt(sx, sz);
          const top = 1.0 + ((k * 37 + i * 11) % 5) * 0.016;
          worldBox(woodParts, 0.055, top, 0.028, sx, sy + top / 2 - 0.06, sz, (k + i) % 3 ? C.bamboo : C.bambooDark, yawF);
        }
      } else {
        for (const ry2 of [0.86, 0.5]) {
          const rail = new THREE.BoxGeometry(0.055, 0.08, segLen + 0.1).rotateY(yawF)
            .translate((fx + prevX) / 2, my + ry2, (fz + prevZ) / 2);
          woodParts.push(paint(rail, '#6e563e'));
        }
      }
      worldBox(woodParts, 0.1, 1.08, 0.1, fx, fy + 0.48, fz, '#5d4630', yawF);
      addObb((fx + prevX) / 2, (fz + prevZ) / 2, segLen / 2 + 0.06, 0.08, yawF - Math.PI / 2, my + 1.04);
      prevX = fx;
      prevZ = fz;
      prevY = fy;
    }
  };
  const stoneWallRun = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.5) return;
    const yawF = Math.atan2(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / 1.15));
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    const gy = heights.heightAt(mx, mz);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      const cy = heights.heightAt(cx, cz);
      for (let r = 0; r < 3; r++) {
        worldBox(stoneParts, 1.2, 0.24, 0.44, cx, cy + 0.08 + r * 0.23, cz, (i + r) % 2 ? C.stone : C.stoneDark, yawF + ((i * 7 + r * 3) % 5 - 2) * 0.012);
      }
      worldBox(stoneParts, 1.26, 0.1, 0.52, cx, cy + 0.82, cz, C.stone, yawF);
    }
    addObb(mx, mz, len / 2 + 0.1, 0.32, yawF - Math.PI / 2, gy + 0.9);
  };

  // Bamboo fences along the plots: front line (road side) with entrance gaps,
  // back line shorter. Gaps at every house path + the shrine steps foot.
  const fenceLine = (p: number, u0: number, u1: number, gaps: [number, number][], bamboo: boolean) => {
    const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
    let cur = u0;
    const runTo = (a: number, b: number) => {
      if (b - a < 1.2) return;
      const A = at(a, p);
      const B = at(b, p);
      fenceRun(A.x, A.z, B.x, B.z, bamboo);
    };
    for (const [g0, g1] of sorted) {
      runTo(cur, g0);
      cur = Math.max(cur, g1);
    }
    runTo(cur, u1);
  };
  const houseGaps = L.houses.map((h) => [h.u - 1.9, h.u + 1.9] as [number, number]);
  // Gap where the shrine-steps path crosses this fence line (derived from
  // the actual steps polyline so the path is never fenced off).
  const stepsGap = (pLine: number): [number, number] | null => {
    const pu = (x: number, z: number) => (x - L.ox) * L.px + (z - L.oz) * L.pz;
    const uu = (x: number, z: number) => (x - L.ox) * L.ux + (z - L.oz) * L.uz;
    for (let i = 1; i < L.stepsPts.length; i++) {
      const a = L.stepsPts[i - 1];
      const b = L.stepsPts[i];
      const pa = pu(a.x, a.z);
      const pb = pu(b.x, b.z);
      if ((pa - pLine) * (pb - pLine) <= 0 && pa !== pb) {
        const t = (pLine - pa) / (pb - pa);
        const uc = uu(a.x, a.z) + (uu(b.x, b.z) - uu(a.x, a.z)) * t;
        return [uc - 3.2, uc + 3.2];
      }
    }
    return null;
  };
  const withSteps = (pLine: number, gaps: [number, number][]) => {
    const g = stepsGap(pLine);
    return g ? [...gaps, g] : gaps;
  };
  fenceLine(5.4, -112, 112, withSteps(5.4, houseGaps), true);
  fenceLine(17.8, -100, 72, withSteps(17.8, houseGaps), true);
  fenceLine(30.5, -98, 66, withSteps(30.5, []), false);

  /* ---- shrine steps: slabs + flanking dry-stone walls ---- */
  const steps = L.stepsPts;
  for (let i = 0; i < steps.length - 1; i++) {
    const a = steps[i];
    const b = steps[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const yawS = Math.atan2(b.x - a.x, b.z - a.z);
    const dirx = (b.x - a.x) / (segLen || 1);
    const dirz = (b.z - a.z) / (segLen || 1);
    const perpx = -dirz;
    const perpz = dirx;
    const nSlab = Math.max(2, Math.round(segLen / 1.15));
    for (let k = 0; k < nSlab; k++) {
      const t = (k + 0.5) / nSlab;
      const sx = a.x + (b.x - a.x) * t;
      const sz = a.z + (b.z - a.z) * t;
      worldBox(stoneParts, 2.3, 0.15, 0.95, sx, heights.heightAt(sx, sz) + 0.03, sz, k % 2 ? C.stone : C.stoneDark, yawS + ((k * 13) % 3 - 1) * 0.02);
    }
    stoneWallRun(a.x + perpx * 2.1, a.z + perpz * 2.1, b.x + perpx * 2.1, b.z + perpz * 2.1);
    stoneWallRun(a.x - perpx * 2.1, a.z - perpz * 2.1, b.x - perpx * 2.1, b.z - perpz * 2.1);
    if (i % 8 === 4) {
      // Toro lantern pairs flanking the steps.
      for (const sgn of [1, -1]) {
        const lx = a.x + perpx * 2.9 * sgn;
        const lz = a.z + perpz * 2.9 * sgn;
        const lm = new THREE.Matrix4().compose(
          new THREE.Vector3(lx, heights.heightAt(lx, lz) - 0.03, lz),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yawS, 0)),
          new THREE.Vector3(1, 1, 1),
        );
        propMats.lantern.push(lm);
        propMats.lanternGlow.push(lm);
        addCircle(lx, lz, 0.3, heights.heightAt(lx, lz) + 1.3);
      }
    }
  }

  /* ---- torii at the foot of the steps ---- */
  {
    const a = steps[0];
    const b = steps[1];
    const segLen = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const dirx = (b.x - a.x) / segLen;
    const dirz = (b.z - a.z) / segLen;
    const perpx = -dirz;
    const perpz = dirx;
    const yawBox = Math.atan2(perpx, perpz) - Math.PI / 2;
    const cx = a.x - dirx * 1.2;
    const cz = a.z - dirz * 1.2;
    const gy = heights.heightAt(cx, cz);
    for (const sgn of [1, -1]) {
      const px2 = cx + perpx * 1.55 * sgn;
      const pz2 = cz + perpz * 1.55 * sgn;
      const pillar = new THREE.CylinderGeometry(0.14, 0.17, 3.5, 9);
      pillar.translate(0, 1.75, 0);
      const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dirx, 0, dirz), sgn * 0.06);
      pillar.applyQuaternion(lean);
      pillar.translate(px2, gy - 0.05, pz2);
      woodParts.push(paint(pillar, C.vermilion));
      addCircle(px2, pz2, 0.24, gy + 3.6);
    }
    worldBox(woodParts, 4.7, 0.24, 0.3, cx, gy + 3.42, cz, C.vermilion, yawBox);
    worldBox(woodParts, 4.1, 0.15, 0.24, cx, gy + 3.62, cz, C.vermilion, yawBox);
    worldBox(woodParts, 3.9, 0.16, 0.22, cx, gy + 2.72, cz, C.vermilion, yawBox);
    worldBox(woodParts, 0.2, 0.62, 0.1, cx, gy + 3.05, cz, '#2e2018', yawBox);
  }

  /* ---- shrine hall + bell rope + chozuya ---- */
  {
    const sh = L.shrine;
    const gy = heights.heightAt(sh.x, sh.z) - 0.04;
    const m4 = new THREE.Matrix4().compose(
      new THREE.Vector3(sh.x, gy, sh.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sh.yaw, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    const defs: [string, THREE.BufferGeometry, THREE.Material, boolean][] = [
      ['frame', shrineGeos.frame, frameMat, true],
      ['plank', shrineGeos.plank, plankMat, true],
      ['plaster', shrineGeos.plaster, plasterMat, true],
      ['stone', shrineGeos.stone, stoneMat, true],
      ['roof', shrineGeos.roof, tileMat, true],
      ['win', shrineGeos.win, winMat, false],
    ];
    for (const [, geo, mat, cast] of defs) {
      const g = geo.clone();
      g.applyMatrix4(m4);
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    // Bell rope + bell under the front beam (shrine-local, then transformed).
    const extras: THREE.BufferGeometry[] = [];
    const ropeY0 = PLINTH_TOP + SHRINE_TYPE.wallH - 0.25;
    const rope = new THREE.CylinderGeometry(0.032, 0.032, 1.5, 6).translate(0, ropeY0 - 0.75, SHRINE_TYPE.d / 2 + SHRINE_TYPE.porch * 0.45);
    extras.push(paint(rope, '#8a6a48'));
    const tassel = new THREE.ConeGeometry(0.075, 0.26, 7).rotateX(Math.PI).translate(0, ropeY0 - 1.62, SHRINE_TYPE.d / 2 + SHRINE_TYPE.porch * 0.45);
    extras.push(paint(tassel, C.vermilion));
    const bell = new THREE.CylinderGeometry(0.15, 0.19, 0.24, 9).translate(0, ropeY0 + 0.1, SHRINE_TYPE.d / 2 + SHRINE_TYPE.porch * 0.45);
    extras.push(paint(bell, '#4a4238'));
    const extraGeo = mergePainted(extras);
    extraGeo.applyMatrix4(m4);
    const extraMesh = new THREE.Mesh(extraGeo, frameMat);
    extraMesh.castShadow = true;
    scene.add(extraMesh);
    // Shrine platform steps (stone slabs to the engawa).
    const fwd = { x: Math.sin(sh.yaw), z: Math.cos(sh.yaw) };
    const right = { x: Math.cos(sh.yaw), z: -Math.sin(sh.yaw) };
    for (let k = 0; k < 2; k++) {
      const sx = sh.x + fwd.x * (SHRINE_TYPE.d / 2 + SHRINE_TYPE.porch + 0.35 + k * 0.45);
      const sz = sh.z + fwd.z * (SHRINE_TYPE.d / 2 + SHRINE_TYPE.porch + 0.35 + k * 0.45);
      worldBox(stoneParts, 1.7, 0.14, 0.5, sx, heights.heightAt(sx, sz) + 0.16 - k * 0.09, sz, k ? C.stoneDark : C.stone, sh.yaw);
    }
    addObb(sh.x, sh.z, (SHRINE_TYPE.w / 2) * 1.0, (SHRINE_TYPE.d / 2) * 1.0, sh.yaw, gy + 7);
    obstacles.push({ x: sh.x, z: sh.z, r: 3.2 });
    // Toro pair flanking the shrine front.
    for (const sgn of [1, -1]) {
      const lx = sh.x + fwd.x * 4.6 + right.x * 2.9 * sgn;
      const lz = sh.z + fwd.z * 4.6 + right.z * 2.9 * sgn;
      const lm = new THREE.Matrix4().compose(
        new THREE.Vector3(lx, heights.heightAt(lx, lz) - 0.03, lz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sh.yaw, 0)),
        new THREE.Vector3(1, 1, 1),
      );
      propMats.lantern.push(lm);
      propMats.lanternGlow.push(lm);
      addCircle(lx, lz, 0.3, heights.heightAt(lx, lz) + 1.3);
    }
    // Chozuya purification basin: stone basin + bamboo spout.
    const bx = sh.x + fwd.x * 4.6 + right.x * 3.9;
    const bz = sh.z + fwd.z * 4.6 + right.z * 3.9;
    const by = heights.heightAt(bx, bz);
    const basin = new THREE.CylinderGeometry(0.4, 0.33, 0.55, 10).translate(bx, by + 0.27, bz);
    stoneParts.push(paint(basin, C.stone));
    const rim = new THREE.CylinderGeometry(0.44, 0.44, 0.09, 10).translate(bx, by + 0.56, bz);
    stoneParts.push(paint(rim, C.stoneDark));
    for (const sgn of [1, -1]) {
      worldBox(woodParts, 0.09, 1.0, 0.09, bx - fwd.x * 0.55 + right.x * 0.22 * sgn, by + 0.5, bz - fwd.z * 0.55 + right.z * 0.22 * sgn, C.bambooDark, sh.yaw);
    }
    const spout = new THREE.CylinderGeometry(0.035, 0.035, 0.85, 6);
    spout.translate(0, 0.42, 0);
    const spoutQ = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(fwd.x * 0.8, -0.55, fwd.z * 0.8).normalize(),
    );
    spout.applyQuaternion(spoutQ);
    spout.translate(bx - fwd.x * 0.55, by + 0.95, bz - fwd.z * 0.55);
    woodParts.push(paint(spout, C.bamboo));
    const waterDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.33, 14).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#2f4f4a', roughness: 0.12, metalness: 0.1, envMapIntensity: 1.0 }),
    );
    waterDisc.position.set(bx, by + 0.52, bz);
    scene.add(waterDisc);
    addCircle(bx, bz, 0.6, by + 0.9);
  }

  /* ---- paddy water + rice seedlings ---- */
  {
    const pz = L.paddy;
    const waterPos: number[] = [];
    const riceSpots: { x: number; y: number; z: number }[] = [];
    const hAt = (u: number, p: number) => {
      const c = at(u, p);
      return { x: c.x, z: c.z, h: heights.heightAt(c.x, c.z) };
    };
    for (let u = pz.u0 + 1; u < pz.u1 - 1; u += 2) {
      for (let p = pz.p0 + 1; p < pz.p1 - 1; p += 2) {
        const c00 = hAt(u, p);
        const c10 = hAt(u + 2, p);
        const c01 = hAt(u, p + 2);
        const c11 = hAt(u + 2, p + 2);
        const hs = [c00.h, c10.h, c01.h, c11.h];
        const mn = Math.min(...hs);
        const mx = Math.max(...hs);
        if (mx - mn > 0.3) continue;
        const y = mx + 0.04;
        waterPos.push(c00.x, y, c00.z, c10.x, y, c10.z, c11.x, y, c11.z);
        waterPos.push(c00.x, y, c00.z, c11.x, y, c11.z, c01.x, y, c01.z);
        if (riceSpots.length < 1500 && ((u * 31 + p * 17) % 3 === 0)) {
          riceSpots.push({ x: (c00.x + c11.x) / 2, y: mn - 0.04, z: (c00.z + c11.z) / 2 });
        }
      }
    }
    if (waterPos.length) {
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(waterPos, 3));
      wg.computeVertexNormals();
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: '#5d7d74', transparent: true, opacity: 0.72, roughness: 0.08,
        metalness: 0, envMapIntensity: 0.9,
      });
      injectHeightFog(waterMat);
      const water = new THREE.Mesh(wg, waterMat);
      water.receiveShadow = true;
      scene.add(water);
    }
    if (riceSpots.length) {
      const tuft = new THREE.ConeGeometry(0.1, 0.36, 5).translate(0, 0.18, 0);
      const riceMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 });
      injectHeightFog(riceMat);
      const rice = new THREE.InstancedMesh(tuft, riceMat, riceSpots.length);
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const e = new THREE.Euler();
      const col = new THREE.Color();
      riceSpots.forEach((sp, i) => {
        e.set(0, ((i * 37) % 360) * (Math.PI / 180), 0);
        q.setFromEuler(e);
        const s = 0.85 + ((i * 13) % 10) * 0.05;
        m4.compose(new THREE.Vector3(sp.x, sp.y, sp.z), q, new THREE.Vector3(s, s, s));
        rice.setMatrixAt(i, m4);
        const g1 = 0.75 + ((i * 7) % 10) * 0.025;
        col.setRGB(0.42 * g1 + 0.1, 0.58 * g1, 0.24 * g1);
        rice.setColorAt(i, col);
      });
      rice.instanceMatrix.needsUpdate = true;
      if (rice.instanceColor) rice.instanceColor.needsUpdate = true;
      rice.receiveShadow = true;
      rice.frustumCulled = false;
      scene.add(rice);
    }
  }

  /* ---- village trees: one merged mesh ---- */
  {
    const template: Record<string, THREE.BufferGeometry> = {
      cedar: sugiGeo(), maple: momijiGeo(), persimmon: persimmonGeo(),
    };
    const parts: THREE.BufferGeometry[] = [];
    for (const sp of L.treeSpots) {
      const y = heights.heightAt(sp.x, sp.z) - 0.05;
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(sp.x, y, sp.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sp.yaw, 0)),
        new THREE.Vector3(sp.s, sp.s, sp.s),
      );
      const g = template[sp.kind].clone();
      g.applyMatrix4(m);
      parts.push(g);
      addCircle(sp.x, sp.z, 0.3 * sp.s, y + 9);
    }
    if (parts.length) {
      const trees = new THREE.Mesh(mergePainted(parts), foliageMat);
      trees.castShadow = true;
      trees.receiveShadow = true;
      scene.add(trees);
    }
  }

  /* ---- emit instanced house parts (one mesh per part per type) ---- */
  const partMats: Record<string, THREE.Material> = {
    frame: frameMat, plank: plankMat, plaster: plasterMat, stone: stoneMat, win: winMat,
  };
  TYPES.forEach((t, ti) => {
    const g = geos[ti];
    const defs: [string, THREE.BufferGeometry, THREE.Material, boolean][] = [
      ['frame', g.frame, frameMat, true],
      ['plank', g.plank, plankMat, true],
      ['plaster', g.plaster, plasterMat, true],
      ['stone', g.stone, stoneMat, true],
      ['roof', g.roof, t.roof === 'thatch' ? thatchMat : tileMat, true],
      ['win', g.win, winMat, false],
    ];
    for (const [part, geo, mat, cast] of defs) {
      const mats = inst.get(`${part}:${ti}`);
      if (!mats?.length) continue;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      const tints = houseTints[ti];
      mats.forEach((mm, i) => {
        im.setMatrixAt(i, mm);
        if (tints[i]) im.setColorAt(i, tints[i]);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = cast;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      scene.add(im);
    }
  });
  void partMats;

  // Props: one InstancedMesh per prop type (shared geometry worldwide).
  const propGeos: Record<string, THREE.BufferGeometry> = {
    lantern: lanternStoneGeo(), lanternGlow: lanternGlowGeo(), wood: firewoodGeo(),
    barrel: barrelGeo(), herbs: herbsGeo(), rack: riceRackGeo(),
  };
  const propDefs: [string, THREE.Material, boolean][] = [
    ['lantern', stoneMat, true],
    ['lanternGlow', winMat, false],
    ['wood', frameMat, true],
    ['barrel', frameMat, true],
    ['herbs', frameMat, false],
    ['rack', frameMat, true],
  ];
  for (const [name, mat, cast] of propDefs) {
    const mats = propMats[name];
    if (!mats.length) continue;
    const im = new THREE.InstancedMesh(propGeos[name], mat, mats.length);
    mats.forEach((mm, i) => im.setMatrixAt(i, mm));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = cast;
    im.receiveShadow = true;
    im.computeBoundingSphere();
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
    im.renderOrder = 1;
    scene.add(im);
  }

  // World-merged wood (fences, torii, spout) and stone (steps, walls, basin).
  const woodMesh = new THREE.Mesh(mergePainted(woodParts), frameMat);
  woodMesh.castShadow = true;
  woodMesh.receiveShadow = true;
  scene.add(woodMesh);
  const stoneMesh = new THREE.Mesh(mergePainted(stoneParts), stoneMat);
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  scene.add(stoneMesh);

  console.info(`[village] built ${L.houses.length} minka + shrine; fences/walls/steps merged`);
  return { obstacles, houses: L.houses.length };
}
