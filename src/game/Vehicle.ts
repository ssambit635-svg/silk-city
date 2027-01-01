import * as BABYLON from '@babylonjs/core';
import { CAR, NITRO } from './config';
import type { CrashHit } from './World';

/*
 * Player supercar: real Sketchfab Corvette Stingray GLB (loaded async, with a
 * simple fallback box while loading) + custom arcade vehicle physics.
 *
 * The car drives on a flat plane (y = 0) — no terrain sampling at all, so it
 * can never float or fly. Wheels are separate nodes of the GLB so they spin
 * and the front pair steers. Nitro (double-tap Space) adds a big shove plus
 * exhaust flames.
 */

export interface DriveInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (left..right)
  handbrake: boolean;
}

export interface CrashInfo {
  hit: boolean;
  nx: number;
  nz: number;
  severity: number;
  kind: string;
  impact: number; // m/s into the wall
}

interface WheelRig {
  spin: BABYLON.TransformNode;
  front: boolean;
  restX: number;
}

export class Vehicle {
  root: BABYLON.TransformNode;
  pos = new BABYLON.Vector3(-400, 0, 60);
  vel = new BABYLON.Vector3();
  yaw = Math.PI;
  steerAngle = 0;
  speed = 0; // signed forward speed, m/s
  rpm = 0; // 0..1
  drifting = false;
  offTrack = false;
  lastCrash: CrashInfo = { hit: false, nx: 0, nz: 0, severity: 0, kind: '', impact: 0 };
  modelReady = false;

  /** nitro state */
  nitro = 1; // 0..1 tank
  boosting = false;
  boostAmount = 0; // 0..1 visual strength

  private wheels: WheelRig[] = [];
  private wheelRadius = CAR.wheelRadius;
  private body: BABYLON.TransformNode | null = null;
  private brakeMats: BABYLON.PBRMaterial[] = [];
  private tailMat: BABYLON.PBRMaterial | null = null;
  private shadowGen: BABYLON.ShadowGenerator | null = null;
  private fallback: BABYLON.Mesh | null = null;
  private headlight: BABYLON.SpotLight | null = null;
  private lastInput: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private visualRoll = 0;
  private visualPitch = 0;

  /** procedural detailing that sits on top of the GLB */
  private detailRoot: BABYLON.TransformNode | null = null;
  private flames: BABYLON.Mesh[] = [];
  private flameLight: BABYLON.PointLight | null = null;
  private boostRing: BABYLON.Mesh | null = null;
  private contactShadow: BABYLON.Mesh | null = null;

  private static carContainer: Promise<BABYLON.AssetContainer> | null = null;

  /** the Corvette GLB is shared by the player and the AI grid: load it once */
  static loadCarContainer(scene: BABYLON.Scene): Promise<BABYLON.AssetContainer> {
    if (!Vehicle.carContainer) {
      const url = (globalThis as { __CAR_MODEL_URL?: string }).__CAR_MODEL_URL ?? '/models/corvette.glb';
      Vehicle.carContainer = BABYLON.LoadAssetContainerAsync(url, scene);
    }
    return Vehicle.carContainer;
  }

  constructor(scene: BABYLON.Scene) {
    this.root = new BABYLON.TransformNode('playerCar', scene);
    this.root.position.copyFrom(this.pos);
    this.root.rotation.y = this.yaw;
    this.body = new BABYLON.TransformNode('carBody', scene);
    this.body.parent = this.root;
    this.buildFallback(scene);
    this.buildHeadlights(scene);
    this.buildDetails(scene);
  }

  /** simple red wedge so the game is playable while the GLB streams in */
  private buildFallback(scene: BABYLON.Scene) {
    const m = BABYLON.MeshBuilder.CreateBox('fallbackCar', { width: 1.9, height: 0.9, depth: 4.5 }, scene);
    const mat = new BABYLON.StandardMaterial('fallbackCarMat', scene);
    mat.diffuseColor = new BABYLON.Color3(0.7, 0.06, 0.07);
    mat.specularColor = new BABYLON.Color3(0.8, 0.8, 0.8);
    m.material = mat;
    m.position.y = 0.7;
    m.parent = this.body;
    m.isPickable = false;
    // wheels so it reads as a car
    const tyre = new BABYLON.StandardMaterial('fbTyre', scene);
    tyre.diffuseColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    for (const [x, z] of [[-0.78, 1.36], [0.78, 1.36], [-0.78, -1.36], [0.78, -1.36]]) {
      const w = BABYLON.MeshBuilder.CreateCylinder('fbWheel', { diameter: 0.72, height: 0.28, tessellation: 12 }, scene);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.36, z);
      w.material = tyre;
      w.parent = this.body;
      w.isPickable = false;
    }
    this.fallback = m;
  }

  private buildHeadlights(scene: BABYLON.Scene) {
    const hl = new BABYLON.SpotLight('headlight', new BABYLON.Vector3(0, 0.75, 2.2), new BABYLON.Vector3(0, -0.12, 1), Math.PI / 4.5, 3, scene);
    hl.diffuse = new BABYLON.Color3(1, 0.94, 0.8);
    hl.intensity = 1.1;
    hl.range = 55;
    hl.parent = this.root;
    this.headlight = hl;

    // fake warm light pool under the nose so the car looks lit at sunset
    const pool = BABYLON.MeshBuilder.CreateDisc('lightPool', { radius: 6, tessellation: 20 }, scene);
    pool.rotation.x = Math.PI / 2;
    pool.position.set(0, 0.03, 6.5);
    const pm = new BABYLON.StandardMaterial('lightPoolMat', scene);
    pm.disableLighting = true;
    pm.emissiveColor = new BABYLON.Color3(0.25, 0.22, 0.16);
    pm.alpha = 0.12;
    pm.backFaceCulling = false;
    pool.material = pm;
    pool.parent = this.root;
    pool.isPickable = false;
  }

  /**
   * Procedural extras on top of the GLB: twin exhaust flames, underglow,
   * roof scoop + dive planes + rear canards, mirror caps and a boost ring
   * that lights up behind the car when nitro fires.
   */
  private buildDetails(scene: BABYLON.Scene) {
    const root = new BABYLON.TransformNode('carDetails', scene);
    root.parent = this.body;
    this.detailRoot = root;

    // exhausts: two chrome tips + flame cones (hidden until nitro)
    const chrome = new BABYLON.PBRMaterial('detailChrome', scene);
    chrome.albedoColor = new BABYLON.Color3(0.82, 0.84, 0.88);
    chrome.metallic = 1;
    chrome.roughness = 0.18;

    const flameMat = new BABYLON.StandardMaterial('flameMat', scene);
    flameMat.disableLighting = true;
    flameMat.emissiveColor = new BABYLON.Color3(0.4, 0.7, 1.0);
    flameMat.alpha = 0.9;
    flameMat.backFaceCulling = false;

    for (const side of [-1, 1]) {
      const tip = BABYLON.MeshBuilder.CreateCylinder(`exhaustTip${side}`, { diameterTop: 0.11, diameterBottom: 0.09, height: 0.22, tessellation: 10 }, scene);
      tip.rotation.x = Math.PI / 2;
      tip.position.set(side * 0.32, 0.34, -2.2);
      tip.material = chrome;
      tip.parent = root;
      tip.isPickable = false;

      const flame = BABYLON.MeshBuilder.CreateCylinder(`flame${side}`, { diameterTop: 0.02, diameterBottom: 0.2, height: 1.5, tessellation: 8 }, scene);
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(side * 0.32, 0.34, -2.9);
      flame.material = flameMat;
      flame.parent = root;
      flame.isPickable = false;
      flame.setEnabled(false);
      this.flames.push(flame);
    }
    // blue light that pops behind the car while boosting
    const fl = new BABYLON.PointLight('boostLight', new BABYLON.Vector3(0, 0.5, -2.4), scene);
    fl.diffuse = new BABYLON.Color3(0.35, 0.65, 1.0);
    fl.intensity = 0;
    fl.range = 14;
    fl.parent = root;
    this.flameLight = fl;

    // underglow strip (always faint, flares with nitro)
    // contact shadow: a soft dark blob under the car. This is what grounds the
    // vehicle on the asphalt in every lighting preset (much of the per-pixel
    // realism of a racing shot comes from this, not from the sun shadow).
    const shadowTex = new BABYLON.DynamicTexture('carContactShadow', { width: 256, height: 512 }, scene, true);
    const sctx = shadowTex.getContext() as unknown as CanvasRenderingContext2D;
    sctx.clearRect(0, 0, 256, 512);
    // rounded-rectangle falloff, densest under the sills
    for (let i = 0; i < 5; i++) {
      const pad = 14 + i * 16;
      const k = 1 - i / 6;
      const g = sctx.createLinearGradient(0, 0, 0, 512);
      g.addColorStop(0, `rgba(0,0,0,${0.20 * k})`);
      g.addColorStop(0.5, `rgba(0,0,0,${0.52 * k})`);
      g.addColorStop(1, `rgba(0,0,0,${0.20 * k})`);
      sctx.fillStyle = g;
      sctx.beginPath();
      const r = 90 - i * 12;
      const x = pad, y = pad, w = 256 - pad * 2, h = 512 - pad * 2;
      sctx.moveTo(x + r, y);
      sctx.arcTo(x + w, y, x + w, y + h, r);
      sctx.arcTo(x + w, y + h, x, y + h, r);
      sctx.arcTo(x, y + h, x, y, r);
      sctx.arcTo(x, y, x + w, y, r);
      sctx.closePath();
      sctx.fill();
    }
    shadowTex.update();
    shadowTex.hasAlpha = true;
    const shadowMat = new BABYLON.StandardMaterial('carContactShadowMat', scene);
    shadowMat.diffuseTexture = shadowTex;
    shadowMat.opacityTexture = shadowTex;
    shadowMat.disableLighting = true;
    shadowMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
    shadowMat.specularColor = new BABYLON.Color3(0, 0, 0);
    shadowMat.alpha = 1;
    shadowMat.fogEnabled = false;
    shadowMat.disableDepthWrite = true;
    const blob = BABYLON.MeshBuilder.CreateGround('contactShadow', { width: 3.4, height: 6.0, subdivisions: 1 }, scene);
    blob.position.y = 0.02;
    blob.material = shadowMat;
    blob.parent = this.root;
    blob.isPickable = false;
    blob.receiveShadows = false;
    this.contactShadow = blob;

    // faint blue booster glow — only visible while nitro is firing
    const glowMat = new BABYLON.StandardMaterial('underglowMat', scene);
    glowMat.disableLighting = true;
    glowMat.emissiveColor = new BABYLON.Color3(0.25, 0.55, 1.0);
    glowMat.alpha = 0;
    glowMat.backFaceCulling = false;
    glowMat.fogEnabled = false;
    glowMat.disableDepthWrite = true;
    const glow = BABYLON.MeshBuilder.CreateDisc('underglow', { radius: 2.1, tessellation: 24 }, scene);
    glow.rotation.x = Math.PI / 2;
    glow.scaling.z = 1.8;
    glow.position.y = 0.035;
    glow.material = glowMat;
    glow.parent = this.root;
    glow.isPickable = false;
    glow.setEnabled(false);
    this.boostRing = glow;

    // roof scoop (procedural body detail)
    const carbon = new BABYLON.PBRMaterial('detailCarbon', scene);
    carbon.albedoColor = new BABYLON.Color3(0.035, 0.035, 0.04);
    carbon.metallic = 0.35;
    carbon.roughness = 0.42;

    const scoop = BABYLON.MeshBuilder.CreateBox('roofScoop', { width: 0.52, height: 0.16, depth: 0.9 }, scene);
    scoop.position.set(0, 1.24, -0.2);
    scoop.material = carbon;
    scoop.parent = root;
    scoop.isPickable = false;

    // rear diffuser fins
    for (let i = -2; i <= 2; i++) {
      const fin = BABYLON.MeshBuilder.CreateBox(`diffuserFin${i}`, { width: 0.06, height: 0.22, depth: 0.7 }, scene);
      fin.position.set(i * 0.28, 0.24, -2.05);
      fin.material = carbon;
      fin.parent = root;
      fin.isPickable = false;
    }
    // front dive planes
    for (const side of [-1, 1]) {
      const plane = BABYLON.MeshBuilder.CreateBox(`divePlane${side}`, { width: 0.34, height: 0.04, depth: 0.36 }, scene);
      plane.position.set(side * 0.94, 0.3, 1.85);
      plane.rotation.z = side * -0.12;
      plane.material = carbon;
      plane.parent = root;
      plane.isPickable = false;
    }
    // side skirts
    for (const side of [-1, 1]) {
      const skirt = BABYLON.MeshBuilder.CreateBox(`sideSkirt${side}`, { width: 0.08, height: 0.12, depth: 2.1 }, scene);
      skirt.position.set(side * 0.9, 0.17, 0);
      skirt.material = carbon;
      skirt.parent = root;
      skirt.isPickable = false;
    }
    // mirror caps in body colour (so the silhouette reads from the 360 cam)
    const paint = new BABYLON.PBRMaterial('detailPaint', scene);
    paint.albedoColor = new BABYLON.Color3(0.62, 0.045, 0.05);
    paint.metallic = 0.8;
    paint.roughness = 0.26;
    for (const side of [-1, 1]) {
      const cap = BABYLON.MeshBuilder.CreateSphere(`mirrorCap${side}`, { diameter: 0.2, segments: 8 }, scene);
      cap.scaling.set(1.25, 0.7, 0.9);
      cap.position.set(side * 0.95, 0.93, 0.5);
      cap.material = paint;
      cap.parent = root;
      cap.isPickable = false;
    }
  }

  /** load the real Corvette GLB and rig it for driving */
  async loadModel(scene: BABYLON.Scene): Promise<void> {
    try {
      const container = await Vehicle.loadCarContainer(scene);
      // instance a private copy — never re-parent nodes that belong to the container
      const cloned = container.instantiateModelsToScene((name) => `${name}_player`, true, { doNotInstantiate: true });
      const rootNode = cloned.rootNodes[0] as BABYLON.TransformNode;
      if (!rootNode) throw new Error('no corvette root node');
      rootNode.parent = this.body ?? this.root;
      rootNode.position.set(0, 0, 0);
      rootNode.rotation.set(0, 0, 0);

      // rig wheels: spin node parented under the wheel's pivot
      const wheelNames: [string, boolean][] = [
        ['wheel_FL', true], ['wheel_FR', true], ['wheel_BL', false], ['wheel_BR', false],
      ];
      for (const [name, front] of wheelNames) {
        const node = rootNode.getDescendants().find((d) => d.name.startsWith(name)) as BABYLON.TransformNode | undefined;
        if (!node) continue;
        const hub = node.position.clone();
        const spin = new BABYLON.TransformNode(`${name}_spin_player`, scene);
        spin.parent = this.root;
        spin.position.copyFrom(hub);
        node.parent = spin;
        node.position.set(0, 0, 0);
        this.wheels.push({ spin, front, restX: hub.x });
      }

      // materials: tune the paint + collect the tail-light material for braking
      for (const m of rootNode.getChildMeshes()) {
        const mat = m.material as BABYLON.PBRMaterial | null;
        if (mat && mat.name.startsWith('material') && mat.name.includes('_player') && !mat.name.startsWith('material_14')) {
          mat.albedoColor = new BABYLON.Color3(0.62, 0.045, 0.05);
          mat.metallic = 0.8;
          mat.roughness = 0.26;
          mat.environmentIntensity = 1.0;
          mat.clearCoat.isEnabled = true;
          mat.clearCoat.intensity = 0.85;
          mat.clearCoat.roughness = 0.08;
        }
        if (mat && mat.name.startsWith('Light')) {
          mat.emissiveColor = new BABYLON.Color3(1, 0.92, 0.72);
          mat.emissiveIntensity = 0.9;
        }
        if (mat && mat.name.startsWith('Glass_Red')) {
          this.tailMat = mat;
          this.brakeMats.push(mat);
        }
        // glass gets a little reflection so the 360 camera reads the cabin
        if (mat && (mat.name.startsWith('Glass_001') || mat.name.startsWith('TintedGlass'))) {
          mat.roughness = 0.05;
          mat.metallic = 0.4;
          mat.alpha = 0.72;
        }
        if (mat && mat.name.startsWith('Tire')) {
          mat.roughness = 0.85;
        }
        m.isPickable = false;
        m.receiveShadows = true;
        this.shadowGen?.addShadowCaster(m, false);
      }
      // hide the placeholder wedge
      this.fallback?.dispose();
      this.fallback = null;
      this.modelReady = true;
    } catch (err) {
      console.error('[horizon-x] Corvette model failed to load, keeping fallback:', err);
    }
  }

  setShadowGenerator(sg: BABYLON.ShadowGenerator) {
    this.shadowGen = sg;
    for (const m of this.root.getChildMeshes()) sg.addShadowCaster(m, false);
  }

  reset(x: number, z: number, yaw: number) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.steerAngle = 0;
    this.speed = 0;
    this.nitro = 1;
    this.boosting = false;
    this.boostAmount = 0;
    this.lastCrash = { hit: false, nx: 0, nz: 0, severity: 0, kind: '', impact: 0 };
    this.root.position.copyFrom(this.pos);
    this.root.rotation.set(0, this.yaw, 0);
  }

  /** fire the nitro (called on double-tap Space) — needs a little in the tank */
  triggerNitro(): boolean {
    if (this.nitro < 0.15 || this.boosting) return false;
    this.nitro = Math.max(0, this.nitro - 0.15);
    this.boosting = true;
    return true;
  }

  forward(): BABYLON.Vector3 {
    return new BABYLON.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** advance the car by dt using the player's input */
  update(dt: number, input: DriveInput, collide: (pos: BABYLON.Vector3, r: number) => CrashHit) {
    dt = Math.min(dt, 0.05);
    this.lastInput = input;
    const fwd = this.forward();
    const right = new BABYLON.Vector3(fwd.z, 0, -fwd.x);

    // ---- nitro ----------------------------------------------------------
    if (this.boosting) {
      this.nitro -= dt / NITRO.duration;
      if (this.nitro <= 0) {
        this.nitro = 0;
        this.boosting = false;
      }
      // releasing throttle kills the boost early
      if (input.throttle <= 0) this.boosting = false;
    } else if (this.nitro < 1) {
      this.nitro = Math.min(1, this.nitro + dt / NITRO.refill);
    }
    this.boostAmount = BABYLON.Scalar.Lerp(this.boostAmount, this.boosting ? 1 : 0, Math.min(1, dt * 7));

    const speedAbs = Math.abs(this.speed);
    const topSpeed = CAR.maxSpeed * (this.boosting ? NITRO.maxSpeedMul : 1);
    const steerTarget = input.steer * BABYLON.Scalar.Lerp(CAR.steerMax, CAR.steerMin, Math.min(1, speedAbs / CAR.maxSpeed));
    const steerRate = CAR.steerSpeed * dt;
    if (this.steerAngle < steerTarget) this.steerAngle = Math.min(steerTarget, this.steerAngle + steerRate);
    else this.steerAngle = Math.max(steerTarget, this.steerAngle - steerRate);

    const vFwd = this.vel.dot(fwd);
    const vLat = this.vel.dot(right);

    let accel = 0;
    if (input.throttle > 0) {
      const torque = 1 - Math.max(0, vFwd) / (topSpeed * 1.06);
      accel += (CAR.engineForce / CAR.mass) * input.throttle * Math.max(0.14, torque);
    }
    if (this.boosting) {
      accel += NITRO.extraForce / CAR.mass;
    }
    if (input.brake > 0) {
      if (vFwd > 0.5) accel -= (CAR.brakeForce / CAR.mass) * input.brake;
      else accel -= (CAR.reverseForce / CAR.mass) * input.brake;
    }
    // off-track grass drag
    if (this.offTrack) {
      accel -= vFwd * 0.9;
      accel -= vFwd * Math.abs(vFwd) * 0.02;
    }
    accel -= CAR.dragA * vFwd * Math.abs(vFwd);
    accel -= CAR.rolling * vFwd;
    if (input.handbrake) accel -= vFwd * 1.2;

    let newVFwd = vFwd + accel * dt;
    newVFwd = Math.min(newVFwd, topSpeed);
    if (newVFwd < -CAR.maxReverse) newVFwd = -CAR.maxReverse;

    const grip = (input.handbrake ? CAR.driftGrip : CAR.grip) + speedAbs * CAR.downforce * 0.08;
    const latKill = Math.min(1, grip * dt);
    const newVLat = vLat * (1 - latKill);
    this.drifting = Math.abs(vLat) > 3.5 && speedAbs > 8;

    const yawRate = (newVFwd / CAR.wheelBase) * Math.tan(this.steerAngle);
    this.yaw += yawRate * dt;

    const newFwd = this.forward();
    const newRight = new BABYLON.Vector3(newFwd.z, 0, -newFwd.x);
    this.vel = newFwd.scale(newVFwd).add(newRight.scale(newVLat));
    this.pos.addInPlace(this.vel.scale(dt));
    this.pos.y = 0;

    // track collision (barrier walls)
    const hit = collide(this.pos, 0.95);
    this.lastCrash = { hit: false, nx: 0, nz: 0, severity: 0, kind: '', impact: 0 };
    this.offTrack = hit.offTrack;
    if (hit.hit) {
      const vn = this.vel.x * hit.nx + this.vel.z * hit.nz;
      const impact = Math.max(0, -vn);
      const rest = 0.28;
      const fric = 0.62;
      const tx = this.vel.x - vn * hit.nx;
      const tz = this.vel.z - vn * hit.nz;
      this.vel.x = tx * fric - vn * rest * hit.nx;
      this.vel.z = tz * fric - vn * rest * hit.nz;
      if (impact > 5) this.yaw += (Math.random() - 0.5) * 0.14 * Math.min(1, impact / 18);
      this.lastCrash = { hit: true, nx: hit.nx, nz: hit.nz, severity: hit.severity, kind: hit.kind, impact };
      newVFwd = this.vel.dot(this.forward());
      // push out of the wall
      const overlap = Math.min(0.6, (hit.severity * 0.95) + 0.02);
      this.pos.x += hit.nx * overlap;
      this.pos.z += hit.nz * overlap;
    }

    this.speed = newVFwd;
    const revRatio = Math.abs(newVFwd) / topSpeed;
    this.rpm = Math.min(1, revRatio * (this.boosting ? 1.0 : 0.85) + input.throttle * 0.15);

    // visuals
    this.root.position.copyFrom(this.pos);
    this.root.rotation.y = this.yaw;
    // body roll/pitch from acceleration and cornering (real 3D attitude)
    this.visualPitch = BABYLON.Scalar.Lerp(this.visualPitch, -accel * 0.0035, Math.min(1, dt * 6));
    this.visualRoll = BABYLON.Scalar.Lerp(this.visualRoll, -this.steerAngle * newVFwd * 0.005, Math.min(1, dt * 6));
    if (this.body) {
      this.body.rotation.x = this.visualPitch;
      this.body.rotation.z = this.visualRoll;
      // nose lifts slightly while boosting
      this.body.position.y = this.boostAmount * 0.02;
    }
    const spin = (newVFwd / this.wheelRadius) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x += spin;
      if (w.front) w.spin.rotation.y = this.steerAngle;
    }
    // brake lights
    const braking = input.brake > 0.1 || input.handbrake;
    if (this.tailMat) {
      this.tailMat.emissiveColor = new BABYLON.Color3(1, 0.08, 0.04);
      this.tailMat.emissiveIntensity = braking ? 1.9 : 0.22;
    }
    this.updateBoostVisuals(dt);
  }

  private updateBoostVisuals(dt: number) {
    const b = this.boostAmount;
    const on = b > 0.02;
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i];
      f.setEnabled(on);
      if (!on) continue;
      const flicker = 0.75 + Math.random() * 0.5;
      f.scaling.set(b * (0.8 + Math.random() * 0.3), b * flicker, b * (0.8 + Math.random() * 0.3));
    }
    if (this.flameLight) this.flameLight.intensity = b * 3.2 * (0.85 + Math.random() * 0.3);
    if (this.boostRing) {
      const mat = this.boostRing.material as BABYLON.StandardMaterial | null;
      if (mat) mat.alpha = b * 0.45;
      this.boostRing.scaling.x = 1 + b * 0.15;
      this.boostRing.scaling.z = 1.8 + b * 0.35;
      this.boostRing.setEnabled(b > 0.04);
    }
    void dt;
  }

  /** used by opponents: simple kinematic step that still shares the visual rig */
  stepVisual(dt: number, vFwd: number) {
    this.root.position.copyFrom(this.pos);
    this.root.rotation.y = this.yaw;
    const spin = (vFwd / this.wheelRadius) * dt;
    for (const w of this.wheels) w.spin.rotation.x += spin;
  }

  get speedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  get throttle(): number {
    return this.lastInput.throttle;
  }
}
