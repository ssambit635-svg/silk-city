import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { bowArrowSpeed, bowDrawMul, limbBendRad } from './config';
import type { Box } from './map';
import { glowTexture } from './textures';

/*
 * Weapons: yumi bow (starter), tanegashima rifle (500 pts), katana (750 pts).
 * Hitscan ray math is pure (ray-sphere / ray-AABB) so combat is unit-tested
 * headless. Viewmodels are primitive-built groups parented to the camera.
 */

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export type WeaponId = 'bow' | 'rifle' | 'katana';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  headshotMul: number;
  cooldown: number; // s between shots
  mag: number; // 0 = infinite (bow/katana)
  reloadTime: number;
  price: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  bow: { id: 'bow', name: 'YUMI BOW', damage: 110, headshotMul: 2.2, cooldown: 0.7, mag: 0, reloadTime: 0, price: 0 },
  rifle: { id: 'rifle', name: 'TANEGASHIMA', damage: 130, headshotMul: 2.2, cooldown: 0.65, mag: 8, reloadTime: 1.9, price: 500 },
  katana: { id: 'katana', name: 'KATANA', damage: 55, headshotMul: 1, cooldown: 0.45, mag: 0, reloadTime: 0, price: 750 },
};

export const HEAD_R = 0.27;
export const BODY_R = 0.46;

export interface ShotTarget {
  id: number;
  head: THREE.Vector3;
  body: THREE.Vector3;
  headR?: number; // default HEAD_R (brutes are bigger)
  bodyR?: number;
  alive: boolean;
}

export interface ShotResult {
  kind: 'bot' | 'wall' | 'none';
  targetId: number;
  headshot: boolean;
  point: THREE.Vector3;
  dist: number;
}

/** Ray vs sphere: returns t (>=0) or -1. */
export function raySphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number): number {
  const ox = c.x - o.x, oy = c.y - o.y, oz = c.z - o.z;
  const tca = ox * d.x + oy * d.y + oz * d.z;
  if (tca < 0) return -1;
  const d2 = ox * ox + oy * oy + oz * oz - tca * tca;
  const r2 = r * r;
  if (d2 > r2) return -1;
  return tca - Math.sqrt(r2 - d2);
}

/** Ray vs AABB (slab test); box spans y in [-1, topY]. Returns t or -1. */
export function rayBox(o: THREE.Vector3, d: THREE.Vector3, b: Box): number {
  let tmin = 0, tmax = Infinity;
  const axes: [number, number, number, number][] = [
    [o.x, d.x, b.minX, b.maxX],
    [o.y, d.y, -1, b.topY],
    [o.z, d.z, b.minZ, b.maxZ],
  ];
  for (const [oc, dc, lo, hi] of axes) {
    if (Math.abs(dc) < 1e-9) {
      if (oc < lo || oc > hi) return -1;
      continue;
    }
    let t1 = (lo - oc) / dc, t2 = (hi - oc) / dc;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return -1;
  }
  return tmin;
}

export function computeShot(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  targets: ShotTarget[],
  walls: Box[],
  maxDist = 90,
): ShotResult {
  let best: ShotResult = {
    kind: 'none', targetId: -1, headshot: false,
    point: origin.clone().addScaledVector(dir, maxDist), dist: maxDist,
  };
  for (const b of walls) {
    const t = rayBox(origin, dir, b);
    if (t >= 0 && t < best.dist) {
      best = { kind: 'wall', targetId: -1, headshot: false, point: origin.clone().addScaledVector(dir, t), dist: t };
    }
  }
  for (const tg of targets) {
    if (!tg.alive) continue;
    const th = raySphere(origin, dir, tg.head, tg.headR ?? HEAD_R);
    if (th >= 0 && th < best.dist) {
      best = { kind: 'bot', targetId: tg.id, headshot: true, point: origin.clone().addScaledVector(dir, th), dist: th };
      continue;
    }
    const tb = raySphere(origin, dir, tg.body, tg.bodyR ?? BODY_R);
    if (tb >= 0 && tb < best.dist) {
      best = { kind: 'bot', targetId: tg.id, headshot: false, point: origin.clone().addScaledVector(dir, tb), dist: tb };
    }
  }
  return best;
}

/** Katana: targets within range whose direction is inside the slash arc. */
export function katanaTargets(
  eye: THREE.Vector3,
  camDir: THREE.Vector3,
  targets: ShotTarget[],
  range = 2.5,
  minDot = 0.25,
): ShotTarget[] {
  const hits: ShotTarget[] = [];
  const tmp = new THREE.Vector3();
  for (const tg of targets) {
    if (!tg.alive) continue;
    tmp.copy(tg.body).sub(eye);
    const dist = tmp.length();
    if (dist > range || dist < 1e-4) continue;
    tmp.multiplyScalar(1 / dist);
    if (tmp.dot(camDir) >= minDot) hits.push(tg);
  }
  return hits;
}

export type KatanaSwingKind = 'light1' | 'light2' | 'finisher' | 'heavy' | 'spin';

export interface KatanaSwingDef {
  duration: number; // s
  hitT: number; // normalized moment the blade passes (hit registers)
  damage: number;
  range: number;
  minDot: number; // arc tightness (-1 = full 360 for spin)
  knock: number;
}

/** GoT-style katana swings. Light tap = combo chain, hold = heavy, full charge = spin. */
export const KATANA_SWINGS: Record<KatanaSwingKind, KatanaSwingDef> = {
  light1: { duration: 0.30, hitT: 0.38, damage: 55, range: 2.0, minDot: 0.32, knock: 3 },
  light2: { duration: 0.30, hitT: 0.38, damage: 55, range: 2.0, minDot: 0.32, knock: 3 },
  finisher: { duration: 0.44, hitT: 0.45, damage: 95, range: 2.1, minDot: 0.25, knock: 5 },
  heavy: { duration: 0.54, hitT: 0.42, damage: 115, range: 2.2, minDot: 0.28, knock: 6 },
  spin: { duration: 0.55, hitT: 0.32, damage: 140, range: 2.3, minDot: -1, knock: 5 },
};

/** Katana ready stance: centred on screen (offsets the rig's bottom-right anchor). */
const KATANA_IDLE_POS = { x: -0.27, y: -0.02, z: 0 };
const KATANA_IDLE_ROT = { x: -0.30, y: 0.20, z: -0.60 };

/* ---------------- viewmodels + firing state ---------------- */

export interface FireContext {
  eye: THREE.Vector3;
  dir: THREE.Vector3;
  targets: ShotTarget[];
  walls: Box[];
  muzzleWorld: THREE.Vector3;
  onBotHit(targetId: number, headshot: boolean, point: THREE.Vector3, knock: THREE.Vector3, damageMul: number): void;
  onWallHit(point: THREE.Vector3): void;
  onShootSound(id: WeaponId): void;
  onDryFire(): void;
  tracer(from: THREE.Vector3, to: THREE.Vector3, color: string): void;
  /** ADS spread multiplier (1 = hip fire). */
  adsMul?: number;
  /** Bow only: spawn a physical arrow projectile (Game provides ArrowManager). */
  onArrowFire?(from: THREE.Vector3, dir: THREE.Vector3, speed: number, damageMul: number): void;
  /** Katana: a swing just started (Game plays the per-kind whoosh). */
  onKatanaSwing?(kind: KatanaSwingKind): void;
}

export class WeaponSystem {
  current: WeaponId = 'bow';
  magAmmo: Record<WeaponId, number> = { bow: 0, rifle: 0, katana: 0 };
  /** reserve rifle rounds — owned by Economy, passed by ref via getter/setter */
  getReserve: () => number = () => 0;
  setReserve: (n: number) => void = () => {};

  private cooldown = 0;
  private reloading = 0;
  private recoil = 0;
  private swingT = 0;
  // katana GoT-style state machine
  private katanaPhase: 'idle' | 'hold' | 'swing' = 'idle';
  private katanaHoldT = 0;
  private katanaChargeAmt = 0; // 0..1 while holding past the heavy threshold
  private katanaGlow = 0;
  private swingKind: KatanaSwingKind = 'light1';
  private swingHitDone = false;
  private pendingSwingHit: KatanaSwingKind | null = null;
  private comboIndex = 0; // next light = light1(0) / light2(1) / finisher(2)
  private comboT = 0; // seconds left to continue the combo chain
  private timeAcc = 0;
  private katanaTip: THREE.Object3D | null = null;
  private katanaBase: THREE.Object3D | null = null;
  private katanaBladeMats: THREE.MeshStandardMaterial[] = [];
  private trailMesh: THREE.Mesh | null = null;
  private trailPts: { tip: THREE.Vector3; base: THREE.Vector3; age: number }[] = [];
  private flashT = 0;
  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  drawing = false; // bow RMB draw in progress
  drawCharge = 0; // 0..1
  adsBlend = 0; // 0 hip .. 1 aimed (rifle ADS / bow draw zoom)

  private bowParts: {
    root: THREE.Group;
    upperJoints: THREE.Group[];
    lowerJoints: THREE.Group[];
    stringTop: THREE.Mesh;
    stringBot: THREE.Mesh;
    arrow: THREE.Group;
    drawHand: THREE.Group;
  } | null = null;
  private customBow: THREE.Group | null = null;
  private katanaHolder: THREE.Group | null = null;
  private katanaSaya: THREE.Group | null = null;
  private customKatana: THREE.Group | null = null;
  private katanaMixer: THREE.AnimationMixer | null = null;
  private katanaClips = new Map<string, THREE.AnimationClip>();

  private rig = new THREE.Group();
  private models: Record<WeaponId, THREE.Group> = {} as Record<WeaponId, THREE.Group>;
  private muzzles: Partial<Record<WeaponId, THREE.Object3D>> = {};
  private flash!: THREE.Mesh;
  private flashLight!: THREE.PointLight;

  constructor(private camera: THREE.Camera) {
    this.rig.position.set(0.27, -0.26, -0.55);
    camera.add(this.rig);
    this.models.bow = this.buildBow();
    this.models.rifle = this.buildRifle();
    this.models.katana = this.buildKatana();
    for (const g of Object.values(this.models)) this.rig.add(g);

    // muzzle flash sprite + light (rifle/bow share the rig space)
    const glow = glowTexture();
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.34),
      new THREE.MeshBasicMaterial({ ...(glow ? { map: glow } : {}), color: '#ffcf7a', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    this.flash.position.set(0, 0.02, -1.15);
    this.rig.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffb85e, 0, 9, 1.8);
    this.flashLight.position.set(0.27, -0.2, -1.2);
    camera.add(this.flashLight);

    this.showOnly('bow');
    this.tryLoadCustomBow();
    this.buildTrail();
    this.tryLoadCustomKatana();
  }

  private mat(color: string, roughness = 0.8, metalness = 0) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }
  private bx(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  private buildBow(): THREE.Group {
    const g = new THREE.Group();
    const wood = this.mat('#6b4a2e', 0.85);
    const darkWood = this.mat('#4a3220', 0.85);
    const skin = this.mat('#c98d5f', 0.75);
    const wrap = this.mat('#7a2e22', 0.9);
    const sleeve = this.mat('#33415e', 0.95);

    const root = new THREE.Group();
    root.position.set(-0.14, 0.02, -0.12);
    root.rotation.z = 0.05;
    g.add(root);

    // grip + cord wrap
    this.bx(0.05, 0.36, 0.055, darkWood, 0, 0, 0, root);
    for (const y of [-0.1, 0, 0.1]) this.bx(0.058, 0.035, 0.062, wrap, 0, y, 0, root);

    // segmented limbs (3 chained joints each; upper longer — yumi asymmetry)
    const mkLimb = (up: boolean) => {
      const joints: THREE.Group[] = [];
      const segLen = up ? 0.34 : 0.26;
      let parent: THREE.Object3D = root;
      let y = up ? 0.16 : -0.16;
      for (let i = 0; i < 3; i++) {
        const joint = new THREE.Group();
        joint.position.set(0, y, 0);
        parent.add(joint);
        this.bx(0.04 - i * 0.006, segLen, 0.03, wood, 0, (up ? 1 : -1) * segLen / 2, 0, joint);
        joints.push(joint);
        parent = joint;
        y = up ? segLen : -segLen;
      }
      return joints;
    };
    const upperJoints = mkLimb(true);
    const lowerJoints = mkLimb(false);

    // string halves (unit cylinders, posed per-frame)
    const stringMat = this.mat('#d8cdb4', 0.7);
    const stringTop = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 5), stringMat);
    const stringBot = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 5), stringMat);
    root.add(stringTop, stringBot);

    // nocked arrow (shaft along Z, head cone at front, fletching at back)
    const arrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.8, 6), this.mat('#b59a6a', 0.7));
    shaft.rotation.x = Math.PI / 2;
    arrow.add(shaft);
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.09, 6), this.mat('#9aa2ab', 0.3, 0.85));
    head.rotation.x = -Math.PI / 2;
    head.position.z = -0.44;
    arrow.add(head);
    const fletchMat = this.mat('#c62f22', 0.8);
    for (const rz of [0, Math.PI / 2]) {
      const f = this.bx(0.055, 0.002, 0.14, fletchMat, 0, 0, 0.32, arrow);
      f.rotation.z = rz;
    }
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0, -0.45);
    arrow.add(muzzle);
    this.muzzles.bow = muzzle;
    root.add(arrow);

    // ---- hands + sleeves ----
    const sleeveCyl = (from: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, mat: THREE.Material, parent: THREE.Object3D) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.82, r, len, 8), mat);
      m.position.copy(from).addScaledVector(dir, len / 2);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      parent.add(m);
      return m;
    };

    // bow (left) hand: palm behind grip, fingers curling around the front
    const bowHand = new THREE.Group();
    bowHand.position.set(0.01, 0, 0.05);
    root.add(bowHand);
    this.bx(0.085, 0.13, 0.045, skin, 0, 0, 0.015, bowHand); // palm
    for (let i = 0; i < 4; i++) {
      const fy = 0.048 - i * 0.033;
      const f1 = this.bx(0.026, 0.028, 0.085, skin, -0.012, fy, -0.035, bowHand);
      f1.rotation.x = 0.55; // curl around grip front
      const f2 = this.bx(0.024, 0.024, 0.06, skin, -0.012, fy + 0.01, -0.075, bowHand);
      f2.rotation.x = 1.25;
    }
    const thumbB = this.bx(0.026, 0.075, 0.028, skin, 0.045, 0.03, -0.01, bowHand);
    thumbB.rotation.z = -0.5;
    sleeveCyl(V3(0.02, -0.03, 0.04), V3(0.45, -0.5, 0.75), 0.4, 0.055, sleeve, bowHand); // forearm to camera

    // draw (right) hand: hooked on the string at the nock point; posed per-frame
    const drawHand = new THREE.Group();
    root.add(drawHand);
    this.bx(0.08, 0.105, 0.04, skin, 0.055, -0.035, 0.025, drawHand); // palm back
    for (let i = 0; i < 3; i++) {
      const fy = -0.045 + i * 0.035;
      const fg = this.bx(0.022, 0.07, 0.024, skin, -0.005, fy, 0, drawHand);
      fg.rotation.x = 0.35; // hooked curled fingers on the string
      const fg2 = this.bx(0.02, 0.05, 0.022, skin, -0.005, fy - 0.045, -0.028, drawHand);
      fg2.rotation.x = 1.1;
    }
    const thumbD = this.bx(0.024, 0.06, 0.026, skin, 0.035, 0.045, -0.005, drawHand);
    thumbD.rotation.z = 0.6;
    sleeveCyl(V3(0.06, -0.05, 0.03), V3(0.4, -0.45, 0.8), 0.42, 0.052, sleeve, drawHand);

    this.bowParts = { root, upperJoints, lowerJoints, stringTop, stringBot, arrow, drawHand };
    g.rotation.z = 0.04;
    return g;
  }

  private aimString(mesh: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = Math.max(dir.length(), 0.001);
    mesh.position.copy(from).addScaledVector(dir, 0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  }

  /** Pose limbs/string/arrow/draw-hand from draw charge (called every frame). */
  private updateBowPose() {
    const bp = this.bowParts;
    if (!bp || this.customBow) return;
    const bend = 0.05 + limbBendRad(this.drawCharge);
    const weights = [0.42, 0.34, 0.24];
    bp.upperJoints.forEach((j, i) => { j.rotation.x = bend * weights[i]; });
    bp.lowerJoints.forEach((j, i) => { j.rotation.x = -bend * weights[i]; });

    // forward-kinematics tips in bow-root space
    const tip = (up: boolean) => {
      const segLen = up ? 0.34 : 0.26;
      const sgn = up ? 1 : -1;
      let y = up ? 0.16 : -0.16;
      let z = 0;
      let cum = 0;
      for (let i = 0; i < 3; i++) {
        cum += bend * weights[i];
        y += sgn * Math.cos(cum) * segLen;
        z += Math.sin(cum) * segLen;
      }
      return new THREE.Vector3(0, y, z);
    };
    const tipTop = tip(true);
    const tipBot = tip(false);
    const nockZ = tipTop.z + 0.02 + this.drawCharge * 0.2;
    const nock = new THREE.Vector3(-0.04, 0.02, nockZ);
    this.aimString(bp.stringTop, tipTop, nock);
    this.aimString(bp.stringBot, tipBot, nock);

    // arrow sits on the string: back end (fletching) at the nock
    bp.arrow.position.set(-0.04, 0.02, nockZ - 0.4);
    bp.arrow.visible = true;
    // draw hand rides the nock point
    bp.drawHand.position.copy(nock).add(new THREE.Vector3(0.01, -0.01, 0.02));
  }

  /**
   * Optional real bow model: if the owner drops a GLB at /models/bow.glb
   * (e.g. downloaded from Sketchfab), it replaces the procedural bow with
   * auto-fit scale/centering. Any failure keeps the procedural bow.
   */
  private tryLoadCustomBow() {
    try {
      const loader = new GLTFLoader();
      loader.load('/models/bow.glb', (gltf) => {
        try {
          const model = gltf.scene;
          const bbox = new THREE.Box3().setFromObject(model);
          const size = bbox.getSize(new THREE.Vector3());
          const center = bbox.getCenter(new THREE.Vector3());
          const s = 1.35 / Math.max(size.y, 0.001);
          model.scale.setScalar(s);
          const inner = new THREE.Group();
          inner.position.set(-center.x * s, -center.y * s, -center.z * s);
          inner.add(model);
          const holder = new THREE.Group();
          holder.position.set(-0.14, 0.02, -0.12);
          holder.rotation.z = 0.05;
          holder.add(inner);
          model.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = false; o.receiveShadow = false; } });
          this.customBow = holder;
          this.rig.add(holder);
          this.showOnly(this.current);
        } catch { /* keep procedural bow */ }
      }, undefined, () => { /* no custom model file — procedural bow stays */ });
    } catch { /* ignore */ }
  }

  private buildRifle(): THREE.Group {
    const g = new THREE.Group();
    const wood = this.mat('#4f3421', 0.75);
    const iron = this.mat('#3a3f45', 0.45, 0.7);
    const brass = this.mat('#b08a3e', 0.35, 0.8);
    const stock = this.bx(0.055, 0.11, 0.52, wood, 0, -0.045, 0.18, g);
    stock.rotation.x = 0.1;
    this.bx(0.05, 0.07, 0.3, wood, 0, -0.01, -0.08, g); // forestock
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.019, 0.78, 10), iron);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.035, -0.32);
    g.add(barrel);
    for (const z of [-0.12, -0.38, -0.62]) {
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.03, 10), brass);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0.035, z);
      g.add(band);
    }
    this.bx(0.03, 0.09, 0.09, iron, 0, -0.01, 0.02, g); // lock plate
    this.bx(0.02, 0.05, 0.03, iron, 0, -0.1, 0.06, g); // trigger area
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.035, -0.72);
    g.add(muzzle);
    this.muzzles.rifle = muzzle;
    return g;
  }

  private buildKatana(): THREE.Group {
    const g = new THREE.Group();
    const steel = this.mat('#d3dae1', 0.32, 0.88);
    const steelDark = this.mat('#aeb8c2', 0.4, 0.85);
    const brass = this.mat('#b08a3e', 0.35, 0.85);
    const wrapBase = this.mat('#20262f', 0.9);
    const wrapRed = this.mat('#a02c20', 0.85);
    const wrapRed2 = this.mat('#7e241a', 0.85);
    const skin = this.mat('#c98d5f', 0.75);
    const sleeveMat = this.mat('#33415e', 0.95);
    const sayaMat = this.mat('#2b2118', 0.55);
    const cordMat = this.mat('#232a35', 0.9);

    // ---- sword group: +Y = pommel -> tip, flat faces +-Z, edge toward +X ----
    const sword = new THREE.Group();

    // handle (tsuka): dark core + criss-cross red wrap knots (pixel diamonds)
    this.bx(0.042, 0.27, 0.028, wrapBase, 0, 0.145, 0, sword);
    for (let i = 0; i < 6; i++) {
      const knot = this.bx(0.052, 0.03, 0.036, i % 2 ? wrapRed : wrapRed2, 0, 0.045 + i * 0.042, 0, sword);
      knot.rotation.z = i % 2 ? 0.55 : -0.55;
    }
    const pommel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.02, 10), brass);
    pommel.position.y = 0.005;
    sword.add(pommel);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.018, 10), brass);
    collar.position.y = 0.285;
    sword.add(collar);

    // tsuba: gold guard disc
    const tsuba = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.014, 14), brass);
    tsuba.position.y = 0.302;
    tsuba.scale.set(1, 1, 0.82);
    sword.add(tsuba);

    // blade: chained segments curving toward the spine (-X), tapering, pixel edge highlight
    let parent: THREE.Object3D = sword;
    let y = 0.31;
    const segLens = [0.13, 0.13, 0.12, 0.12, 0.11, 0.10];
    segLens.forEach((len, i) => {
      const joint = new THREE.Group();
      joint.position.set(0, y, 0);
      joint.rotation.z = 0.045 * i; // progressive curve (sori)
      parent.add(joint);
      const w = 0.046 - i * 0.0032;
      this.bx(w, len, 0.0085, i % 2 ? steel : steelDark, 0, len / 2, 0, joint);
      if (i < 4) this.bx(0.007, len * 0.92, 0.0095, steel, w / 2 - 0.004, len / 2, 0, joint); // bright edge strip
      parent = joint;
      y = len;
    });
    const tip = this.bx(0.02, 0.09, 0.008, steel, -0.004, 0.12, 0, parent);
    tip.rotation.z = 0.5;
    this.katanaBladeMats = [steel, steelDark];
    const baseAnchor = new THREE.Object3D();
    baseAnchor.position.set(0, 0.33, 0);
    sword.add(baseAnchor);
    this.katanaBase = baseAnchor;
    const tipAnchor = new THREE.Object3D();
    tipAnchor.position.set(0, 0.17, 0);
    parent.add(tipAnchor);
    this.katanaTip = tipAnchor;

    // ---- right hand gripping the handle + sleeve toward the camera ----
    const hand = new THREE.Group();
    sword.add(hand);
    this.bx(0.075, 0.14, 0.042, skin, 0.042, 0.135, 0.028, hand); // palm back
    for (let i = 0; i < 4; i++) {
      const fy = 0.195 - i * 0.038;
      const f1 = this.bx(0.026, 0.027, 0.075, skin, -0.014, fy, -0.012, hand);
      f1.rotation.x = 0.5; // curl around the handle front
      const f2 = this.bx(0.024, 0.024, 0.055, skin, -0.014, fy - 0.012, -0.052, hand);
      f2.rotation.x = 1.15;
    }
    const thumb = this.bx(0.024, 0.085, 0.026, skin, 0.038, 0.2, -0.008, hand);
    thumb.rotation.z = -0.35;
    const sleeveFrom = new THREE.Vector3(0.045, 0.06, 0.035);
    const sleeveDir = new THREE.Vector3(0.25, -0.3, 1).normalize();
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.06, 0.46, 8), sleeveMat);
    sleeve.position.copy(sleeveFrom).addScaledVector(sleeveDir, 0.23);
    sleeve.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sleeveDir);
    hand.add(sleeve);

    // left hand below the right on the handle (two-handed grip, Dark-Samurai style)
    const handL = new THREE.Group();
    sword.add(handL);
    this.bx(0.072, 0.12, 0.04, skin, -0.04, 0.055, 0.018, handL); // palm back
    for (let i = 0; i < 4; i++) {
      const fy = 0.115 - i * 0.033;
      const f1 = this.bx(0.025, 0.026, 0.07, skin, 0.012, fy, 0.01, handL);
      f1.rotation.x = -0.5; // curl around the handle (opposite wrap)
      const f2 = this.bx(0.023, 0.023, 0.05, skin, 0.012, fy - 0.01, 0.045, handL);
      f2.rotation.x = -1.1;
    }
    const thumbL = this.bx(0.023, 0.075, 0.025, skin, -0.034, 0.105, -0.008, handL);
    thumbL.rotation.z = 0.35;
    const sleeveFromL = new THREE.Vector3(-0.04, 0.0, 0.02);
    const sleeveDirL = new THREE.Vector3(-0.2, -0.35, 1).normalize();
    const sleeveL = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.062, 0.46, 8), sleeveMat);
    sleeveL.position.copy(sleeveFromL).addScaledVector(sleeveDirL, 0.23);
    sleeveL.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sleeveDirL);
    handL.add(sleeveL);

    // ---- holder: idle FP pose (blade up-right, tip forward) ----
    const holder = new THREE.Group();
    holder.position.set(KATANA_IDLE_POS.x, KATANA_IDLE_POS.y, KATANA_IDLE_POS.z);
    holder.rotation.set(KATANA_IDLE_ROT.x, KATANA_IDLE_ROT.y, KATANA_IDLE_ROT.z);
    holder.add(sword);
    g.add(holder);
    this.katanaHolder = holder;

    // ---- scabbard (saya) worn at the hip: static while the sword is drawn ----
    const saya = new THREE.Group();
    this.katanaSaya = saya;
    saya.position.set(-0.18, -0.38, -0.45);
    saya.rotation.set(0.15, 0.1, 2.25);
    g.add(saya);
    let sParent: THREE.Object3D = saya;
    let sy = 0;
    [0.3, 0.28, 0.24].forEach((len, i) => {
      const joint = new THREE.Group();
      joint.position.set(0, sy, 0);
      joint.rotation.z = -0.05 * i;
      sParent.add(joint);
      this.bx(0.045 - i * 0.004, len, 0.026, sayaMat, 0, len / 2, 0, joint);
      sParent = joint;
      sy = len;
    });
    const throat = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.03, 10), brass);
    throat.position.y = 0.01;
    saya.add(throat);
    this.bx(0.07, 0.03, 0.05, cordMat, 0.03, 0.07, 0, saya); // sageo cord knot
    this.bx(0.03, 0.1, 0.03, cordMat, 0.055, 0.01, 0, saya);

    return g;
  }

  private showOnly(id: WeaponId) {
    this.current = id;
    for (const [k, g] of Object.entries(this.models)) g.visible = k === id && !(k === 'bow' && this.customBow);
    if (this.customBow) this.customBow.visible = id === 'bow';
    this.flash.visible = id !== 'katana';
  }

  setRigVisible(v: boolean) {
    this.rig.visible = v;
    if (!v) this.flashLight.intensity = 0;
  }

  switchTo(id: WeaponId) {
    if (this.reloading > 0) return;
    this.drawing = false;
    this.drawCharge = 0;
    this.katanaPhase = 'idle';
    this.katanaChargeAmt = 0;
    this.pendingSwingHit = null;
    this.trailPts = [];
    this.showOnly(id);
    this.cooldown = Math.max(this.cooldown, 0.25);
  }

  reset() {
    this.magAmmo.rifle = 0;
    this.cooldown = 0;
    this.reloading = 0;
    this.recoil = 0;
    this.swingT = 0;
    this.katanaPhase = 'idle';
    this.katanaChargeAmt = 0;
    this.comboIndex = 0;
    this.pendingSwingHit = null;
    this.trailPts = [];
    this.showOnly('bow');
  }

  get reloadingNow() { return this.reloading > 0; }
  get ammoText(): string {
    if (this.current === 'rifle') return `${this.magAmmo.rifle} / ${this.getReserve()}`;
    return '∞';
  }
  get needsReload(): boolean {
    return this.current === 'rifle' && this.magAmmo.rifle === 0 && this.getReserve() > 0;
  }

  startReload() {
    if (this.current !== 'rifle' || this.reloading > 0) return;
    const def = WEAPONS.rifle;
    if (this.magAmmo.rifle >= def.mag || this.getReserve() <= 0) return;
    this.reloading = def.reloadTime;
  }

  beginDraw() {
    if (this.current !== 'bow' || this.cooldown > 0) return;
    this.drawing = true;
    this.drawCharge = 0;
  }

  get isDrawing() { return this.drawing; }

  /** Release a drawn bow shot through the normal fire path. */
  releaseDraw(ctx: FireContext): boolean {
    if (!this.drawing) return false;
    const fired = this.tryFire(ctx);
    this.drawing = false;
    return fired;
  }

  /** Returns true if a shot/attack actually happened. */
  tryFire(ctx: FireContext): boolean {
    if (this.cooldown > 0 || this.reloading > 0) return false;
    const def = WEAPONS[this.current];

    if (this.current === 'katana') {
      // tap path: start the next light combo swing. The hit lands later,
      // at blade-pass (pendingSwingHit) — Game applies it with fresh targets.
      if (this.katanaPhase !== 'idle') return false;
      const kind: KatanaSwingKind = this.comboIndex === 0 ? 'light1' : this.comboIndex === 1 ? 'light2' : 'finisher';
      this.startSwing(kind, ctx);
      return true;
    }

    // ranged
    if (this.current === 'rifle') {
      if (this.magAmmo.rifle <= 0) {
        ctx.onDryFire();
        if (this.getReserve() > 0) this.startReload();
        this.cooldown = 0.3;
        return false;
      }
      this.magAmmo.rifle--;
    }
    this.cooldown = def.cooldown;

    // bow with a projectile system available: loose a real arrow
    if (this.current === 'bow' && ctx.onArrowFire) {
      const charge = this.drawing ? this.drawCharge : 0;
      ctx.onShootSound('bow');
      this.recoil = 0.45;
      ctx.onArrowFire(ctx.muzzleWorld, ctx.dir, bowArrowSpeed(charge), bowDrawMul(charge));
      this.drawing = false;
      this.drawCharge = 0;
      return true;
    }

    const adsMul = ctx.adsMul ?? 1;
    const spread = this.current === 'rifle' ? 0.0075 * adsMul : 0.002;
    const dir = ctx.dir.clone();
    dir.x += (Math.random() - 0.5) * 2 * spread;
    dir.y += (Math.random() - 0.5) * 2 * spread;
    dir.z += (Math.random() - 0.5) * 2 * spread;
    dir.normalize();

    const res = computeShot(ctx.eye, dir, ctx.targets, ctx.walls);
    ctx.onShootSound(this.current);
    this.recoil = this.current === 'rifle' ? 1 : 0.45;
    this.flashT = this.current === 'rifle' ? 0.055 : 0;
    if (res.kind === 'bot') {
      const knock = this.current === 'rifle' ? dir.clone().multiplyScalar(2.5) : dir.clone().multiplyScalar(1.2);
      knock.y = 0;
      const damageMul = this.current === 'bow' ? bowDrawMul(this.drawCharge) : 1;
      ctx.onBotHit(res.targetId, res.headshot, res.point, knock, damageMul);
    } else if (res.kind === 'wall') {
      ctx.onWallHit(res.point);
    }
    ctx.tracer(ctx.muzzleWorld, res.point, this.current === 'rifle' ? '#ffd75e' : '#e8d9b0');
    if (this.current === 'bow') this.drawCharge = 0; // consumed by this shot

    if (this.current === 'rifle' && this.magAmmo.rifle === 0 && this.getReserve() > 0) {
      this.startReload();
    }
    return true;
  }

  update(dt: number, opts: { moving: boolean; speedNorm: number; lookDX: number; lookDY: number; ads?: boolean }) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.drawing) this.drawCharge = Math.min(1, this.drawCharge + dt / 0.55);
    const adsTarget = (opts.ads && this.current !== 'katana') || this.drawing ? 1 : 0;
    this.adsBlend += (adsTarget - this.adsBlend) * Math.min(1, dt * 11);
    this.recoil = Math.max(0, this.recoil - dt * 6);
    this.flashT = Math.max(0, this.flashT - dt);

    // reload completion
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0 && this.current === 'rifle') {
        const def = WEAPONS.rifle;
        const need = def.mag - this.magAmmo.rifle;
        const take = Math.min(need, this.getReserve());
        this.magAmmo.rifle += take;
        this.setReserve(this.getReserve() - take);
        this.reloading = 0;
      }
    }

    // walk bob
    if (opts.moving) this.bobPhase += dt * (4 + opts.speedNorm * 5);
    const bobY = Math.sin(this.bobPhase * 2) * 0.012 * opts.speedNorm;
    const bobX = Math.cos(this.bobPhase) * 0.008 * opts.speedNorm;

    // look sway (lag)
    const k = Math.min(1, dt * 10);
    this.swayX += (THREE.MathUtils.clamp(-opts.lookDX * 0.0006, -0.05, 0.05) - this.swayX) * k;
    this.swayY += (THREE.MathUtils.clamp(opts.lookDY * 0.0006, -0.05, 0.05) - this.swayY) * k;

    const adsMove = this.adsBlend;
    this.rig.position.set(
      (0.27 + bobX + this.swayX) * (1 - adsMove) + 0.0 * adsMove,
      (-0.26 + bobY + this.swayY) * (1 - adsMove) + -0.185 * adsMove,
      -0.55 + this.recoil * 0.09,
    );

    // per-weapon animation
    const rifle = this.models.rifle;
    const bow = this.models.bow;
    this.rig.rotation.set(0, 0, 0);
    if (this.current === 'rifle') {
      rifle.rotation.x = this.recoil * 0.14 + (this.reloading > 0 ? 0.55 : 0);
      rifle.position.y = this.reloading > 0 ? -0.06 : 0;
    } else if (this.current === 'bow') {
      bow.rotation.x = this.recoil * 0.06;
      this.updateBowPose();
    } else if (this.current === 'katana' && this.katanaHolder) {
      const h = this.katanaHolder;
      this.timeAcc += dt;
      if (this.customKatana) this.katanaMixer?.update(dt);
      if (this.comboT > 0) {
        this.comboT -= dt;
        if (this.comboT <= 0) this.comboIndex = 0;
      }
      if (this.katanaPhase === 'hold') {
        this.katanaHoldT += dt;
        const c = THREE.MathUtils.clamp((this.katanaHoldT - 0.20) / 0.45, 0, 1);
        this.katanaChargeAmt = c;
        const shake = c >= 1 ? Math.sin(this.timeAcc * 55) * 0.01 : 0;
        // charge windup: sword raises up-right off centre, trembling at full
        if (!this.customKatana) {
          h.rotation.set(KATANA_IDLE_ROT.x - c * 1.5 + shake, KATANA_IDLE_ROT.y + c * 0.25, KATANA_IDLE_ROT.z + c * 0.1);
          h.position.set(KATANA_IDLE_POS.x + c * 0.08, KATANA_IDLE_POS.y + c * 0.28, KATANA_IDLE_POS.z + c * 0.15);
        }
      } else if (this.katanaPhase === 'swing') {
        this.swingT += dt;
        const def = KATANA_SWINGS[this.swingKind];
        const t = this.swingT / def.duration;
        if (!this.swingHitDone && t >= def.hitT) {
          this.swingHitDone = true;
          this.pendingSwingHit = this.swingKind; // blade-pass: Game applies the hit
        }
        if (t >= 1) {
          this.katanaPhase = 'idle';
          this.comboT = 1.0; // window to continue the light-combo chain
          this.cooldown = Math.max(this.cooldown, 0.05);
          if (!this.customKatana) {
            h.rotation.set(KATANA_IDLE_ROT.x, KATANA_IDLE_ROT.y, KATANA_IDLE_ROT.z);
            h.position.set(KATANA_IDLE_POS.x, KATANA_IDLE_POS.y, KATANA_IDLE_POS.z);
          } else {
            this.playKatanaIdle();
          }
        } else if (!this.customKatana) {
          this.poseSwing(h, this.swingKind, t);
          // camera-space roll punch sells the arc size
          const rollSign = this.swingKind === 'light1' ? 1 : this.swingKind === 'light2' ? -1 : this.swingKind === 'spin' ? 0 : 0.6;
          this.rig.rotation.z += rollSign * 0.055 * Math.sin(Math.min(1, t) * Math.PI);
        }
      } else if (!this.customKatana) {
        h.rotation.set(KATANA_IDLE_ROT.x, KATANA_IDLE_ROT.y, KATANA_IDLE_ROT.z);
        h.position.set(KATANA_IDLE_POS.x, KATANA_IDLE_POS.y, KATANA_IDLE_POS.z);
      } else {
        this.playKatanaIdle();
      }
      this.updateKatanaTrail(dt);
      this.updateChargeGlow();
    }

    // muzzle flash
    const f = this.flashT > 0 ? Math.random() * 0.5 + 0.5 : 0;
    (this.flash.material as THREE.MeshBasicMaterial).opacity = f * 0.9;
    this.flash.scale.setScalar(0.8 + Math.random() * 0.6);
    this.flashLight.intensity = this.flashT > 0 ? 26 : 0;
  }

  /* ---------------- katana: GoT-style hold / combo / charge ---------------- */

  get katanaCharged() {
    return this.current === 'katana' && this.katanaPhase === 'hold' && this.katanaChargeAmt >= 1;
  }

  /** LMB pressed with katana out: begin deciding tap-vs-hold. */
  katanaPress() {
    if (this.current !== 'katana' || this.katanaPhase !== 'idle' || this.cooldown > 0) return;
    this.katanaPhase = 'hold';
    this.katanaHoldT = 0;
    this.katanaChargeAmt = 0;
  }

  /** LMB released: tap = next light combo, hold = heavy, full charge = spin. */
  katanaRelease(ctx: FireContext): boolean {
    if (this.current !== 'katana' || this.katanaPhase !== 'hold') return false;
    const hold = this.katanaHoldT;
    let kind: KatanaSwingKind;
    if (hold >= 0.65) kind = 'spin';
    else if (hold >= 0.20) kind = 'heavy';
    else kind = this.comboIndex === 0 ? 'light1' : this.comboIndex === 1 ? 'light2' : 'finisher';
    this.startSwing(kind, ctx);
    return true;
  }

  private startSwing(kind: KatanaSwingKind, ctx: FireContext) {
    this.swingKind = kind;
    this.katanaPhase = 'swing';
    this.swingT = 0.0001;
    this.swingHitDone = false;
    this.katanaChargeAmt = 0;
    this.trailPts = [];
    if (ctx.onKatanaSwing) ctx.onKatanaSwing(kind);
    else ctx.onShootSound('katana');
    this.playKatanaClip(kind);
    if (kind === 'light1' || kind === 'light2') this.comboIndex++;
    else this.comboIndex = 0; // finisher / heavy / spin break the chain
  }

  /** Game polls this each frame: the blade just passed (apply the hit now). */
  consumeSwingHit(): KatanaSwingKind | null {
    const k = this.pendingSwingHit;
    this.pendingSwingHit = null;
    return k;
  }

  private poseSwing(h: THREE.Group, kind: KatanaSwingKind, t: number) {
    const P = KATANA_IDLE_POS;
    const R = KATANA_IDLE_ROT;
    if (kind === 'spin') {
      // blade whips a full circle around the centre of the screen
      const a = (1 - Math.pow(1 - t, 2)) * Math.PI * 2; // ease-out turn
      h.position.set(P.x + Math.sin(a) * 0.20, P.y - Math.cos(a) * 0.05 + 0.02, P.z - 0.05);
      h.rotation.set(R.x - 0.2, R.y + a, R.z);
      return;
    }
    // absolute holder keyframes: windup to one side, strike ACROSS the screen, follow-through, recover
    type Knot = [number, number, number, number, number, number, number]; // t, px,py,pz, rx,ry,rz
    const IDLEK: Knot = [0, P.x, P.y, P.z, R.x, R.y, R.z];
    const ENDK: Knot = [1, P.x, P.y, P.z, R.x, R.y, R.z];
    const table: Record<'light1' | 'light2' | 'finisher' | 'heavy', Knot[]> = {
      light1: [IDLEK,
        [0.20, -0.06, 0.10, 0.08, -0.42, 0.72, -0.98],
        [0.42, -0.54, -0.12, -0.10, -0.02, -0.70, 0.55],
        [0.62, -0.60, -0.16, -0.04, -0.16, -0.80, 0.85],
        ENDK],
      light2: [IDLEK,
        [0.20, -0.48, 0.08, 0.08, -0.42, -0.35, 0.75],
        [0.42, -0.02, -0.10, -0.10, -0.02, 1.05, -0.85],
        [0.62, 0.04, -0.14, -0.04, -0.16, 1.15, -1.05],
        ENDK],
      finisher: [IDLEK,
        [0.34, -0.24, 0.24, 0.12, -1.55, 0.35, -0.40],
        [0.55, -0.28, -0.20, -0.18, 0.65, 0.05, -0.55],
        ENDK],
      heavy: [IDLEK,
        [0.44, -0.20, 0.30, 0.16, -1.85, 0.45, -0.50],
        [0.68, -0.28, -0.26, -0.22, 0.90, -0.05, -0.72],
        ENDK],
    };
    const ks = table[kind];
    let a = ks[0], b = ks[ks.length - 1];
    for (let i = 0; i < ks.length - 1; i++) {
      if (t >= ks[i][0] && t <= ks[i + 1][0]) { a = ks[i]; b = ks[i + 1]; break; }
    }
    const span = Math.max(b[0] - a[0], 1e-5);
    let u = THREE.MathUtils.clamp((t - a[0]) / span, 0, 1);
    u = u * u * (3 - 2 * u); // smoothstep per segment (snap on strike segments)
    const L = (i: number) => a[i] + (b[i] - a[i]) * u;
    h.position.set(L(1), L(2), L(3));
    h.rotation.set(L(4), L(5), L(6));
  }

  private buildTrail() {
    const N = 14;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3));
    const idx: number[] = [];
    for (let i = 0; i < N - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.visible = false;
    this.camera.add(mesh);
    this.trailMesh = mesh;
  }

  private updateKatanaTrail(dt: number) {
    const mesh = this.trailMesh;
    if (!mesh) return;
    if (this.customKatana || !this.katanaTip || !this.katanaBase) { mesh.visible = false; return; }
    for (const p of this.trailPts) p.age += dt;
    this.trailPts = this.trailPts.filter((p) => p.age < 0.16);
    if (this.katanaPhase === 'swing') {
      const def = KATANA_SWINGS[this.swingKind];
      const t = this.swingT / def.duration;
      if (t > 0.06 && t < 0.88) {
        const tip = new THREE.Vector3();
        const base = new THREE.Vector3();
        this.katanaTip.getWorldPosition(tip);
        this.katanaBase.getWorldPosition(base);
        this.camera.worldToLocal(tip);
        this.camera.worldToLocal(base);
        this.trailPts.unshift({ tip, base, age: 0 });
        if (this.trailPts.length > 14) this.trailPts.pop();
      }
    }
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const N = 14;
    const n = this.trailPts.length;
    for (let i = 0; i < N; i++) {
      const p = this.trailPts[Math.min(i, Math.max(0, n - 1))];
      let c = 0;
      if (p && n > 1) {
        const fadeSeg = 1 - i / N;
        const fadeAge = Math.max(0, 1 - p.age / 0.16);
        c = fadeSeg * fadeAge * 0.85;
        pos.setXYZ(i * 2, p.tip.x, p.tip.y, p.tip.z);
        pos.setXYZ(i * 2 + 1, p.base.x, p.base.y, p.base.z);
      }
      col.setXYZ(i * 2, c, c * 0.96, c * 0.9);
      col.setXYZ(i * 2 + 1, c * 0.65, c * 0.62, c * 0.55);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    mesh.visible = n > 1;
  }

  private updateChargeGlow() {
    let target = 0;
    if (this.katanaPhase === 'hold') target = this.katanaChargeAmt;
    else if (this.katanaPhase === 'swing' && this.swingKind === 'spin') target = 0.55;
    this.katanaGlow += (target - this.katanaGlow) * 0.35;
    const g = this.katanaGlow;
    for (const m of this.katanaBladeMats) m.emissive.setRGB(g * 0.5, g * 0.14, g * 0.02);
  }

  /* ---------------- optional custom katana model + clips ----------------
   * Drop a first-person rigged katana GLB at /models/katana.glb (with
   * animation clips named light1/light2/finisher/heavy/spin/idle) and it
   * replaces the procedural katana. Third-person character packs do NOT
   * work as-is — clips must be authored for a first-person viewmodel rig. */

  private playKatanaClip(kind: KatanaSwingKind) {
    if (!this.katanaMixer) return;
    const clip = this.katanaClips.get(kind) ?? this.katanaClips.get('idle');
    if (!clip) return;
    const action = this.katanaMixer.clipAction(clip);
    this.katanaMixer.stopAllAction();
    action.reset().setLoop(THREE.LoopOnce, 1).setEffectiveWeight(1).play();
    action.clampWhenFinished = true;
  }

  private playKatanaIdle() {
    if (!this.katanaMixer) return;
    const clip = this.katanaClips.get('idle');
    if (!clip) return;
    const a = this.katanaMixer.clipAction(clip);
    if (a.isRunning()) return;
    this.katanaMixer.stopAllAction();
    a.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(1).play();
  }

  private tryLoadCustomKatana() {
    try {
      const loader = new GLTFLoader();
      loader.load('/models/katana.glb', (gltf) => {
        try {
          const model = gltf.scene;
          const bbox = new THREE.Box3().setFromObject(model);
          const size = bbox.getSize(new THREE.Vector3());
          const s = 1.3 / Math.max(size.y, size.x, size.z, 0.001);
          model.scale.setScalar(s);
          model.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = false; o.receiveShadow = false; } });

          const holder = new THREE.Group();
          holder.position.set(KATANA_IDLE_POS.x, KATANA_IDLE_POS.y + 0.04, 0.05);
          holder.add(model);
          this.models.katana.add(holder);
          if (this.katanaHolder) this.katanaHolder.visible = false;
          if (this.katanaSaya) this.katanaSaya.visible = false;
          this.customKatana = holder;

          // map clips by name, fall back to declaration order
          const mapName = (n: string): string | null => {
            const x = n.toLowerCase();
            if (x.includes('idle')) return 'idle';
            if (x.includes('spin') || x.includes('charge')) return 'spin';
            if (x.includes('heavy')) return 'heavy';
            if (x.includes('finish') || x.includes('overhead') || x.includes('combo3') || x.includes('light3')) return 'finisher';
            if (x.includes('light2') || x.includes('combo2') || x.includes('backhand')) return 'light2';
            if (x.includes('light1') || x.includes('combo1') || x.includes('forehand') || x.includes('slash')) return 'light1';
            return null;
          };
          const order = ['light1', 'light2', 'finisher', 'heavy', 'spin'];
          let fallbackIdx = 0;
          for (const clip of gltf.animations) {
            const key = mapName(clip.name) ?? (fallbackIdx < order.length ? order[fallbackIdx++] : null);
            if (key && !this.katanaClips.has(key)) this.katanaClips.set(key, clip);
          }
          if (gltf.animations.length > 0) {
            this.katanaMixer = new THREE.AnimationMixer(model);
            this.playKatanaIdle();
          }
        } catch { /* keep procedural katana */ }
      }, undefined, () => { /* no custom katana file — procedural stays */ });
    } catch { /* ignore */ }
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const m = this.muzzles[this.current];
    if (m) m.getWorldPosition(out);
    else out.set(0, 0, 0);
    return out.setY(Math.max(out.y, 0.1));
  }
}
