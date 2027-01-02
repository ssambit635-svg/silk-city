import * as BABYLON from '@babylonjs/core';
import { CAR, NITRO } from './config';
import { VEHICLE_SPECS, specById, gearboxFor, peakPowerW, type VehicleSpec } from './VehicleSpec';
import type { CrashHit } from './World';
import { dressCarModel, type CarDressRefs } from './CarDress';
import type { CarPaintName } from './CarMaterials';
import { CarLights } from './CarLights';
import { CarSuspension, detectWheelHubs } from './CarWheels';
import { CarRain } from './CarRain';
import { makeChrome, makeRim } from './CarMaterials';
import { applyCustomisation, partOption, physicsMods, type CustomisationRefs, type PhysicsMods } from './Customisation';
import { DEFAULT_CUSTOM, type Customisation } from './Save';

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

  /* ---- per-car identity (see VehicleSpec.ts) -------------------------- */
  /** the physics + presentation definition of the car currently loaded */
  spec: VehicleSpec = VEHICLE_SPECS[0];
  /** current gear (0-based) from the gearbox, and the implied rpm */
  gear = 0;
  /** true when the car is sliding — measured from the rear axle slip angle */
  slipAngle = 0;
  /** yaw rate, rad/s (for the camera and the effects) */
  yawRate = 0;
  /** load states */
  modelState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  modelError = '';

  /** fixed-timestep accumulator (sim runs at 120 Hz regardless of frame rate) */
  private accum = 0;
  /** current road-surface grip scale (wet / grass) */
  private surfaceMu = 1;
  /** cached chassis geometry derived from the spec */
  private cgToFront = 1.4;
  private cgToRear = 1.3;
  private inertiaY = 2200;

  /** nitro state */
  nitro = 1; // 0..1 tank
  boosting = false;
  boostAmount = 0; // 0..1 visual strength

  private wheels: WheelRig[] = [];
  private wheelRadius = CAR.wheelRadius; // refreshed from spec.applySpec()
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

  /** bumped on every teardown so a slow in-flight load is thrown away */
  private loadToken = 0;
  /** head lamps: off while the car is parked in the showroom */
  private lampsOn = false;

  /** the Corvette GLB is shared by the player and the AI grid: load it once */
  /**
   * The glTF loader sets `maxSimultaneousLights` on EVERY material in the
   * scene to `scene.lights.length` the moment a model finishes loading. With a
   * fleet of AI cars that count reached 28, which pushed the vertex shader past
   * GL_MAX_VERTEX_UNIFORM_BUFFERS and blacked the whole game out whenever the
   * player picked any car other than the one loaded first. This is the one
   * place that number is allowed to be written.
   */
  static readonly MAX_LIGHTS = 4;

  static clampLights(scene: BABYLON.Scene) {
    for (const mat of scene.materials) {
      const m = mat as unknown as { maxSimultaneousLights?: number };
      if (m.maxSimultaneousLights !== undefined && m.maxSimultaneousLights > Vehicle.MAX_LIGHTS) {
        m.maxSimultaneousLights = Vehicle.MAX_LIGHTS;
      }
    }
  }

  static loadCarContainer(scene: BABYLON.Scene, urlOverride?: string): Promise<BABYLON.AssetContainer> {
    const url = urlOverride ?? (globalThis as { __CAR_MODEL_URL?: string }).__CAR_MODEL_URL ?? '/models/corvette.glb';
    let c = Vehicle.carContainers.get(url);
    if (!c) {
      c = BABYLON.LoadAssetContainerAsync(url, scene).then((container) => {
        // loaders are free to raise the light ceiling while loading — put the
        // budget back straight away
        Vehicle.clampLights(scene);
        return container;
      });
      Vehicle.carContainers.set(url, c);
    }
    return c;
  }

  /** which GLB the player drives + its paint (used by the vehicle select UI) */
  carModel = '/models/corvette.glb';
  carPaint: CarPaintName = 'red';
  /** name of the GLB paint material pattern to recolour (per model) */
  paintMatPattern = /^material$/i;

  /** live customisation (paint, aero, exhaust, interior, decals) */
  custom: Customisation = { ...DEFAULT_CUSTOM };
  /** physics multipliers produced by the fitted parts (1 = stock) */
  mods: PhysicsMods = { powerMul: 1, gripMul: 1, massMul: 1, dragMul: 1 };
  private customRefs: CustomisationRefs = { created: [], materials: [] };
  private paintMats: BABYLON.PBRMaterial[] = [];
  /** the GLB bodywork only — the measuring stick for bolt-on parts */
  private fitMeshes: BABYLON.AbstractMesh[] = [];
  /**
   * Every single node/mesh/material created for the CURRENT model: the GLB
   * instance, wheel rigs, lamp bars, aero, exhausts, brake hardware, custom
   * parts. `teardownModel()` walks this list, so switching cars can never
   * leave a bumper or a wing from the previous car behind.
   */
  private owned: { dispose: () => void }[] = [];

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
  private fallbackRoot: BABYLON.TransformNode | null = null;

  private buildFallback(scene: BABYLON.Scene) {
    this.disposeFallback();
    const fb = new BABYLON.TransformNode('fallbackRoot', scene);
    fb.parent = this.body;
    this.fallbackRoot = fb;
    const m = BABYLON.MeshBuilder.CreateBox('fallbackCar', { width: 1.9, height: 0.9, depth: 4.5 }, scene);
    const mat = new BABYLON.StandardMaterial('fallbackCarMat', scene);
    mat.diffuseColor = new BABYLON.Color3(0.7, 0.06, 0.07);
    mat.specularColor = new BABYLON.Color3(0.8, 0.8, 0.8);
    m.material = mat;
    m.position.y = 0.7;
    m.parent = fb;
    m.isPickable = false;
    // wheels so it reads as a car
    const tyre = new BABYLON.StandardMaterial('fbTyre', scene);
    tyre.diffuseColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    for (const [x, z] of [[-0.78, 1.36], [0.78, 1.36], [-0.78, -1.36], [0.78, -1.36]]) {
      const w = BABYLON.MeshBuilder.CreateCylinder('fbWheel', { diameter: 0.72, height: 0.28, tessellation: 12 }, scene);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.36, z);
      w.material = tyre;
      w.parent = fb;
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
  /**
   * Build the wheel hardware the GLB left out: a machined rim face, a sidewall
   * with radial lettering, and a tread ring. The tyre mesh stays (it carries
   * the sidewall profile), we just re-material it and add the pieces that were
   * missing so the wheel is not a solid black disc in a close-up.
   */
  private dressWheel(
    scene: BABYLON.Scene,
    wheelNode: BABYLON.TransformNode,
    spin: BABYLON.TransformNode,
    hub: BABYLON.Vector3,
    name: string,
  ) {
    const side = Math.sign(hub.x) || 1;
    const isFront = name.startsWith('wheel_F');
    const R = this.wheelRadius; // 0.355 m
    const rimR = R * 0.72;
    const width = 0.30;

    // --- rim barrel + face (machined forged alloy) -----------------------
    const rimMat = makeRim(scene, `${name}_barrel`, 'forged');
    rimMat.albedoColor = new BABYLON.Color3(0.52, 0.54, 0.58);
    rimMat.metallic = 0.34;
    rimMat.roughness = 0.32;
    const barrel = BABYLON.MeshBuilder.CreateCylinder(`${name}_rimBarrel`, {
      diameter: rimR * 2, height: width * 0.94, tessellation: 28,
    }, scene);
    barrel.rotation.z = Math.PI / 2;
    barrel.parent = spin;
    barrel.position.set(0, 0, 0);
    barrel.material = rimMat;
    barrel.isPickable = false;

    // the outer face: a shallow disc with raised spoke blocks
    const face = BABYLON.MeshBuilder.CreateCylinder(`${name}_rimFace`, {
      diameter: rimR * 1.94, height: 0.02, tessellation: 28,
    }, scene);
    face.rotation.z = Math.PI / 2;
    face.parent = spin;
    face.position.set(side * (width * 0.47), 0, 0);
    face.material = rimMat;
    face.isPickable = false;
    const spokeMat = makeRim(scene, `${name}_spoke`, 'forged');
    spokeMat.albedoColor = new BABYLON.Color3(0.40, 0.42, 0.46);
    spokeMat.roughness = 0.38;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spoke = BABYLON.MeshBuilder.CreateBox(`${name}_spoke${i}`, {
        width: 0.022, height: rimR * 1.75, depth: 0.078,
      }, scene);
      spoke.parent = spin;
      spoke.position.set(side * (width * 0.5), Math.cos(a) * rimR * 0.42, Math.sin(a) * rimR * 0.42);
      spoke.rotation.x = a;
      spoke.rotation.z = 0;
      spoke.rotation.y = 0;
      spoke.material = spokeMat;
      spoke.isPickable = false;
    }
    // centre cap
    const cap = BABYLON.MeshBuilder.CreateCylinder(`${name}_cap`, {
      diameter: rimR * 0.34, height: 0.05, tessellation: 16,
    }, scene);
    cap.rotation.z = Math.PI / 2;
    cap.parent = spin;
    cap.position.set(side * (width * 0.56), 0, 0);
    cap.material = makeChrome(scene, `${name}_cap`);
    cap.isPickable = false;

    // --- tread ring: circumferential grooves + blocks ---------------------
    const treadTex = this.treadTexture(scene, `${name}`);
    const tyreMat = new BABYLON.PBRMaterial(`${name}_tyre`, scene);
    tyreMat.albedoColor = new BABYLON.Color3(0.022, 0.022, 0.024);
    tyreMat.metallic = 0.0;
    tyreMat.roughness = 0.94;
    tyreMat.bumpTexture = treadTex;
    tyreMat.bumpTexture.level = 0.9;
    tyreMat.environmentIntensity = 0.45;
    tyreMat.sheen.isEnabled = true;
    tyreMat.sheen.intensity = 0.22;
    tyreMat.sheen.roughness = 0.75;
    const tread = BABYLON.MeshBuilder.CreateCylinder(`${name}_tread`, {
      diameter: R * 2, height: width * 1.02, tessellation: 32,
    }, scene);
    tread.rotation.z = Math.PI / 2;
    tread.parent = spin;
    tread.material = tyreMat;
    tread.isPickable = false;

    // --- sidewall: lettered rubber ring on the outer face -----------------
    const swTex = this.sidewallTexture(scene, `${name}`);
    const swMat = new BABYLON.PBRMaterial(`${name}_sidewall`, scene);
    swMat.albedoTexture = swTex;
    swMat.metallic = 0;
    swMat.roughness = 0.82;
    swMat.bumpTexture = treadTex;
    swMat.bumpTexture.level = 0.25;
    const sw = BABYLON.MeshBuilder.CreateTorus(`${name}_sidewallRing`, {
      diameter: R * 1.52, thickness: 0.10, tessellation: 40,
    }, scene);
    sw.rotation.z = Math.PI / 2;
    sw.parent = spin;
    sw.position.set(side * (width * 0.46), 0, 0);
    sw.material = swMat;
    sw.isPickable = false;

    // the GLB's own tyre mesh sits inside — hide it so two shells never z-fight
    for (const child of wheelNode.getChildMeshes()) {
      const m = child.material as BABYLON.PBRMaterial | null;
      if (m && (m.name.includes('Rubber') || m.name.includes('Tire'))) child.setEnabled(false);
    }
    void isFront;
  }

  /** tyre tread: four circumferential grooves + angled blocks */
  private treadTexture(scene: BABYLON.Scene, tag: string): BABYLON.DynamicTexture {
    const tex = new BABYLON.DynamicTexture(`${tag}_tread`, { width: 256, height: 256 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, 256, 256);
    // grooves
    ctx.fillStyle = 'rgb(26,26,255)';
    for (const y of [38, 96, 160, 218]) ctx.fillRect(0, y, 256, 16);
    // blocks
    for (let i = 0; i < 34; i++) {
      const x = i * 7.6;
      ctx.fillStyle = `rgb(${100 + (i % 3) * 18},${100 + (i % 3) * 18},255)`;
      ctx.save();
      ctx.translate(x, 0);
      ctx.rotate(0.35);
      ctx.fillRect(0, -20, 4.5, 300);
      ctx.restore();
    }
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    return tex;
  }

  /** sidewall: rubber with moulded lettering around the rim */
  private sidewallTexture(scene: BABYLON.Scene, tag: string): BABYLON.DynamicTexture {
    const tex = new BABYLON.DynamicTexture(`${tag}_sidewall`, { width: 512, height: 512 }, scene, true);
    const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#101013';
    ctx.fillRect(0, 0, 512, 512);
    // subtle rubber grain
    for (let i = 0; i < 14000; i++) {
      const v = 12 + Math.random() * 26;
      ctx.fillStyle = `rgba(${v},${v},${v + 4},0.6)`;
      ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
    }
    ctx.fillStyle = '#8d9299';
    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = 'HORIZON SPORT  ·  305/30 ZR20  ·  ';
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(256, 256);
      ctx.rotate((i * Math.PI * 2) / 3);
      ctx.translate(0, -196);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
    tex.update();
    tex.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    tex.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    return tex;
  }

  /** throw the placeholder wedge away once a real model is on the car */
  private disposeFallback() {
    if (!this.fallbackRoot) return;
    for (const m of this.fallbackRoot.getChildMeshes(false)) {
      try { (m.material as BABYLON.Material | null)?.dispose(); } catch { /* ignore */ }
      try { m.dispose(); } catch { /* ignore */ }
    }
    try { this.fallbackRoot.dispose(); } catch { /* ignore */ }
    this.fallbackRoot = null;
  }

  async loadModel(scene: BABYLON.Scene): Promise<void> {
    const token = this.loadToken;
    this.modelState = 'loading';
    this.modelError = '';
    try {
      const container = await Vehicle.loadCarContainer(scene, this.carModel);
      Vehicle.clampLights(scene);
      // the car was swapped again while this GLB was downloading — drop it
      if (token !== this.loadToken) return;
      // instance a private copy — never re-parent nodes that belong to the container
      const cloned = container.instantiateModelsToScene((name) => `${name}_player`, true, { doNotInstantiate: true });
      const rootNode = cloned.rootNodes[0] as BABYLON.TransformNode;
      if (!rootNode) throw new Error('no corvette root node');
      rootNode.parent = this.body ?? this.root;
      rootNode.position.set(0, 0, 0);
      rootNode.rotation.set(0, 0, 0);
      // remember this instance so a swap can dispose it
      this.owned.push(rootNode);

      // rig wheels: spin node parented under the wheel's pivot.
      //
      // Only `corvette.glb` ships separately-named wheel nodes. The other three
      // models are single welded meshes — there is nothing to rotate, and this
      // code deliberately does NOT fake it. `spec.wheelRig` records which case
      // this car is so the UI can tell the truth and the tests can assert on it.
      const wheelNames: [string, boolean][] = this.spec.wheelRig === 'rigged'
        ? [['wheel_FL', true], ['wheel_FR', true], ['wheel_BL', false], ['wheel_BR', false]]
        : [];
      for (const [name, front] of wheelNames) {
        const node = rootNode.getDescendants().find((d) => d.name.startsWith(name)) as BABYLON.TransformNode | undefined;
        if (!node) continue;
        const hub = node.position.clone();
        const spin = new BABYLON.TransformNode(`${name}_spin_player`, scene);
        this.owned.push(spin);
        spin.parent = this.root;
        spin.position.copyFrom(hub);
        node.parent = spin;
        node.position.set(0, 0, 0);
        this.wheels.push({ spin, front, restX: hub.x });
        // the GLB's tyre + rim are one flat node — give the wheel a real
        // machined rim barrel, sidewall and tread so the wheels read as
        // hardware instead of black discs, in the showroom especially
        try {
          this.dressWheel(scene, node as unknown as BABYLON.TransformNode, spin, hub, name);
        } catch (err) {
          console.warn('[horizon-x] wheel dress failed:', name, err);
        }
      }

      // Phase 3: re-author every material (clear-coated paint, tinted glass,
      // rubber, forged rims, brushed discs), then hang the lamp signatures and
      // aero parts off the model.
      // pass this.root (not rootNode): the wheel nodes were re-parented under
      // their spin rigs above, so rootNode no longer owns them
      const dress = dressCarModel(scene, this.root, this.carPaint, 'player', this.shadowGen, this.paintMatPattern);
      this.dress = dress;
      // a real model is here — the placeholder wedge has done its job
      this.disposeFallback();
      // the lamp group + added meshes are individually tracked so a swap can
      // dispose them even though they hang off `this.root`, not the GLB
      for (const m of dress.addedMeshes) this.owned.push(m);
      const lampGroup = this.root.getChildTransformNodes(false).find((n) => n.name === 'player_lamps');
      if (lampGroup) this.owned.push(lampGroup);
      // every body-paint material on this model (recoloured live by customisation)
      this.fitMeshes = rootNode.getChildMeshes().slice();
      this.paintMats = rootNode.getChildMeshes()
        .map((m) => m.material as BABYLON.PBRMaterial | null)
        .filter((m): m is BABYLON.PBRMaterial => {
          if (!m) return false;
          const base = m.name.endsWith('_player') ? m.name.slice(0, -7) : m.name;
          if (base.includes('material_14')) return false;
          return this.paintMatPattern.test(base) || /^material(_\d+)?$/.test(base);
        });
      for (const m of rootNode.getChildMeshes()) {
        m.isPickable = false;
        m.receiveShadows = true;
        this.shadowGen?.addShadowCaster(m, false);
      }

      // suspension + brake hardware ride on the visual body node. The discs
      // and calipers are placed on the axles measured from THIS model, so they
      // sit inside the wheels instead of floating at the Corvette's hubs.
      const bodyNode = this.body ?? this.root;
      const hubs = detectWheelHubs(this.fitMeshes, bodyNode);
      const susp = new CarSuspension(scene, bodyNode, dress, 'player', hubs);
      susp.attach(bodyNode, this.shadowGen);
      this.suspension = susp;

      // lighting rig: LED beams, brake lamps, indicators, fog volumes
      this.lights = new CarLights(scene, this.root, dress, true);
      this.lights.lampsOn = this.lampsOn;

      // water on glass + paint
      const glassMat = rootNode.getChildMeshes()
        .map((m) => m.material as BABYLON.PBRMaterial | null)
        .find((m) => !!m && m.name.includes('carGlass') && m.name.includes('tint')) ?? null;
      this.carRain = new CarRain(scene, glassMat, dress.paint);

      // apply whatever is currently fitted (paint, aero, exhaust, interior)
      this.applyCustom();

      // the old procedural light pool + underglow disc are replaced by real
      // emissive lamps and the contact shadow
      this.poolMesh?.dispose();
      this.poolMesh = null;

      // hide the placeholder wedge
      this.fallback?.dispose();
      this.fallback = null;
      this.modelReady = true;
      this.modelState = 'ready';
    } catch (err) {
      // NEVER swallow a failed asset load. The fallback wedge stays on screen so
      // the game is still drivable, but the failure is recorded on the vehicle so
      // the shell can show a real diagnostic instead of pretending the car loaded.
      this.modelError = err instanceof Error ? err.message : String(err);
      this.modelState = 'error';
      console.error(`[horizon-x] vehicle asset failed to load (${this.carModel}): ${this.modelError}`);
      if (token === this.loadToken) this.buildFallback(scene);
    }
  }

  /**
   * Swap the player's car model / paint at runtime (garage / dealership).
   *
   * This is the one path that changes the car. It always tears the previous
   * model down completely first (GLB instance, wheel rigs, lamp bars, aero,
   * brakes, bolt-on custom parts and any in-flight load), so two cars can
   * never exist at the same time and nothing can be left floating where the
   * old one used to be.
   */
  setModel(url: string, paint: CarPaintName, paintMat: RegExp) {
    const changedModel = url !== this.carModel;
    this.carModel = url;
    this.paintMatPattern = paintMat;
    // the car's saved customisation owns the colour; only fall back to the
    // catalogue paint when this car has never been painted
    const wantPaint = (this.custom?.paint ?? paint) as CarPaintName;
    this.carPaint = wantPaint;
    if (!changedModel && this.dress?.paint) {
      // same GLB: recolour in place (applyCustom does it synchronously)
      this.applyCustom();
      return;
    }
    // model swap: full teardown, then load the new one
    this.modelReady = false;
    this.teardownModel();
    const scene = this.root.getScene ? this.root.getScene() : null;
    if (scene) {
      void this.loadModel(scene).then(() => {
        if (this.modelReady) this.rebuildAfterSwap(scene);
      });
    }
  }

  /**
   * Remove every node, mesh, material and light that belongs to the current
   * model. Called before every model swap and by `dispose()`.
   */
  teardownModel() {
    // invalidate any load that is still in flight
    this.loadToken++;
    // rigs that create their own lights/materials
    try { this.lights?.dispose(); } catch { /* ignore */ }
    this.lights = null;
    try { this.suspension?.dispose(); } catch { /* ignore */ }
    this.suspension = null;
    try { this.carRain?.dispose?.(); } catch { /* ignore */ }
    this.carRain = null;
    // customisation parts
    for (const m of this.customRefs.created) { try { m.dispose(); } catch { /* ignore */ } }
    this.customRefs.created = [];
    for (const m of this.customRefs.materials) { try { m.dispose(); } catch { /* ignore */ } }
    this.customRefs.materials = [];
    // everything else this model created (GLB instance, wheels, lamp bars, aero,
    // exhausts, brake hardware, wheel dress meshes)
    for (const o of this.owned) { try { o.dispose(); } catch { /* ignore */ } }
    this.owned = [];
    // anything still parented under the body / detail nodes
    this.body?.getChildMeshes(false).forEach((m) => { try { m.dispose(); } catch { /* ignore */ } });
    this.detailRoot?.getChildMeshes(false).forEach((m) => { try { m.dispose(); } catch { /* ignore */ } });
    // orphaned descendants of the root (the lamp group lives there)
    this.root.getChildMeshes(false)
      .filter((m) => m !== this.body && m !== this.detailRoot)
      .forEach((m) => { try { m.dispose(); } catch { /* ignore */ } });
    for (const m of this.dress?.materials ?? []) { try { m.dispose(); } catch { /* ignore */ } }
    this.wheels = [];
    this.dress = null;
    this.paintMats = [];
    this.fitMeshes = [];
    this.modelReady = false;
    // dispose any stray transform nodes the model owned
    for (const n of this.root.getChildTransformNodes(false)) {
      if (n !== this.body && n !== this.detailRoot) { try { n.dispose(); } catch { /* ignore */ } }
    }
  }

  /** head lamps on/off — off in the showroom, on while driving or racing */
  setLamps(on: boolean) {
    this.lampsOn = on;
    if (this.lights) this.lights.lampsOn = on;
  }

  /** number of nodes the current model owns — used by the tests */
  get modelNodeCount(): number {
    return this.root.getChildMeshes(false).length;
  }

  /** measured length of the car currently loaded (metres) */
  get length(): number {
    const b = this.dress?.bounds;
    return b ? b.len : 4.5;
  }

  /** measured width of the car currently loaded (metres) */
  get width(): number {
    return (this.dress?.bounds?.halfWidth ?? 1.0) * 2;
  }

  /** dispose the player car entirely */
  dispose() {
    this.teardownModel();
    try { this.root.dispose(); } catch { /* ignore */ }
  }

  /**
   * After a model swap: refresh the parts that depend on the new geometry.
   *
   * `loadModel()` has already built the dress layer, the suspension/brake
   * hardware, the lamp rig and the rain shaders for the new model (and
   * `teardownModel()` disposed the previous ones), so the only thing left is
   * to confirm the model is usable. Building them a second time here is what
   * used to leave two brake discs and two calipers on every wheel.
   */
  private rebuildAfterSwap(_scene: BABYLON.Scene) {
    if (!this.dress || !this.modelReady) return;
    this.mods = physicsMods(this.custom);
  }

  /** fit a new customisation set — visual parts rebuild immediately */
  setCustomisation(c: Customisation) {
    this.custom = { ...c };
    this.mods = physicsMods(this.custom);
    this.applyCustom();
  }

  private applyCustom() {
    const scene = this.root.getScene?.() ?? null;
    if (!scene || !this.dress) return;
    const bodyNode = this.body ?? this.root;
    applyCustomisation(
      scene, bodyNode, this.custom, this.paintMatPattern, this.paintMats,
      this.wheels.map((w) => w.spin), this.customRefs, this.fitMeshes,
    );
    // baseline parts from the dress layer follow the fitted options
    const p = this.dress.parts;
    const split = partOption('splitter', this.custom.splitter);
    const wing = partOption('spoiler', this.custom.spoiler);
    const ex = partOption('exhaust', this.custom.exhaust);
    const hasCustomSplitter = split.key !== 'stock';
    const hasCustomExhaust = ex.key !== 'stock';
    // the factory lip and tailpipes disappear when an aftermarket part replaces them
    if (p.sticker) p.sticker.setEnabled(!hasCustomSplitter);
    for (const s of p.skirts) s.setEnabled(!hasCustomSplitter);
    for (const e of p.exhaust) e.setEnabled(!hasCustomExhaust);
    // a wing means the factory diffuser stays, but the deck is now loaded
    if (p.diffuser) p.diffuser.setEnabled(true);
    for (const st of p.strakes) st.setEnabled(wing.key !== 'stock');
    this.mods = physicsMods(this.custom);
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
  /**
   * Vehicle-specific parameter set: take the car's own spec (see VehicleSpec.ts)
   * plus whatever parts are fitted. Nothing here falls back to a global tune —
   * if a spec is missing the caller passes the default one through `specById`.
   */
  applySpec(spec: VehicleSpec) {
    this.spec = spec;
    this.wheelRadius = spec.wheelRadius;
    // weight distribution -> distance from the CG to each axle
    this.cgToFront = spec.wheelbase * (1 - spec.frontWeightBias);
    this.cgToRear = spec.wheelbase * spec.frontWeightBias;
    // yaw inertia: ~ mass * (wheelbase/2)^2 * 1.6 for a road car
    this.inertiaY = spec.mass * Math.pow(spec.wheelbase * 0.5, 2) * 1.6;
    this.gear = 0;
  }

  /** wet/grass road state, set by the game when the weather or surface changes */
  setSurfaceGrip(mu: number) {
    this.surfaceMu = Math.max(0.25, Math.min(1.25, mu));
  }

  update(dt: number, input: DriveInput, collide: (pos: BABYLON.Vector3, r: number) => CrashHit) {
    dt = Math.min(dt, 0.05);
    this.lastInput = input;

    // ---- nitro bookkeeping (not physics) ---------------------------------
    if (this.boosting) {
      this.nitro -= dt / NITRO.duration;
      if (this.nitro <= 0) { this.nitro = 0; this.boosting = false; }
      if (input.throttle <= 0) this.boosting = false;
    } else if (this.nitro < 1) {
      this.nitro = Math.min(1, this.nitro + dt / NITRO.refill);
    }
    this.boostAmount = BABYLON.Scalar.Lerp(this.boostAmount, this.boosting ? 1 : 0, Math.min(1, dt * 7));

    // ---- fixed-timestep simulation ----------------------------------------
    // The tyre model is a stiff ODE: at 30 fps a 33 ms step makes the slip
    // angle overshoot and the car feel snappy. Run the sim at a fixed 120 Hz
    // and let the render rate only decide how many substeps we take.
    const H = 1 / 120;
    this.accum = Math.min(this.accum + dt, 0.1); // never spiral after a stall
    let steps = 0;
    while (this.accum >= H && steps < 16) {
      this.stepPhysics(H, input);
      this.accum -= H;
      steps++;
    }
    if (steps === 0) {
      // sub-frame: keep the visual state fresh without advancing the sim
      this.root.position.copyFrom(this.pos);
      this.root.rotation.y = this.yaw;
    }

    // ---- track collision (barriers) ----------------------------------------
    // Probe three circles along the chassis instead of one in the middle: a
    // 4.5 m car that only collides at its centre sinks half way into the wall
    // before the barrier notices, and its nose clips through at shallow angles.
    const hit = this.collideChassis(collide);
    this.lastCrash = { hit: false, nx: 0, nz: 0, severity: 0, kind: '', impact: 0 };
    this.offTrack = hit.offTrack;
    if (hit.hit) {
      const vn = this.vel.x * hit.nx + this.vel.z * hit.nz;
      const impact = Math.max(0, -vn);
      // A graze must not scrub 38% of the speed: scale the tangential friction
      // by how head-on the hit actually was.
      const speed = Math.max(0.001, Math.hypot(this.vel.x, this.vel.z));
      const headOn = Math.min(1, Math.abs(vn) / speed);
      const rest = 0.28;
      // tangential friction scales with how hard the wall was actually hit, so a
      // pure graze (zero normal velocity) costs almost nothing while a head-on
      // impact scrubs most of the speed.
      const fric = 1 - Math.min(0.62, headOn * 0.62 + 0.015);
      const tx = this.vel.x - vn * hit.nx;
      const tz = this.vel.z - vn * hit.nz;
      this.vel.x = tx * fric - vn * rest * hit.nx;
      this.vel.z = tz * fric - vn * rest * hit.nz;
      if (impact > 5) {
        // a real impact unsettles the car: small yaw kick proportional to the
        // lateral component of the hit, not random noise
        const side = Math.sin(this.yaw) * hit.nz - Math.cos(this.yaw) * hit.nx;
        this.yaw += side * 0.05 * Math.min(1, impact / 14);
      }
      this.lastCrash = { hit: true, nx: hit.nx, nz: hit.nz, severity: hit.severity, kind: hit.kind, impact };
      this.speed = this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw);
    }

    // ---- gearbox + rpm (shared with the HUD and the audio) ------------------
    const gas = {
      gear: this.gear,
      rpm: Math.max(0.02, Math.min(1, (this.rpm * this.spec.redlineRpm - this.spec.idleRpm) / (this.spec.redlineRpm - this.spec.idleRpm))),
    };
    this.gear = gas.gear;
    this.rpm = gas.rpm;

    // ---- visuals -----------------------------------------------------------
    this.root.position.copyFrom(this.pos);
    this.root.rotation.y = this.yaw;
    if (this.suspension) {
      this.suspension.update(dt, this.speed, this.lastAccel, this.steerAngle, this.slipAngle * 0.5);
      this.brakeHeat = Math.max(0, this.brakeHeat - dt * 0.35);
      if (input.brake > 0.2 || input.handbrake) this.brakeHeat = Math.min(1, this.brakeHeat + dt * 1.6);
      this.suspension.setBrakeHeat(this.brakeHeat * (Math.abs(this.speed) > 12 ? 1 : 0.2));
    } else if (this.body) {
      this.visualPitch = BABYLON.Scalar.Lerp(this.visualPitch, -this.lastAccel * 0.0035, Math.min(1, dt * 6));
      this.visualRoll = BABYLON.Scalar.Lerp(this.visualRoll, -this.steerAngle * this.speed * 0.005, Math.min(1, dt * 6));
      this.body.rotation.x = this.visualPitch;
      this.body.rotation.z = this.visualRoll;
    }
    const spin = (this.speed / this.wheelRadius) * dt;
    for (const w of this.wheels) {
      // front wheels spin and steer; rear wheels spin only. On a welded model
      // `wheels` is empty — see the wheel-rig note in loadModel().
      w.spin.rotation.x += spin;
      if (w.front) w.spin.rotation.y = this.steerAngle;
    }
    if (this.lights) {
      this.lights.lampsOn = this.lampsOn;
      this.lights.update(dt, {
        speed: this.speed,
        throttle: input.throttle,
        brake: input.brake,
        handbrake: input.handbrake,
        steer: input.steer,
        boosting: this.boosting,
        reversing: this.speed < -0.5,
        crashFlash: this.lastCrash.hit && this.lastCrash.impact > 6 ? 1 : 0,
      });
    }
    this.updateBoostVisuals(dt);
  }

  /** three-circle chassis probe against the track barriers */
  private collideChassis(collide: (pos: BABYLON.Vector3, r: number) => CrashHit): CrashHit {
    const half = Math.max(1.2, this.spec.wheelbase * 0.5 + 0.85);
    const r = 0.92;
    const fwdX = Math.sin(this.yaw), fwdZ = Math.cos(this.yaw);
    let best: CrashHit = { hit: false, nx: 0, nz: 0, severity: 0, kind: '', offTrack: false };
    const probe = new BABYLON.Vector3();
    for (const off of [half, 0, -half]) {
      probe.set(this.pos.x + fwdX * off, 0, this.pos.z + fwdZ * off);
      const h = collide(probe, r);
      if (h.offTrack) best.offTrack = true;
      if (h.hit && (!best.hit || h.severity > best.severity)) best = h;
    }
    return best;
  }

  /**
   * One simulation step (fixed h). Two-axle model:
   *
   *   slip angle at each axle  alpha = atan2(vLat +- r*yawRate, |vFwd|) - steer
   *   lateral force            Fy = -C_alpha * alpha, clamped by the friction circle
   *   yaw moment               Mz = FyFront * a - FyRear * b
   *
   * The velocity is then integrated in world space and the body's heading is
   * free to diverge from it, which is what makes a car slide: the previous code
   * re-projected vLat onto the heading every frame, so the lateral velocity
   * could never build and the tyres could never break away.
   */
  private stepPhysics(h: number, input: DriveInput) {
    const sp = this.spec;
    const mods = this.mods;
    const mass = sp.mass * mods.massMul;
    const g = 9.81;
    const wheelbase = sp.wheelbase;
    const a = this.cgToFront;   // CG -> front axle
    const b = this.cgToRear;    // CG -> rear axle

    // steering: rate-limited, and lock is reduced with speed (tyre scrub, not a cheat)
    const speedAbs = Math.abs(this.speed);
    const lockRange = BABYLON.Scalar.Lerp(sp.steerMax, sp.steerMin, Math.min(1, speedAbs / (sp.topSpeedKmh / 3.6)));
    const steerTarget = input.steer * lockRange;
    const rate = sp.steerSpeed * h;
    if (this.steerAngle < steerTarget) this.steerAngle = Math.min(steerTarget, this.steerAngle + rate);
    else this.steerAngle = Math.max(steerTarget, this.steerAngle - rate);

    // world velocity -> body frame
    const fwdX = Math.sin(this.yaw), fwdZ = Math.cos(this.yaw);
    const rightX = fwdZ, rightZ = -fwdX;
    const vFwd = this.vel.x * fwdX + this.vel.z * fwdZ;
    const vLat = this.vel.x * rightX + this.vel.z * rightZ;
    const speed = Math.hypot(vFwd, vLat);

    // ---- normal loads: static split + longitudinal transfer + downforce ------
    let downforce = sp.downK * speed * speed;
    if (this.boosting) downforce += NITRO.extraForce * 0.02;
    const totalNormal = mass * g + downforce;
    const staticFront = totalNormal * sp.frontWeightBias;
    const staticRear = totalNormal * (1 - sp.frontWeightBias);

    // ---- engine -----------------------------------------------------------------
    const gears = sp.gears;
    const gearIdx = Math.max(0, Math.min(gears.length - 1, this.gear));
    const ratio = gears[gearIdx] * sp.finalDrive;
    // road speed at the redline in this gear (also the gearbox top speed)
    const vRedline = (sp.redlineRpm / 60) * (2 * Math.PI * sp.wheelRadius) / ratio;
    const rpmNow = Math.max(sp.idleRpm, Math.min(sp.redlineRpm, (speedAbs / Math.max(0.1, vRedline)) * sp.redlineRpm));
    // torque curve: a rounded peak at torquePeakAt of the rev range
    const r = (rpmNow - sp.idleRpm) / Math.max(1, sp.redlineRpm - sp.idleRpm);
    const peak = Math.max(0.05, sp.torquePeakAt);
    const shape = r < peak
      ? 0.55 + 0.45 * (r / peak)
      : 0.4 + 0.6 * Math.max(0, 1 - (r - peak) / Math.max(0.01, 1 - peak) * 0.55);
    const engineTorque = sp.torqueNm * shape;
    const wheelRpm = (rpmNow / 60) * 2 * Math.PI;
    // tractive force at the wheels: torque * ratio * efficiency / radius
    let driveForce = (engineTorque * ratio * sp.drivetrainEff) / sp.wheelRadius;
    // power ceiling (so a hypercar's long gearing does not multiply torque 20x)
    const powerLimit = (peakPowerW(sp) * sp.drivetrainEff * mods.powerMul * 1.05) / Math.max(1, speedAbs);
    driveForce = Math.min(driveForce * mods.powerMul, powerLimit);
    void wheelRpm;

    // throttle / brake / reverse
    const throttle = input.throttle;
    let brake = input.brake;
    let reverse = 0;
    if (brake > 0 && vFwd <= 0.6) {
      // pressing S while stopped or rolling back selects reverse
      reverse = brake * sp.reverseForce;
      brake = 0;
    }
    // engine braking: off-throttle in gear, strongest at high rpm
    const engineBraking = throttle < 0.05 && speedAbs > 1
      ? (0.14 * (rpmNow / sp.redlineRpm) * sp.torqueNm * ratio * sp.drivetrainEff) / Math.max(0.6, sp.wheelRadius) * 0.03
      : 0;

    // ---- tyre friction ----------------------------------------------------------
    const mu = sp.muTyre * mods.gripMul * this.surfaceMu;
    // longitudinal weight transfer: accelerating loads the rear and unloads the
    // front (and braking does the opposite)
    const transfer = (mass * this.lastAccel * sp.cgHeight) / Math.max(0.5, wheelbase);
    const nFront = Math.max(80, staticFront - transfer * 0.9);
    const nRear = Math.max(80, staticRear + transfer * 0.9);
    const fFrontMax = mu * nFront;
    const fRearMax = mu * nRear;

    // ---- axle slip angles -------------------------------------------------------
    const yawRate = this.yawRate;
    const vFront = vLat + a * yawRate;
    const vRear = vLat - b * yawRate;
    const vRef = Math.max(1.0, Math.abs(vFwd));
    const alphaFront = Math.atan2(vFront, vRef) - this.steerAngle * Math.sign(vFwd || 1);
    const alphaRear = Math.atan2(vRear, vRef);

    // Cornering stiffness: linear near zero slip, saturating past the peak.
    // A tyre needs about 7-8 degrees of slip to reach its peak force, so
    // C = Fmax / 0.13 gives peak grip at ~7.5 deg and a progressive breakaway.
    const cFront = (fFrontMax / 0.13) * sp.tyreStiffness;
    const cRear = (fRearMax / 0.13) * sp.tyreStiffness;
    let latFront = -(cFront * alphaFront);
    let latRear = -(cRear * alphaRear);

    // ---- longitudinal forces per axle -------------------------------------------
    const rearShare = sp.drivetrain === 'AWD' ? sp.awdRearBias : sp.drivetrain === 'FWD' ? 0 : 1;
    const frontShare = 1 - rearShare;
    const dir = Math.sign(vFwd || 1);

    // brake force split (front-biased like a real car), ABS-capped so the tyre
    // can still make lateral force while braking
    const brakeFront = Math.min(brake * sp.brakeForce * 0.62, fFrontMax * 0.98);
    const brakeRear = Math.min(brake * sp.brakeForce * 0.38, fRearMax * 0.98);
    let longFront = -dir * brakeFront + throttle * driveForce * frontShare - dir * engineBraking * frontShare;
    let longRear = -dir * brakeRear + throttle * driveForce * rearShare - dir * engineBraking * rearShare;
    // reverse is a rear-driven (or all-driven) push backwards
    if (reverse > 0) {
      longRear -= reverse * Math.max(rearShare, 0.5);
      longFront -= reverse * frontShare * 0.5;
    }
    // handbrake: locks the rear axle — it stops making longitudinal *or* lateral grip
    if (input.handbrake) {
      longRear -= dir * fRearMax * 0.95;
      latRear *= 0.18;
    } else {
      // a big rear slip angle scrubs a little lateral grip (progressive drift)
      latRear *= 1 - Math.min(0.3, Math.abs(alphaRear) * 1.1);
    }

    // friction circle per axle: the combined force cannot exceed mu*N
    const clamp2d = (fx: number, fy: number, max: number): [number, number] => {
      const mag = Math.hypot(fx, fy);
      if (mag <= max || mag < 1e-6) return [fx, fy];
      const k = max / mag;
      return [fx * k, fy * k];
    };
    const [fxF, fyF] = clamp2d(longFront, latFront, fFrontMax);
    const [fxR, fyR] = clamp2d(longRear, latRear, fRearMax);
    const frameFx = fxF + fxR;
    const frameFy = fyF + fyR;

    // ---- body-frame accelerations -----------------------------------------------
    // drag + rolling resistance (aero) + engine braking
    const drag = sp.dragK * mods.dragMul * vFwd * Math.abs(vFwd) + 0.35 * vFwd;
    let accelLong = (frameFx - drag - Math.sign(vFwd) * engineBraking) / mass;
    // off-track: grass/gravel is a lot of drag and less grip
    if (this.offTrack) {
      accelLong -= vFwd * 0.9;
      accelLong -= vFwd * Math.abs(vFwd) * 0.02;
    }
    const accelLat = frameFy / mass;

    // integrate body-frame velocities
    let newVFwd = vFwd + accelLong * h;
    let newVLat = vLat + accelLat * h;
    // yaw: moment from the two axle lateral forces
    const moment = fyF * a - fyR * b;
    this.yawRate += (moment / this.inertiaY) * h;
    // yaw damping (tyre scrub + stability control so it is not a spinning top)
    this.yawRate *= 1 - Math.min(0.9, h * 2.2);
    this.yaw += this.yawRate * h;

    // recompose the world velocity from the *old* heading (the body has turned,
    // but momentum is in world space)
    this.vel.x = fwdX * newVFwd + rightX * newVLat;
    this.vel.z = fwdZ * newVFwd + rightZ * newVLat;
    this.pos.x += this.vel.x * h;
    this.pos.z += this.vel.z * h;
    this.pos.y = 0;

    // sign-safe: if we crossed zero in a braking step, stop rather than reverse
    if (vFwd > 0 && newVFwd < 0 && brake > 0) { newVFwd = 0; newVLat *= 0.5; }
    this.speed = newVFwd;
    this.slipAngle = Math.atan2(newVLat, Math.max(1.0, Math.abs(newVFwd)));
    this.lastAccel = accelLong;

    // a drifted car: real slip angle AND real speed, not a magic threshold
    this.drifting = Math.abs(this.slipAngle) > 0.16 && speed > 6;

    // gearbox selection: shift up near the redline, down near idle
    const gs = gearboxFor(sp, speedAbs);
    if (gs.gear > this.gear) this.gear = Math.min(gs.gear, this.gear + 1);
    else if (gs.gear < this.gear && (rpmNow < sp.redlineRpm * 0.72 || gs.gear === this.gear - 1)) this.gear = gs.gear;
    this.accumGearRpm = gs.rpm;
    // expose a normalised rpm for the HUD/audio (0..1 across idle..redline)
    this.rpm = Math.max(0.02, Math.min(1, (this.accumGearRpm - sp.idleRpm) / (sp.redlineRpm - sp.idleRpm)));
  }

  private accumGearRpm = 800;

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
