import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { toon } from './city';
import type { CarKind, CarModel, Human } from './models';

/*
 * External GLB model support.
 * Drop .glb files into public/models/ and list them in manifest.json —
 * they replace the procedural cars/characters automatically:
 *  - models are auto-scaled (cars ~4.5 m, humans ~1.72 m) and grounded
 *  - facing is auto-detected (character toes / car wheel names), or set
 *    "forward": "+z" | "-z" | "+x" | "-x" per car in the manifest
 *  - car wheels named *wheel* actually spin (front wheels also steer),
 *    and the body material (named body/paint, else the biggest panel)
 *    can be repainted by the spray shop
 *  - character clips named idle/walk/run are played by speed through an
 *    AnimationMixer; characters without clips get a procedural limb swing
 *  - all materials are converted to the game's toon style so real-world
 *    models blend into the anime city
 */
export type CarEntry = string | { f: string; forward?: string };
export type Manifest = {
  hero?: string;
  characters?: string[];
  cars?: Partial<Record<CarKind, CarEntry>>;
  carPool?: CarEntry[];
};
const BASE = '/models/';

export async function loadManifest(): Promise<Manifest | null> {
  try {
    const r = await fetch(`${BASE}manifest.json`, { cache: 'no-store' });
    if (!r.ok) return null;
    return (await r.json()) as Manifest;
  } catch { return null; }
}

export type CharTemplate = { scene: THREE.Object3D; clips: THREE.AnimationClip[] };
export type CarTemplate = { scene: THREE.Object3D; forward?: string };
/** Called the moment each file finishes loading, so models swap in progressively. */
export type LoadHooks = {
  hero?: (tpl: CharTemplate) => void;
  character?: (tpl: CharTemplate) => void;
  car?: (kind: CarKind, tpl: CarTemplate) => void;
  poolCar?: (tpl: CarTemplate) => void;
};

const IGNORE_RE = /fabric|backdrop|studio|cyclorama|ground|sweep|shadow|plane|catcher|reflector/i;
/** Backdrop/floor planes in some models must not become a "flying carpet" under the car. */
function hideIgnored(root: THREE.Object3D) {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && IGNORE_RE.test(o.name || '') && !(o as THREE.SkinnedMesh).isSkinnedMesh) o.visible = false;
  });
}
/** Bounding box over visible meshes, skipping backdrop/floor pieces. */
function measureBox(root: THREE.Object3D) {
  const boxes: THREE.Box3[] = [];
  const tmp = new THREE.Box3();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && !IGNORE_RE.test(o.name || '')) {
      o.geometry.computeBoundingBox();
      if (o.geometry.boundingBox) boxes.push(tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).clone());
    }
  });
  if (boxes.length >= 20) {
    /* drop far-flung stray pieces (outlier prims sitting far from the main body) */
    let main = boxes[0], mv = -1;
    for (const b of boxes) {
      const s = b.getSize(new THREE.Vector3());
      const v = s.x * s.y * s.z;
      if (v > mv) { mv = v; main = b; }
    }
    const c = main.getCenter(new THREE.Vector3());
    const s = main.getSize(new THREE.Vector3());
    const core = new THREE.Box3(
      new THREE.Vector3(c.x - s.x * 0.9, c.y - s.y * 0.9, c.z - s.z * 0.9),
      new THREE.Vector3(c.x + s.x * 0.9, c.y + s.y * 0.9, c.z + s.z * 0.9),
    );
    const box = new THREE.Box3();
    let used = false;
    for (const b of boxes) {
      if (core.containsPoint(b.getCenter(new THREE.Vector3()))) { box.union(b); used = true; }
    }
    if (used) return box;
  }
  const box = new THREE.Box3();
  for (const b of boxes) box.union(b);
  return box;
}

function stripCameras(root: THREE.Object3D) {
  const dead: THREE.Object3D[] = [];
  root.traverse((o) => { if (o instanceof THREE.Camera) dead.push(o); });
  dead.forEach((o) => o.parent?.remove(o));
}

/** Convert PBR materials to the game's flat toon look. Returns original→converted map. */
function toonify(root: THREE.Object3D) {
  const cache = new Map<THREE.Material, THREE.Material>();
  const convert = (m: THREE.Material): THREE.Material => {
    const hit = cache.get(m);
    if (hit) return hit;
    const std = m as THREE.MeshStandardMaterial;
    const isGlass = /glass|windshield|window|tinted/i.test(m.name || '');
    let nm: THREE.Material;
    if (isGlass) {
      nm = new THREE.MeshBasicMaterial({
        color: std.color ? std.color.clone() : new THREE.Color('#9fc4d8'),
        transparent: true,
        opacity: Math.min(0.8, std.opacity ?? 0.55),
      });
    } else {
      nm = toon({
        color: std.color ? std.color.clone() : new THREE.Color('#ffffff'),
        map: std.map ?? undefined,
        emissive: std.emissive ? std.emissive.clone() : new THREE.Color('#000000'),
        emissiveMap: std.emissiveMap ?? undefined,
        emissiveIntensity: std.emissiveIntensity ?? 1,
        transparent: std.transparent,
        opacity: std.opacity,
      });
    }
    cache.set(m, nm);
    return nm;
  };
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const orig = o.material as THREE.Material | THREE.Material[];
      const names = (Array.isArray(orig) ? orig : [orig]).map((x) => x.name || '').join(' ');
      const glass = /glass|windshield|window|tinted/i.test(names);
      o.material = (Array.isArray(orig) ? orig.map(convert) : convert(orig)) as THREE.Material | THREE.Material[];
      o.castShadow = !glass;
      o.receiveShadow = true;
    }
  });
  return cache;
}

function findNode(root: THREE.Object3D, pred: (n: string) => boolean): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => { if (!found && pred(o.name || '')) found = o; });
  return found;
}

/** Yaw whose direction is (sin yaw, cos yaw), or null when unknown. */
function characterFacing(root: THREE.Object3D): number | null {
  root.updateMatrixWorld(true);
  const foot = findNode(root, (n) => /(leftfoot|foot[._]l|[._]l_?foot)/i.test(n) && !/toe/i.test(n));
  const toe = findNode(root, (n) => /(lefttoe|toe[._]l|[._]l_?toe)/i.test(n));
  if (!foot || !toe) return null;
  const a = foot.getWorldPosition(new THREE.Vector3());
  const b = toe.getWorldPosition(new THREE.Vector3());
  const dx = b.x - a.x, dz = b.z - a.z;
  return Math.hypot(dx, dz) > 0.02 ? Math.atan2(dx, dz) : null;
}

function carFacing(root: THREE.Object3D): number | null {
  root.updateMatrixWorld(true);
  const corner = (pats: RegExp[]) => {
    for (const re of pats) { const n = findNode(root, (x) => re.test(x.toLowerCase())); if (n) return n; }
    return null;
  };
  const fl = corner([/_fl$/, /^fl_/, /(^|[^a-z])fl([^a-z]|$)/, /ft[^a-z]*l([^a-z]|$)/, /front[^a-z]*l/, /wheel[._]?fl/]);
  const fr = corner([/_fr$/, /^fr_/, /(^|[^a-z])fr([^a-z]|$)/, /ft[^a-z]*r([^a-z]|$)/, /front[^a-z]*r/, /wheel[._]?fr/]);
  const rl = corner([/_rl$/, /^rl_/, /(^|[^a-z])rl([^a-z]|$)/, /(bk|back|rear)[^a-z]*l([^a-z]|$)/, /wheel[._]?bl/]);
  const rr = corner([/_rr$/, /^rr_/, /(^|[^a-z])rr([^a-z]|$)/, /(bk|back|rear)[^a-z]*r([^a-z]|$)/, /wheel[._]?br/]);
  if (fl && fr && rl && rr) {
    /* geometry centres, not node origins: USD/Blender exports often bake offsets into vertices */
    const centre = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, false).getCenter(new THREE.Vector3());
    const mid = (a: THREE.Object3D, b: THREE.Object3D) => centre(a).add(centre(b)).multiplyScalar(0.5);
    const f = mid(fl, fr), r = mid(rl, rr);
    const dx = f.x - r.x, dz = f.z - r.z;
    if (Math.hypot(dx, dz) > 0.1) return Math.atan2(dx, dz);
  }
  /* fallback: the windshield/glass usually sits forward of the cabin centre */
  const glass = findNode(root, (n) => /glass|windshield/i.test(n));
  if (glass) {
    const box = measureBox(root);
    if (!box.isEmpty()) {
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      const gc = new THREE.Box3().setFromObject(glass).getCenter(new THREE.Vector3());
      if (size.x > size.z && Math.abs(gc.x - centre.x) > size.x * 0.04) return gc.x > centre.x ? Math.PI / 2 : -Math.PI / 2;
      if (size.z >= size.x && Math.abs(gc.z - centre.z) > size.z * 0.04) return gc.z > centre.z ? 0 : Math.PI;
    }
  }
  return null;
}

function forwardYaw(cfg?: string): number | null {
  switch ((cfg || '').toLowerCase()) {
    case '+z': return 0;
    case '-z': return Math.PI;
    case '+x': return Math.PI / 2;
    case '-x': return -Math.PI / 2;
    default: return null;
  }
}

type Norm = { outer: THREE.Group; chassis: THREE.Group; model: THREE.Object3D };
type Prep = { facing: number | null; scale: number; offset: THREE.Vector3; paintOriginals: THREE.Material[]; size: THREE.Vector3 };
const prepCache = new WeakMap<THREE.Object3D, Map<number, Prep>>();
/**
 * Measure a template ONCE (facing, scale, ground offset, paint materials)
 * and cache it — measuring/bbox-ing every clone of a detailed model made
 * the page freeze. Clones then reuse identical numbers.
 */
function prepare(scene: THREE.Object3D, target: number, byHeight: boolean, kind: 'car' | 'char', forwardCfg?: string): Prep {
  let byTarget = prepCache.get(scene);
  if (!byTarget) { byTarget = new Map(); prepCache.set(scene, byTarget); }
  const hit = byTarget.get(target);
  if (hit) return hit;
  const facing = kind === 'car' ? (carFacing(scene) ?? forwardYaw(forwardCfg)) : characterFacing(scene);
  const orient = new THREE.Group();
  if (facing !== null) orient.rotation.y = -facing;
  orient.add(scene);
  orient.updateMatrixWorld(true);
  let box = measureBox(orient);
  if (box.isEmpty()) box.setFromObject(orient);
  orient.remove(scene);
  const size = box.getSize(new THREE.Vector3());
  let scale = 1;
  if (byHeight) {
    scale = size.y > 0 ? target / size.y : 1;
  } else {
    /* Normalise by BOTH length and width: some models (prerelease) are slim
       and low, so length-only scaling made them look toy-sized next to the
       chunkier cars. The geometric mean of the length/width targets keeps
       every car presentable while staying close to its true proportions. */
    const L = Math.max(size.x, size.z), W = Math.min(size.x, size.z);
    if (L > 0 && W > 0) {
      const byLen = target / L;
      scale = THREE.MathUtils.clamp(Math.sqrt(byLen * ((target * 0.43) / W)), byLen * 0.85, byLen * 1.3);
    }
  }
  const c = box.getCenter(new THREE.Vector3());
  const offset = new THREE.Vector3(-c.x, -box.min.y, -c.z);
  const paintOriginals: THREE.Material[] = [];
  let best: THREE.Material | null = null;
  let bestVol = -1;
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh && !IGNORE_RE.test(o.name || '')) {
      const mats = (Array.isArray(o.material) ? o.material : [o.material as THREE.Material]);
      for (const m of mats) if (/body|paint|carpaint/i.test(m.name || '') && !paintOriginals.includes(m)) paintOriginals.push(m);
      o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      if (bb && !/glass|windshield|window|tire|tyre|wheel|rim/i.test(o.name || '')) {
        const s = bb.getSize(new THREE.Vector3());
        const vol = s.x * s.y * s.z;
        if (vol > bestVol) { bestVol = vol; best = mats.find((m) => !/glass|window/i.test(m.name || '')) ?? mats[0] ?? null; }
      }
    }
  });
  if (!paintOriginals.length && best) paintOriginals.push(best);
  const prep: Prep = { facing, scale, offset, paintOriginals, size };
  byTarget.set(target, prep);
  return prep;
}

/** Orient (facing → +Z), scale to target size, centre XZ on origin, feet/wheels on y=0. */
function normalize(model: THREE.Object3D, prep: Prep): Norm {
  const outer = new THREE.Group();
  const chassis = new THREE.Group();
  const orient = new THREE.Group();
  if (prep.facing !== null) orient.rotation.y = -prep.facing;
  const scaler = new THREE.Group();
  scaler.scale.setScalar(prep.scale);
  const offset = new THREE.Group();
  offset.position.copy(prep.offset);
  offset.add(model);
  scaler.add(offset);
  orient.add(scaler);
  chassis.add(orient);
  outer.add(chassis);
  return { outer, chassis, model };
}

/** Hide the wide, thin, near-black strip some models carry across the front
 *  bumper at headlight height (reads as a black line under the lamps). */
function hideFrontStrip(outer: THREE.Object3D, model: THREE.Object3D) {
  outer.updateMatrixWorld(true);
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material as THREE.Material];
    const dark = mats.some((mm) => { const c = (mm as THREE.MeshBasicMaterial).color; return !!c && (c.r + c.g + c.b) / 3 < 0.22; });
    if (!dark) return;
    const b = new THREE.Box3().setFromObject(o, false);
    if (b.isEmpty()) return;
    const s = b.getSize(new THREE.Vector3());
    const lc = outer.worldToLocal(b.getCenter(new THREE.Vector3()));
    if (s.x > 1.0 && s.y < 0.09 && s.z < 0.7 && lc.y > 0.25 && lc.y < 0.85 && lc.z > 1.55) o.visible = false;
  });
}

type WheelRig = { obj: THREE.Object3D; q0: THREE.Quaternion; axle: THREE.Vector3; steerAxis: THREE.Vector3; front: boolean };

/** Hide meshes that sit far outside the main body (e.g. a spare wheel assembly
 *  parked ~15 m away in the ZR1 export) so they don't float in the world. */
function hideStray(outer: THREE.Object3D, model: THREE.Object3D) {
  outer.updateMatrixWorld(true);
  const boxes = new Map<THREE.Mesh, THREE.Box3>();
  model.traverse((o) => {
    if (o instanceof THREE.Mesh && !IGNORE_RE.test(o.name || '') && !(o as THREE.SkinnedMesh).isSkinnedMesh) {
      const b = new THREE.Box3().setFromObject(o, false);
      if (!b.isEmpty()) boxes.set(o, b);
    }
  });
  let main: THREE.Box3 | null = null, mv = -1;
  for (const b of boxes.values()) {
    const s = b.getSize(new THREE.Vector3());
    const v = s.x * s.y * s.z;
    if (v > mv) { mv = v; main = b; }
  }
  if (!main || boxes.size < 20) return;
  const c = main.getCenter(new THREE.Vector3());
  const s = main.getSize(new THREE.Vector3());
  const core = new THREE.Box3(
    new THREE.Vector3(c.x - s.x * 1.35 - 0.5, c.y - s.y * 1.35 - 0.5, c.z - s.z * 1.35 - 0.5),
    new THREE.Vector3(c.x + s.x * 1.35 + 0.5, c.y + s.y * 1.35 + 0.5, c.z + s.z * 1.35 + 0.5),
  );
  boxes.forEach((b, o) => { if (!core.containsPoint(b.getCenter(new THREE.Vector3()))) o.visible = false; });
}

/**
 * Find wheel assemblies and precompute spin/steer axes.
 * 1) Named wheel/tire nodes. If a node's geometry is baked far from its
 *    origin (prerelease Corvette: wheel node at 0,0,0, verts ~1.6 m away)
 *    spinning the node would orbit the wheel around the car — so wrap it in
 *    a fresh pivot placed exactly at the geometry centre and spin that.
 * 2) If fewer than 4 named wheels exist (ZR1: every part has a generic
 *    name), auto-detect the four corner clusters by shape/position, pivot
 *    each cluster at its centre, and spin those.
 * Positive rot about the outer +X axle rolls the car toward +Z (forward),
 * so rim spin always matches travel direction, forward and reverse alike.
 */
function rigWheels(outer: THREE.Object3D, model: THREE.Object3D, half: THREE.Vector3): WheelRig[] {
  outer.updateMatrixWorld(true);
  const wrapperQ = outer.getWorldQuaternion(new THREE.Quaternion());
  const rigs: WheelRig[] = [];
  const addRig = (obj: THREE.Object3D, front: boolean) => {
    const pq = obj.parent ? obj.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    const inv = pq.clone().invert();
    const axle = new THREE.Vector3(1, 0, 0).applyQuaternion(wrapperQ).applyQuaternion(inv);
    const steerAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(wrapperQ).applyQuaternion(inv);
    rigs.push({ obj, q0: obj.quaternion.clone(), axle, steerAxis, front });
  };
  /** Pivot (identity rotation in outer space) centred on centreWorld; callers rehome meshes under it with attach(). */
  const pivotAt = (parent: THREE.Object3D, name: string, centreWorld: THREE.Vector3) => {
    const pivot = new THREE.Group();
    pivot.name = name;
    parent.add(pivot);
    parent.updateWorldMatrix(true, false);
    pivot.position.copy(parent.worldToLocal(centreWorld.clone()));
    pivot.quaternion.copy(parent.getWorldQuaternion(new THREE.Quaternion()).invert());
    outer.updateMatrixWorld(true);
    return pivot;
  };
  const visit = (o: THREE.Object3D, insideWheel: boolean) => {
    const name = (o.name || '').toLowerCase();
    const isWheel = !insideWheel && /wheel|tire|tyre/.test(name) && !/steering/.test(name);
    if (isWheel) {
      const bc = new THREE.Box3().setFromObject(o, false).getCenter(new THREE.Vector3());
      const lc = outer.worldToLocal(bc.clone());
      const lp = outer.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
      const dist = lp.distanceTo(lc);
      if (dist > 0.04) {
        /* geometry baked away from the node origin: spin a pivot at the
           geometry centre instead of orbiting the mesh around the car */
        if (dist > 3.2 || !o.parent) return;
        const pivot = pivotAt(o.parent, (o.name || 'wheel') + '_spinPivot', bc);
        pivot.attach(o);
        outer.updateMatrixWorld(true);
        addRig(pivot, lc.z > 0);
      } else {
        addRig(o, lc.z > 0);
      }
      return;
    }
    [...o.children].forEach((c) => visit(c, insideWheel || isWheel));
  };
  visit(model, false);

  if (rigs.length < 4) {
    /* auto-detect corner wheel clusters (unlabelled meshes like the ZR1's) */
    outer.updateMatrixWorld(true);
    const inRig = (o: THREE.Object3D) => {
      let p: THREE.Object3D | null = o;
      while (p) { if (rigs.some((r) => r.obj === p)) return true; p = p.parent; }
      return false;
    };
    type Cand = { o: THREE.Object3D; c: THREE.Vector3; v: number };
    const cands: Cand[] = [];
    /* length axis: Z after facing normalisation, but X if facing stayed unknown */
    const alongX = half.x > half.z;
    const hL = alongX ? half.x : half.z, hW = alongX ? half.z : half.x;
    const walk = (o: THREE.Object3D, vis: boolean) => {
      const v = vis && o.visible;
      if (o instanceof THREE.Mesh && v && !IGNORE_RE.test(o.name || '') && !(o as THREE.SkinnedMesh).isSkinnedMesh && !inRig(o)) {
        const b = new THREE.Box3().setFromObject(o, false);
        if (!b.isEmpty()) {
          const c = b.getCenter(new THREE.Vector3());
          const s = b.getSize(new THREE.Vector3());
          const cL = alongX ? c.x : c.z, cW = alongX ? c.z : c.x;
          const sL = alongX ? s.x : s.z, sW = alongX ? s.z : s.x;
          const disc = s.y > 0.28 && s.y < 1.1 && sL > 0.28 && sL < 1.1 && sW > 0.05 && sW < 0.65 && sW < s.y * 0.95;
          const low = c.y > 0.05 && c.y < 0.68 && Math.abs(c.y - s.y / 2) < 0.24;
          const nearSide = Math.abs(cW) > hW * 0.45 && Math.abs(cW) < hW * 1.05;
          const nearEnd = Math.abs(cL) > hL * 0.38 && Math.abs(cL) < hL * 1.02;
          if (disc && low && nearSide && nearEnd) cands.push({ o, c, v: s.x * s.y * s.z });
        }
      }
      o.children.forEach((ch) => walk(ch, v));
    };
    walk(model, true);
    const clusters: { items: Cand[]; c: THREE.Vector3 }[] = [];
    cands.sort((a, b) => b.v - a.v);
    for (const cd of cands) {
      let cl = clusters.find((x) => x.c.distanceTo(cd.c) < 0.42);
      if (!cl) { cl = { items: [], c: cd.c.clone() }; clusters.push(cl); }
      cl.items.push(cd);
      cl.c.set(0, 0, 0);
      cl.items.forEach((i) => cl.c.add(i.c));
      cl.c.multiplyScalar(1 / cl.items.length);
    }
    const vol = (cl: { items: Cand[] }) => cl.items.reduce((a, i) => a + i.v, 0);
    const good = clusters.filter((cl) => cl.items.length >= 2).sort((a, b) => b.items.length - a.items.length || vol(b) - vol(a));
    const quadrants = new Set<string>();
    for (const cl of good) {
      if (rigs.length >= 4) break;
      const cL = alongX ? cl.c.x : cl.c.z, cW = alongX ? cl.c.z : cl.c.x;
      const q = `${cW > 0 ? 'R' : 'L'}${cL > 0 ? 'F' : 'B'}`;
      if (quadrants.has(q)) continue;
      quadrants.add(q);
      const pivot = pivotAt(model, 'wheelPivot_auto', outer.localToWorld(cl.c.clone()));
      for (const it of cl.items) if (it.o.parent) pivot.attach(it.o);
      outer.updateMatrixWorld(true);
      addRig(pivot, cL > 0);
    }
  }
  return rigs;
}

export function carFromTemplate(tpl: CarTemplate, kind: CarKind, paint: string): CarModel {
  const model = tpl.scene.clone(true);
  stripCameras(model);
  hideIgnored(model);
  const converted = toonify(model);
  const target = kind === 'kei' ? 3.85 : 4.5;
  const prep = prepare(tpl.scene, target, false, 'car', tpl.forward);
  const paintMats = prep.paintOriginals.map((o) => converted.get(o)).filter((x): x is THREE.MeshToonMaterial => x instanceof THREE.MeshToonMaterial);
  const { outer, chassis } = normalize(model, prep);
  hideStray(outer, model);
  hideFrontStrip(outer, model);
  const rigs = rigWheels(outer, model, prep.size.clone().multiplyScalar(prep.scale * 0.5));
  const qs = new THREE.Quaternion();
  const qSteer = new THREE.Quaternion();
  outer.userData.eye = 1.15;
  const setPaint = (c: string) => { paintMats.forEach((m) => m.color.set(c)); };
  if (paint) setPaint(paint);
  return {
    root: outer, chassis, wheels: [],
    driver: undefined, cabin: undefined, interior: undefined, wheelRim: undefined, tail: undefined, ink: undefined,
    setPaint,
    spinWheels: rigs.length ? (rot, steer) => {
      for (const r of rigs) {
        qs.setFromAxisAngle(r.axle, rot);
        if (r.front && steer) {
          qSteer.setFromAxisAngle(r.steerAxis, steer * 0.55);
          r.obj.quaternion.copy(qSteer).multiply(qs).multiply(r.q0);
        } else r.obj.quaternion.copy(qs).multiply(r.q0);
      }
    } : undefined,
  };
}

export function characterFromTemplate(tpl: CharTemplate, tint?: THREE.Color): Human {
  const model = skeletonClone(tpl.scene);
  stripCameras(model);
  hideIgnored(model);
  toonify(model);
  if (tint) {
    const seen = new Set<THREE.Material>();
    model.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const m = o.material as THREE.MeshToonMaterial;
        if (m && !seen.has(m)) { seen.add(m); if (!m.map) m.color.multiply(tint); }
      }
    });
  }
  const prep = prepare(tpl.scene, 1.72, true, 'char');
  const { outer, chassis } = normalize(model, prep);
  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map<string, THREE.AnimationAction>();
  for (const clip of tpl.clips) {
    const a = mixer.clipAction(clip);
    a.enabled = true;
    actions.set(clip.name.toLowerCase(), a);
  }
  const pick = (...names: string[]) => {
    for (const n of names) { const a = actions.get(n); if (a) return a; }
    return null;
  };
  const idle = pick('idle', 'tpose', 'tp') ?? [...actions.values()][0] ?? null;
  const walk = pick('walk') ?? idle;
  const run = pick('run') ?? walk;
  const enterClip = pick('enter', 'enter_car', 'enter-car', 'getin', 'sit');
  const deathClip = pick('death', 'die', 'dead', 'fall');
  let current: THREE.AnimationAction | null = null;
  let pose: 'normal' | 'enter' | 'death' = 'normal';
  let poseT = 0, breathT = Math.random() * 6, bobPhase = Math.random() * 6, breathAmp = 0, bobY = 0;
  /* procedural limb-swing fallback for models shipped without clips */
  const bone = (...res: RegExp[]) => {
    for (const re of res) { const n = findNode(model, (x) => re.test(x)); if (n) return n; }
    return null;
  };
  const legL = bone(/leftupleg|upleg_l|upper_leg\.l|upperleg_l|thigh_l|thigh\.l|left.*thigh|thigh.*left|l_?thigh/i, /leg_l|left_?leg|l_?calf/i);
  const legR = bone(/rightupleg|upleg_r|upper_leg\.r|upperleg_r|thigh_r|thigh\.r|right.*thigh|thigh.*right|r_?thigh/i, /leg_r|right_?leg|r_?calf/i);
  const armL = bone(/leftarm|upper_arm\.l|upperarm_l|arm_l|l_?upperarm/i, /left_?arm/i);
  const armR = bone(/rightarm|upper_arm\.r|upperarm_r|arm_r|r_?upperarm/i, /right_?arm/i);
  const spineB = bone(/spine2|chest|spine1/i, /spine/i);
  const headB = bone(/head1|head/i);
  const baseQ = new Map<THREE.Object3D, THREE.Quaternion>();
  [legL, legR, armL, armR].forEach((b) => { if (b) baseQ.set(b, b.quaternion.clone()); });
  const tmpQ = new THREE.Quaternion();
  const XAXIS = new THREE.Vector3(1, 0, 0);
  const YAXIS = new THREE.Vector3(0, 1, 0);
  let phase = Math.random() * 6;
  return {
    root: outer, body: chassis, head: new THREE.Mesh(),
    animate(dt, speed, air) {
      if (pose !== 'normal') { poseT += dt / 0.55; if (pose === 'enter' && poseT >= 1) { pose = 'normal'; poseT = 0; } }
      if (actions.size) {
        /* walk clip below ~5 m/s, run clip above: sprinting must look different from walking */
        const want = pose === 'enter' && enterClip ? enterClip : pose === 'death' && deathClip ? deathClip : air || speed > 5 ? run : speed > 0.3 ? walk : idle;
        if (want && want !== current) {
          want.reset().fadeIn(0.18).play();
          current?.fadeOut(0.18);
          current = want;
        }
        if (walk && walk !== run) walk.timeScale = THREE.MathUtils.clamp(speed / 2.4, 0.55, 1.5);
        if (run && run !== walk) run.timeScale = THREE.MathUtils.clamp(speed / 5.2, 0.7, 1.6);
        mixer.update(dt);
        /* breathing + head wander + walk bob overlays: the clips are
           rotation-only, so without these people glide at constant height
           with statue-still chests. Scale/yaw/posture polishes go on top. */
        breathT += dt;
        breathAmp = THREE.MathUtils.damp(breathAmp, want === idle && !air ? 1 : 0, 4, dt);
        if (spineB) spineB.scale.setScalar(1 + Math.sin(breathT * 1.9) * 0.022 * breathAmp);
        if (headB && breathAmp > 0.02) {
          tmpQ.setFromAxisAngle(YAXIS, (Math.sin(breathT * 0.37) * 0.6 + Math.sin(breathT * 1.13 + 1.7) * 0.4) * 0.3 * breathAmp);
          headB.quaternion.multiply(tmpQ);
        }
        bobPhase += dt * (3.2 + speed * 1.9);
        bobY = THREE.MathUtils.damp(bobY, air ? 0 : Math.abs(Math.sin(bobPhase)) * 0.032 * THREE.MathUtils.clamp(speed / 3, 0, 1), 14, dt);
        chassis.position.y = bobY - (pose === 'enter' && !enterClip ? Math.sin(Math.min(1, poseT) * Math.PI) * 0.3 : 0);
      } else {
        phase += dt * (speed > 0.3 ? 4 + speed * 1.6 : 0);
        const amp = Math.min(0.85, speed * 0.16) * (air ? 0.5 : 1);
        const swing = (b: THREE.Object3D | null, a: number) => {
          if (!b) return;
          tmpQ.setFromAxisAngle(XAXIS, a);
          b.quaternion.copy(baseQ.get(b)!).multiply(tmpQ);
        };
        swing(legL, Math.sin(phase) * amp);
        swing(legR, Math.sin(phase + Math.PI) * amp);
        swing(armL, Math.sin(phase + Math.PI) * amp * 0.7);
        swing(armR, Math.sin(phase) * amp * 0.7);
        breathT += dt;
        if (spineB) spineB.scale.setScalar(1 + Math.sin(breathT * 1.9) * 0.022 * (speed < 0.3 ? 1 : 0.3));
        bobPhase += dt * (3.2 + speed * 1.9);
        bobY = THREE.MathUtils.damp(bobY, air ? 0 : Math.abs(Math.sin(bobPhase)) * 0.032 * THREE.MathUtils.clamp(speed / 3, 0, 1), 14, dt);
        chassis.position.y = bobY - (pose === 'enter' ? Math.sin(Math.min(1, poseT) * Math.PI) * 0.3 : 0);
      }
    },
    setPose(p) { pose = p; poseT = 0; },
  };
}

export function tintedCharacter(tpl: CharTemplate): Human {
  const tint = new THREE.Color().setHSL(Math.random(), 0.45, 0.82);
  return characterFromTemplate(tpl, tint);
}

export class AssetLibrary {
  hero: CharTemplate | null = null;
  characters: CharTemplate[] = [];
  private cars = new Map<CarKind, CarTemplate>();
  private pool: CarTemplate[] = [];
  private constructor() {}

  static async load(m: Manifest, hooks: LoadHooks = {}): Promise<AssetLibrary> {
    const lib = new AssetLibrary();
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder); /* models ship meshopt-compressed */
    const grabOnce = async (file: string) => {
      const url = BASE + file;
      try {
        if (/\.fbx$/i.test(file)) {
          const g = await new FBXLoader().loadAsync(url);
          return { scene: g as THREE.Object3D, animations: ((g as THREE.Group & { animations?: THREE.AnimationClip[] }).animations ?? []) as THREE.AnimationClip[] };
        }
        if (/\.(usdz|usda|usdc|usd)$/i.test(file)) {
          const g = await new USDLoader().loadAsync(url);
          return { scene: g as THREE.Object3D, animations: [] as THREE.AnimationClip[] };
        }
        if (/\.obj$/i.test(file)) {
          const g = await new OBJLoader().loadAsync(url);
          return { scene: g as THREE.Object3D, animations: [] as THREE.AnimationClip[] };
        }
        const g = await loader.loadAsync(url);
        return { scene: g.scene as THREE.Object3D, animations: g.animations };
      } catch { return null; }
    };
    const cache = new Map<string, ReturnType<typeof grabOnce>>();
    const grab = (file: string) => {
      let p = cache.get(file);
      if (!p) { p = grabOnce(file); cache.set(file, p); }
      return p;
    };
    const jobs: Promise<void>[] = [];
    if (m.hero) jobs.push(grab(m.hero).then((g) => { if (g) { lib.hero = { scene: g.scene, clips: g.animations }; hooks.hero?.(lib.hero); } }));
    for (const f of m.characters ?? []) jobs.push(grab(f).then((g) => { if (g) { const t: CharTemplate = { scene: g.scene, clips: g.animations }; lib.characters.push(t); hooks.character?.(t); } }));
    for (const [kind, e] of Object.entries(m.cars ?? {})) {
      const file = typeof e === 'string' ? e : e.f;
      const forward = typeof e === 'string' ? undefined : e.forward;
      jobs.push(grab(file).then((g) => { if (g) { const t: CarTemplate = { scene: g.scene, forward }; lib.cars.set(kind as CarKind, t); hooks.car?.(kind as CarKind, t); } }));
    }
    for (const e of m.carPool ?? []) {
      const file = typeof e === 'string' ? e : e.f;
      const forward = typeof e === 'string' ? undefined : e.forward;
      jobs.push(grab(file).then((g) => { if (g) { const t: CarTemplate = { scene: g.scene, forward }; lib.pool.push(t); hooks.poolCar?.(t); } }));
    }
    await Promise.all(jobs);
    return lib;
  }

  makeHero(): Human | null {
    if (this.hero) return characterFromTemplate(this.hero);
    if (this.characters.length) return characterFromTemplate(this.characters[0]);
    return null;
  }

  makeCharacter(tinted: boolean): Human | null {
    const list = this.characters.length ? this.characters : this.hero ? [this.hero] : [];
    if (!list.length) return null;
    const tpl = list[Math.floor(Math.random() * list.length)];
    const tint = tinted ? new THREE.Color().setHSL(Math.random(), 0.45, 0.82) : undefined;
    return characterFromTemplate(tpl, tint);
  }

  makeCar(kind: CarKind, paint: string): CarModel | null {
    const tpl = this.cars.get(kind) ?? (this.pool.length ? this.pool[Math.floor(Math.random() * this.pool.length)] : undefined);
    return tpl ? carFromTemplate(tpl, kind, paint) : null;
  }
}
