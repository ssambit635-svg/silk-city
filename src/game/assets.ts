import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { USDLoader } from 'three/examples/jsm/loaders/USDLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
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
type Prep = { facing: number | null; scale: number; offset: THREE.Vector3; paintOriginals: THREE.Material[] };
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
  const denom = byHeight ? size.y : Math.max(size.x, size.z);
  const scale = denom > 0 ? target / denom : 1;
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
  const prep: Prep = { facing, scale, offset, paintOriginals };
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

type WheelRig = { obj: THREE.Object3D; q0: THREE.Quaternion; axle: THREE.Vector3; steerAxis: THREE.Vector3; front: boolean };
/** Find wheel groups (outermost wheel/tire nodes) and precompute spin/steer axes. */
function rigWheels(outer: THREE.Object3D, model: THREE.Object3D): WheelRig[] {
  outer.updateMatrixWorld(true);
  const wrapperQ = outer.getWorldQuaternion(new THREE.Quaternion());
  const rigs: WheelRig[] = [];
  const visit = (o: THREE.Object3D, insideWheel: boolean) => {
    const name = (o.name || '').toLowerCase();
    const isWheel = !insideWheel && /wheel|tire|tyre/.test(name) && !/steering/.test(name);
    if (isWheel) {
      const pq = o.parent ? o.parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
      const inv = pq.invert();
      const axle = new THREE.Vector3(1, 0, 0).applyQuaternion(wrapperQ).applyQuaternion(inv);
      const steerAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(wrapperQ).applyQuaternion(inv);
      const wp = o.getWorldPosition(new THREE.Vector3());
      const lp = outer.worldToLocal(wp.clone());
      /* wheel geometry baked far from the node origin would orbit the car when spun — leave static */
      const bc = new THREE.Box3().setFromObject(o, false).getCenter(new THREE.Vector3());
      const lc = outer.worldToLocal(bc);
      if (lp.distanceTo(lc) > 0.45) return;
      rigs.push({ obj: o, q0: o.quaternion.clone(), axle, steerAxis, front: lp.z > 0 });
      return;
    }
    o.children.forEach((c) => visit(c, insideWheel || isWheel));
  };
  visit(model, false);
  return rigs;
}

export function carFromTemplate(tpl: CarTemplate, kind: CarKind, paint: string): CarModel {
  const model = tpl.scene.clone(true);
  stripCameras(model);
  hideIgnored(model);
  const converted = toonify(model);
  const target = kind === 'kei' ? 3.7 : 4.5;
  const prep = prepare(tpl.scene, target, false, 'car', tpl.forward);
  const paintMats = prep.paintOriginals.map((o) => converted.get(o)).filter((x): x is THREE.MeshToonMaterial => x instanceof THREE.MeshToonMaterial);
  const { outer, chassis } = normalize(model, prep);
  const rigs = rigWheels(outer, model);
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
  let current: THREE.AnimationAction | null = null;
  /* procedural limb-swing fallback for models shipped without clips */
  const bone = (...res: RegExp[]) => {
    for (const re of res) { const n = findNode(model, (x) => re.test(x)); if (n) return n; }
    return null;
  };
  const legL = bone(/leftupleg|upleg_l|upper_leg\.l|upperleg_l|thigh_l|thigh\.l|left.*thigh|thigh.*left|l_?thigh/i, /leg_l|left_?leg|l_?calf/i);
  const legR = bone(/rightupleg|upleg_r|upper_leg\.r|upperleg_r|thigh_r|thigh\.r|right.*thigh|thigh.*right|r_?thigh/i, /leg_r|right_?leg|r_?calf/i);
  const armL = bone(/leftarm|upper_arm\.l|upperarm_l|arm_l|l_?upperarm/i, /left_?arm/i);
  const armR = bone(/rightarm|upper_arm\.r|upperarm_r|arm_r|r_?upperarm/i, /right_?arm/i);
  const baseQ = new Map<THREE.Object3D, THREE.Quaternion>();
  [legL, legR, armL, armR].forEach((b) => { if (b) baseQ.set(b, b.quaternion.clone()); });
  const tmpQ = new THREE.Quaternion();
  const XAXIS = new THREE.Vector3(1, 0, 0);
  let phase = Math.random() * 6;
  return {
    root: outer, body: chassis, head: new THREE.Mesh(),
    animate(dt, speed, air) {
      if (actions.size) {
        /* walk clip below ~5 m/s, run clip above: sprinting must look different from walking */
        const want = air || speed > 5 ? run : speed > 0.3 ? walk : idle;
        if (want && want !== current) {
          want.reset().fadeIn(0.18).play();
          current?.fadeOut(0.18);
          current = want;
        }
        if (walk && walk !== run) walk.timeScale = THREE.MathUtils.clamp(speed / 2.4, 0.55, 1.5);
        if (run && run !== walk) run.timeScale = THREE.MathUtils.clamp(speed / 5.2, 0.7, 1.6);
        mixer.update(dt);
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
      }
    },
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
