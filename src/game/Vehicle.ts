import * as BABYLON from '@babylonjs/core';
import { CAR, NITRO } from './config';
import type { CrashHit } from './World';
import { dressCarModel, type CarDressRefs } from './CarDress';
import type { CarPaintName } from './CarMaterials';
import { CarLights } from './CarLights';
import { CarSuspension } from './CarWheels';
import { CarRain } from './CarRain';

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
  private poolMesh: BABYLON.Mesh | null = null;
  private lastInput: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private visualRoll = 0;
  private visualPitch = 0;

  /** procedural detailing that sits on top of the GLB */
  private detailRoot: BABYLON.TransformNode | null = null;
  private flames: BABYLON.Mesh[] = [];
  private flameLight: BABYLON.PointLight | null = null;
  private boostRing: BABYLON.Mesh | null = null;
  private contactShadow: BABYLON.Mesh | null = null;

  /** Phase 3: automotive materials, lighting rig and suspension */
  private dress: CarDressRefs | null = null;
  lights: CarLights | null = null;
  private suspension: CarSuspension | null = null;
  private carRain: CarRain | null = null;
  private lastAccel = 0;
  private lastGear = -1;
  private brakeHeat = 0;

  private static carContainers = new Map<string, Promise<BABYLON.AssetContainer>>();

  /** the Corvette GLB is shared by the player and the AI grid: load it once */
  static loadCarContainer(scene: BABYLON.Scene, urlOverride?: string): Promise<BABYLON.AssetContainer> {
    const url = urlOverride ?? (globalThis as { __CAR_MODEL_URL?: string }).__CAR_MODEL_URL ?? '/models/corvette.glb';
    let c = Vehicle.carContainers.get(url);
    if (!c) {
      c = BABYLON.LoadAssetContainerAsync(url, scene);
      Vehicle.carContainers.set(url, c);
    }
    return c;
  }

  /** which GLB the player drives + its paint (used by the vehicle select UI) */
  carModel = '/models/corvette.glb';
  carPaint: CarPaintName = 'red';
  /** name of the GLB paint material pattern to recolour (per model) */
  paintMatPattern = /^material$/i;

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

    // (the fake light pool that used to sit here is gone: headlights are real
    //  spot lights + emissive lenses + fog beam volumes now, see CarLights)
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

    // exhaust flame cones (hidden until nitro) — the chrome tips and all the
    // body aero now come from CarDress
    const flameMat = new BABYLON.StandardMaterial('flameMat', scene);
    flameMat.disableLighting = true;
    flameMat.emissiveColor = new BABYLON.Color3(0.4, 0.7, 1.0);
    flameMat.alpha = 0.9;
    flameMat.backFaceCulling = false;

    for (const side of [-1, 1]) {
      const flame = BABYLON.MeshBuilder.CreateCylinder(`flame${side}`, { diameterTop: 0.01, diameterBottom: 0.14, height: 0.9, tessellation: 8 }, scene);
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(side * 0.285, 0.315, -2.62);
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

  }

  /** load the real Corvette GLB and rig it for driving */
  async loadModel(scene: BABYLON.Scene): Promise<void> {
    try {
      const container = await Vehicle.loadCarContainer(scene, this.carModel);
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

      // Phase 3: re-author every material (clear-coated paint, tinted glass,
      // rubber, forged rims, brushed discs), then hang the lamp signatures and
      // aero parts off the model.
      // pass this.root (not rootNode): the wheel nodes were re-parented under
      // their spin rigs above, so rootNode no longer owns them
      const dress = dressCarModel(scene, this.root, this.carPaint, 'player', this.shadowGen, this.paintMatPattern);
      this.dress = dress;
      for (const m of rootNode.getChildMeshes()) {
        m.isPickable = false;
        m.receiveShadows = true;
        this.shadowGen?.addShadowCaster(m, false);
      }

      // suspension + brake hardware ride on the visual body node
      const bodyNode = this.body ?? this.root;
      const susp = new CarSuspension(scene, bodyNode, dress, 'player');
      susp.attach(bodyNode, this.shadowGen);
      this.suspension = susp;

      // lighting rig: LED beams, brake lamps, indicators, fog volumes
      this.lights = new CarLights(scene, this.root, dress, true);

      // water on glass + paint
      const glassMat = rootNode.getChildMeshes()
        .map((m) => m.material as BABYLON.PBRMaterial | null)
        .find((m) => !!m && m.name.includes('carGlass') && m.name.includes('tint')) ?? null;
      this.carRain = new CarRain(scene, glassMat, dress.paint);

      // the old procedural light pool + underglow disc are replaced by real
      // emissive lamps and the contact shadow
      this.poolMesh?.dispose();
      this.poolMesh = null;

      // hide the placeholder wedge
      this.fallback?.dispose();
      this.fallback = null;
      this.modelReady = true;
    } catch (err) {
      console.error('[horizon-x] Corvette model failed to load, keeping fallback:', err);
    }
  }

  /**
   * Swap the player's car model / paint at runtime (garage selection).
   * Disposes the current visual and re-runs the loader.
   */
  setModel(url: string, paint: CarPaintName, paintMat: RegExp) {
    const changedModel = url !== this.carModel;
    this.carModel = url;
    this.carPaint = paint;
    this.paintMatPattern = paintMat;
    if (!changedModel && this.dress?.paint) {
      // same GLB: recolour the existing paint material in place
      const scene = this.root.getScene ? this.root.getScene() : null;
      if (scene && this.dress.paint) {
        import('./CarMaterials').then(({ applyPaintTo }) => {
          if (this.dress?.paint) applyPaintTo(this.dress.paint, scene, paint);
        });
      }
      return;
    }
    // model swap: tear down the old visual and load the new one
    this.modelReady = false;
    for (const w of this.wheels) w.spin.dispose();
    this.wheels = [];
    this.body?.getChildMeshes(false).forEach((m) => m.dispose());
    this.detailRoot?.getChildMeshes(false).forEach((m) => m.dispose());
    this.lights?.dispose();
    this.lights = null;
    this.suspension?.dispose();
    this.suspension = null;
    const scene = this.root.getScene ? this.root.getScene() : null;
    if (scene) {
      void this.loadModel(scene).then(() => {
        if (this.lights === null && this.dress) {
          // rebuild the rigs against the freshly loaded model
          this.rebuildAfterSwap(scene);
        }
      });
    }
  }

  private rebuildAfterSwap(scene: BABYLON.Scene) {
    const d = this.dress;
    if (!d) return;
    const bodyNode = this.body ?? this.root;
    const susp = new CarSuspension(scene, bodyNode, d, 'player');
    susp.attach(bodyNode, this.shadowGen);
    this.suspension = susp;
    this.lights = new CarLights(scene, this.root, d, true);
    const glassMat = this.root.getChildMeshes(false)
      .map((m) => m.material as BABYLON.PBRMaterial | null)
      .find((m) => !!m && m.name.includes('carGlass') && m.name.includes('tint')) ?? null;
    const wet = this.carRain ? 1 : 0;
    this.carRain = new CarRain(scene, glassMat, d.paint);
    if (wet) this.carRain.setWetness(1);
  }

  /** wetness 0..1 drives the droplets on the glass and paint */
  setWetness(w: number) {
    this.carRain?.setWetness(w);
  }

  /** called by Game every frame with the camera position for the rain layer */
  updateRain(dt: number) {
    this.carRain?.update(dt);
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
    this.lastAccel = accel;
    // body roll / dive / squat + per-wheel travel (visual only, physics is
    // untouched) lives in CarSuspension
    if (this.suspension) {
      this.suspension.update(dt, newVFwd, accel, this.steerAngle, vLat);
      this.brakeHeat = Math.max(0, this.brakeHeat - dt * 0.35);
      if (input.brake > 0.2 || input.handbrake) this.brakeHeat = Math.min(1, this.brakeHeat + dt * 1.6);
      this.suspension.setBrakeHeat(this.brakeHeat * (Math.abs(newVFwd) > 12 ? 1 : 0.2));
    } else if (this.body) {
      // fallback (before the GLB lands)
      this.visualPitch = BABYLON.Scalar.Lerp(this.visualPitch, -accel * 0.0035, Math.min(1, dt * 6));
      this.visualRoll = BABYLON.Scalar.Lerp(this.visualRoll, -this.steerAngle * newVFwd * 0.005, Math.min(1, dt * 6));
      this.body.rotation.x = this.visualPitch;
      this.body.rotation.z = this.visualRoll;
    }
    const spin = (newVFwd / this.wheelRadius) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x += spin;
      if (w.front) w.spin.rotation.y = this.steerAngle;
    }
    // lamp rig: beams, brake lamps, indicators, reverse lamps
    if (this.lights) {
      this.lights.update(dt, {
        speed: newVFwd,
        throttle: input.throttle,
        brake: input.brake,
        handbrake: input.handbrake,
        steer: input.steer,
        boosting: this.boosting,
        reversing: newVFwd < -0.5,
        crashFlash: this.lastCrash.hit && this.lastCrash.impact > 6 ? 1 : 0,
      });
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
