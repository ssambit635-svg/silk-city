import * as THREE from 'three';
import { bowDrawMul } from './config';
import type { Box } from './map';
import { glowTexture } from './textures';

/*
 * Weapons: yumi bow (starter), tanegashima rifle (500 pts), katana (750 pts).
 * Hitscan ray math is pure (ray-sphere / ray-AABB) so combat is unit-tested
 * headless. Viewmodels are primitive-built groups parented to the camera.
 */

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
  katana: { id: 'katana', name: 'KATANA', damage: 170, headshotMul: 1, cooldown: 0.45, mag: 0, reloadTime: 0, price: 750 },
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
  private flashT = 0;
  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  drawing = false; // bow RMB draw in progress
  drawCharge = 0; // 0..1
  adsBlend = 0; // 0 hip .. 1 aimed (rifle ADS / bow draw zoom)

  private rig = new THREE.Group();
  private models: Record<WeaponId, THREE.Group> = {} as Record<WeaponId, THREE.Group>;
  private muzzles: Partial<Record<WeaponId, THREE.Object3D>> = {};
  private flash!: THREE.Mesh;
  private flashLight!: THREE.PointLight;

  constructor(camera: THREE.Camera) {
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
    // yumi: asymmetric tall bow, grip below centre
    this.bx(0.045, 0.42, 0.05, wood, 0, -0.05, 0, g); // grip section
    const up = this.bx(0.035, 0.95, 0.035, wood, 0, 0.62, -0.06, g);
    up.rotation.x = 0.1;
    const lo = this.bx(0.035, 0.55, 0.035, wood, 0, -0.55, -0.03, g);
    lo.rotation.x = -0.06;
    this.bx(0.012, 1.82, 0.012, this.mat('#d8cdb4', 0.6), 0, 0.12, 0.05, g); // string
    this.bx(0.03, 0.09, 0.24, wood, 0, 0.02, -0.14, g); // arrow shaft
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.07, 6), this.mat('#9aa2ab', 0.35, 0.8));
    tip.rotation.x = -Math.PI / 2;
    tip.position.set(0, 0.02, -0.29);
    g.add(tip);
    g.rotation.z = 0.06;
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.02, -0.35);
    g.add(muzzle);
    this.muzzles.bow = muzzle;
    return g;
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
    const wrap = this.mat('#1f2733', 0.9);
    const steel = this.mat('#c7cfd6', 0.22, 0.9);
    const brass = this.mat('#a37f33', 0.4, 0.8);
    // held angled: blade up-forward from lower right
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.26, 8), wrap);
    handle.rotation.x = Math.PI / 2 - 0.5;
    handle.position.set(0, -0.02, 0.14);
    g.add(handle);
    const guard = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.016, 12), brass);
    guard.rotation.x = Math.PI / 2 - 0.5;
    guard.position.set(0, 0.045, 0.02);
    g.add(guard);
    const blade = this.bx(0.012, 0.05, 0.82, steel, 0, 0.32, -0.38, g);
    blade.rotation.x = -0.5;
    g.rotation.set(0.25, 0.15, 0.35);
    return g;
  }

  private showOnly(id: WeaponId) {
    this.current = id;
    for (const [k, g] of Object.entries(this.models)) g.visible = k === id;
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
    this.showOnly(id);
    this.cooldown = Math.max(this.cooldown, 0.25);
  }

  reset() {
    this.magAmmo.rifle = 0;
    this.cooldown = 0;
    this.reloading = 0;
    this.recoil = 0;
    this.swingT = 0;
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
      this.cooldown = def.cooldown;
      this.swingT = 0.0001; // start swing animation
      ctx.onShootSound('katana');
      const hits = katanaTargets(ctx.eye, ctx.dir, ctx.targets);
      const knock = new THREE.Vector3(ctx.dir.x, 0, ctx.dir.z).normalize();
      for (const h of hits) {
        ctx.onBotHit(h.id, false, h.body.clone(), knock.clone().multiplyScalar(5), 1);
      }
      return true; // attack swung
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
    const kat = this.models.katana;
    this.rig.rotation.set(0, 0, 0);
    if (this.current === 'rifle') {
      rifle.rotation.x = this.recoil * 0.14 + (this.reloading > 0 ? 0.55 : 0);
      rifle.position.y = this.reloading > 0 ? -0.06 : 0;
    } else if (this.current === 'bow') {
      bow.rotation.x = this.recoil * 0.06 - this.drawCharge * 0.05;
      bow.position.z = this.drawCharge * 0.05; // string pull toward the archer
    } else if (this.current === 'katana') {
      if (this.swingT > 0) {
        this.swingT += dt;
        const t = this.swingT / 0.32; // full swing arc
        if (t >= 1) this.swingT = 0;
        else {
          const a = Math.sin(t * Math.PI); // 0->1->0
          kat.rotation.set(0.25 - a * 1.5, 0.15 + a * 0.7, 0.35 + a * 1.1);
        }
      } else {
        kat.rotation.set(0.25, 0.15, 0.35);
      }
    }

    // muzzle flash
    const f = this.flashT > 0 ? Math.random() * 0.5 + 0.5 : 0;
    (this.flash.material as THREE.MeshBasicMaterial).opacity = f * 0.9;
    this.flash.scale.setScalar(0.8 + Math.random() * 0.6);
    this.flashLight.intensity = this.flashT > 0 ? 26 : 0;
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const m = this.muzzles[this.current];
    if (m) m.getWorldPosition(out);
    else out.set(0, 0, 0);
    return out.setY(Math.max(out.y, 0.1));
  }
}
