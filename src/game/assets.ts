import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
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

type CharTemplate = { scene: THREE.Object3D; clips: THREE.AnimationClip[] };
type CarTemplate = { scene: THREE.Object3D; forward?: string };

function stripCameras(root: THREE.Object3D) {
  const dead: THREE.Object3D[] = [];
  root.traverse((o) => { if (o instanceof THREE.Camera) dead.push(o); });
  dead.forEach((o) => o.parent?.remove(o));
}

/** Convert PBR materials to the game's flat toon look. Returns paintable materials. */
function toonify(root: THREE.Object3D) {
  const cache = new Map<THREE.Material, THREE.Material>();
  const paintMats: THREE.MeshToonMaterial[] = [];
  let bestPaint: THREE.MeshToonMaterial | null = null;
  let bestVol = -1;
  const convert = (m: THREE.Material) => {
    const hit = cache.get(m);
    if (hit) return hit;
    const std = m as THREE.MeshStandardMaterial;
    const isGlass = /glass|windshield|window/i.test(m.name || '');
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
        emissiveMap: (std as THREE.MeshStandardMaterial).emissiveMap ?? undefined,
        emissiveIntensity: std.emissiveIntensity ?? 1,
        transparent: std.transparent,
        opacity: std.opacity,
      });
    }
    cache.set(m, nm);
    if (/body|paint/i.test(m.name || '') && nm instanceof THREE.MeshToonMaterial) paintMats.push(nm);
    return nm;
  };
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      const orig = o.material as THREE.Material;
      const glass = /glass|windshield|window/i.test(orig.name || '');
      o.material = convert(orig);
      o.castShadow = !glass;
      o.receiveShadow = true;
      if (!glass && !/tire|tyre|wheel|rim/i.test(o.name || '')) {
        o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        if (bb && o.material instanceof THREE.MeshToonMaterial) {
          const s = bb.getSize(new THREE.Vector3());
          const vol = s.x * s.y * s.z;
          if (vol > bestVol) { bestVol = vol; bestPaint = o.material; }
        }
      }
    }
  });
  if (!paintMats.length && bestPaint) paintMats.push(bestPaint);
  return paintMats;
}

function findNode(root: THREE.Object3D, pred: (n: string) => boolean): THREE.Object3D | null {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => { if (!found && pred(o.name || '')) found = o; });
  return found;
}

/** Yaw whose direction is (sin yaw, cos yaw), or null when unknown. */
function characterFacing(root: THREE.Object3D): number | null {
  root.updateMatrixWorld(true);
  const foot = findNode(root, (n) => /leftfoot|left_foot/i.test(n) && !/toe/i.test(n));
  const toe = findNode(root, (n) => /lefttoe|left_toe/i.test(n));
  if (!foot || !toe) return null;
  const a = foot.getWorldPosition(new THREE.Vector3());
  const b = toe.getWorldPosition(new THREE.Vector3());
  const dx = b.x - a.x, dz = b.z - a.z;
  return Math.hypot(dx, dz) > 0.02 ? Math.atan2(dx, dz) : null;
}

function carFacing(root: THREE.Object3D): number | null {
  root.updateMatrixWorld(true);
  const bySuffix = (suf: string) => findNode(root, (n) => n.toLowerCase().endsWith(suf));
  const fl = bySuffix('_fl'), fr = bySuffix('_fr'), rl = bySuffix('_rl'), rr = bySuffix('_rr');
  if (!fl || !fr || !rl || !rr) return null;
  const mid = (a: THREE.Object3D, b: THREE.Object3D) =>
    a.getWorldPosition(new THREE.Vector3()).add(b.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
  const f = mid(fl, fr), r = mid(rl, rr);
  const dx = f.x - r.x, dz = f.z - r.z;
  return Math.hypot(dx, dz) > 0.1 ? Math.atan2(dx, dz) : null;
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
/** Orient (facing → +Z), scale to target size, centre XZ on origin, feet/wheels on y=0. */
function normalize(model: THREE.Object3D, target: number, byHeight: boolean, facingYaw: number | null): Norm {
  const outer = new THREE.Group();
  const chassis = new THREE.Group();
  const orient = new THREE.Group();
  if (facingYaw !== null) orient.rotation.y = -facingYaw;
  const scaler = new THREE.Group();
  const offset = new THREE.Group();
  offset.add(model);
  scaler.add(offset);
  orient.add(scaler);
  chassis.add(orient);
  outer.add(chassis);
  orient.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(orient);
  const size = box.getSize(new THREE.Vector3());
  const denom = byHeight ? size.y : Math.max(size.x, size.z);
  const s = denom > 0 ? target / denom : 1;
  scaler.scale.setScalar(s);
  const c = box.getCenter(new THREE.Vector3());
  offset.position.set(-c.x, -box.min.y, -c.z);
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
      rigs.push({ obj: o, q0: o.quaternion.clone(), axle, steerAxis, front: lp.z > 0 });
      return;
    }
    o.children.forEach((c) => visit(c, insideWheel || isWheel));
  };
  visit(model, false);
  return rigs;
}

function carFromTemplate(tpl: CarTemplate, kind: CarKind, paint: string): CarModel {
  const model = tpl.scene.clone(true);
  stripCameras(model);
  const paintMats = toonify(model);
  const target = kind === 'kei' ? 3.7 : 4.5;
  const facing = carFacing(model) ?? forwardYaw(tpl.forward);
  const { outer, chassis } = normalize(model, target, false, facing);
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

function characterFromTemplate(tpl: CharTemplate, tint?: THREE.Color): Human {
  const model = skeletonClone(tpl.scene);
  stripCameras(model);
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
  const facing = characterFacing(model);
  const { outer, chassis } = normalize(model, 1.72, true, facing);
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
  const bone = (re: RegExp) => findNode(model, (n) => re.test(n));
  const legL = bone(/leftupleg|left_upleg/i), legR = bone(/rightupleg|right_upleg/i);
  const armL = bone(/leftarm|left_arm/i), armR = bone(/rightarm|right_arm/i);
  const baseQ = new Map<THREE.Object3D, THREE.Quaternion>();
  [legL, legR, armL, armR].forEach((b) => { if (b) baseQ.set(b, b.quaternion.clone()); });
  const tmpQ = new THREE.Quaternion();
  const XAXIS = new THREE.Vector3(1, 0, 0);
  let phase = Math.random() * 6;
  return {
    root: outer, body: chassis, head: new THREE.Mesh(),
    animate(dt, speed, air) {
      if (actions.size) {
        const want = air || speed > 3.4 ? run : speed > 0.3 ? walk : idle;
        if (want && want !== current) {
          want.reset().fadeIn(0.18).play();
          current?.fadeOut(0.18);
          current = want;
        }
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

export class AssetLibrary {
  hero: CharTemplate | null = null;
  characters: CharTemplate[] = [];
  private cars = new Map<CarKind, CarTemplate>();
  private pool: CarTemplate[] = [];
  private constructor() {}

  static async load(m: Manifest): Promise<AssetLibrary> {
    const lib = new AssetLibrary();
    const loader = new GLTFLoader();
    const grab = async (file: string) => {
      try { return await loader.loadAsync(BASE + file); } catch { return null; }
    };
    const jobs: Promise<void>[] = [];
    if (m.hero) jobs.push(grab(m.hero).then((g) => { if (g) lib.hero = { scene: g.scene, clips: g.animations }; }));
    for (const f of m.characters ?? []) jobs.push(grab(f).then((g) => { if (g) lib.characters.push({ scene: g.scene, clips: g.animations }); }));
    for (const [kind, e] of Object.entries(m.cars ?? {})) {
      const file = typeof e === 'string' ? e : e.f;
      const forward = typeof e === 'string' ? undefined : e.forward;
      jobs.push(grab(file).then((g) => { if (g) lib.cars.set(kind as CarKind, { scene: g.scene, forward }); }));
    }
    for (const e of m.carPool ?? []) {
      const file = typeof e === 'string' ? e : e.f;
      const forward = typeof e === 'string' ? undefined : e.forward;
      jobs.push(grab(file).then((g) => { if (g) lib.pool.push({ scene: g.scene, forward }); }));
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
