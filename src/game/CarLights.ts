import * as BABYLON from '@babylonjs/core';
import type { CarDressRefs } from './CarDress';

/*
 * Vehicle lighting rig.
 *
 * One place that owns every lamp on a car: emissive lens intensities, the two
 * real spot lights that actually light the road ahead, and the additive "beam
 * volume" cones that make those beams visible in fog and rain.
 *
 * It exposes setEnvironment(darkness, fog) so the beams get stronger as the
 * sky gets darker / denser — that is what makes headlights read in wet weather
 * instead of looking like decals.
 */

export interface LightInput {
  speed: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
  steer: number;
  boosting: boolean;
  reversing: boolean;
  crashFlash?: number;
}

export class CarLights {
  private scene: BABYLON.Scene;
  private root: BABYLON.TransformNode;
  private refs: CarDressRefs;
  private spots: BABYLON.SpotLight[] = [];
  private brakeGlow: BABYLON.PointLight | null;
  private beams: BABYLON.Mesh[] = [];
  private beamsVisible = false;
  /** headlamps are only lit while the car is actually being driven */
  lampsOn = false;
  private beamMat: BABYLON.StandardMaterial | null = null;
  private darkness = 0.55;
  private rootQuat = new BABYLON.Quaternion();
  private fog = 0.001;
  private blink = 0;
  private indicatorSide = 0;
  private steerHold = 0;
  private crashFlash = 0;
  private brakeCool = 0;
  private lastBraking = false;

  /** one shared gradient for every beam cone */
  private static beamTextures = new WeakMap<BABYLON.Scene, BABYLON.DynamicTexture>();
  private static beamTex(scene: BABYLON.Scene): BABYLON.DynamicTexture {
    let t = CarLights.beamTextures.get(scene);
    if (!t) { t = beamTexture(scene); CarLights.beamTextures.set(scene, t); }
    return t;
  }

  constructor(scene: BABYLON.Scene, root: BABYLON.TransformNode, refs: CarDressRefs, isPlayer: boolean) {
    this.scene = scene;
    this.root = root;
    this.refs = refs;

    // TWO real spot lights per car — but ONLY for the player. An AI car has no
    // tow hitch worth a spotlight anyway, and more importantly every extra real
    // light raises `scene.lights.length`, which the glTF loader copies into
    // `maxSimultaneousLights` on EVERY material in the scene. That overflowed
    // GL_MAX_VERTEX_UNIFORM_BUFFERS and blacked out every shader in the game.
    if (isPlayer) for (const side of [-1, 1]) {
      const sp = new BABYLON.SpotLight(
        `headlamp_${side}_${root.name}`,
        new BABYLON.Vector3(side * 0.74, 0.55, 1.95),
        new BABYLON.Vector3(side * -0.10, -0.17, 1),
        Math.PI / 3.1,
        5.5,
        scene,
      );
      sp.diffuse = new BABYLON.Color3(0.92, 0.95, 1.0);
      sp.specular = new BABYLON.Color3(0.9, 0.93, 1.0);
      sp.intensity = 0;
      sp.range = 85;
      sp.parent = root;
      sp.shadowEnabled = false;
      this.spots.push(sp);
    }

    // brake glow: a cheap red point light behind the car (only while braking)
    this.brakeGlow = isPlayer
      ? new BABYLON.PointLight(`brakeGlow_${root.name}`, new BABYLON.Vector3(0, 0.78, -2.5), scene)
      : null;
    if (this.brakeGlow) {
      this.brakeGlow.diffuse = new BABYLON.Color3(1, 0.1, 0.05);
      this.brakeGlow.intensity = 0;
      this.brakeGlow.range = 9;
      this.brakeGlow.parent = root;
    }

    // additive beam volumes (visible shafts in fog) — player only: an AI car
    // gets lenses and nothing else, so it costs zero meshes and zero materials
    if (isPlayer) {
      this.beamMat = new BABYLON.StandardMaterial(`beamMat_${root.name}`, scene);
      this.beamMat.disableLighting = true;
      this.beamMat.emissiveColor = new BABYLON.Color3(0, 0, 0);
      this.beamMat.emissiveTexture = CarLights.beamTex(scene);
      this.beamMat.opacityTexture = this.beamMat.emissiveTexture;
      this.beamMat.alpha = 0;
      this.beamMat.alphaMode = BABYLON.Engine.ALPHA_ADD;
      this.beamMat.backFaceCulling = false;
      this.beamMat.disableDepthWrite = true;
      this.beamMat.fogEnabled = false;
      for (const side of [-1, 1]) {
        const cone = BABYLON.MeshBuilder.CreateCylinder(
          `beam_${side}_${root.name}`,
          { diameterTop: 0.18, diameterBottom: 3.4, height: 15, tessellation: 14, cap: BABYLON.Mesh.NO_CAP },
          scene,
        );
        // cylinder is +Y; rotate so it points forward (+Z) and push the narrow
        // end to the lamp
        cone.rotation.x = Math.PI / 2;
        cone.rotation.z = side * -0.06;
        cone.position.set(side * 0.74, 0.52, 9.2);
        cone.material = this.beamMat;
        cone.parent = root;
        cone.isPickable = false;
        cone.receiveShadows = false;
        cone.setEnabled(false);
        this.beams.push(cone);
      }
    }
  }

  /** darkness 0..1, fog density in m^-1 */
  setEnvironment(darkness: number, fog: number) {
    this.darkness = darkness;
    this.fog = fog;
  }

  update(dt: number, input: LightInput) {
    const r = this.refs;
    // the root node only ever uses rotation.y, so the car's forward axis in
    // world space comes straight out of that yaw
    const yaw = this.root.rotation.y;
    const fwd = new BABYLON.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const braking = input.brake > 0.1 || input.handbrake;
    if (braking) this.brakeCool = 0.7; // rotors stay hot for a moment after
    this.brakeCool = Math.max(0, this.brakeCool - dt);
    this.crashFlash = Math.max(0, (input.crashFlash ?? 0));

    // ---- head lamps ------------------------------------------------------
    // a parked showroom car has everything switched off
    const lampOn = this.lampsOn ? 0.22 + this.darkness * 1.05 : 0;
    for (let i = 0; i < this.spots.length; i++) {
      const sp = this.spots[i];
      const side = i === 0 ? -1 : 1;
      sp.direction.set(
        side * -0.10 + fwd.x, fwd.y - 0.17, fwd.z,
      );
      sp.intensity = lampOn * (13 + this.fog * 2600);
    }
    if (r.headLens) {
      r.headLens.emissiveColor.set(0.92 * lampOn, 0.96 * lampOn, 1.0 * lampOn);
      r.headLens.emissiveIntensity = 1.0;
    }
    if (r.drl) r.drl.emissiveIntensity = 1.6 + this.darkness * 0.8;

    // Beam volumes: only while driving, and only when there is something in
    // the air to catch them. A parked showroom car shows NO beam geometry at
    // all — the cones used to stay in the scene as disabled meshes, so they
    // still ate raycasts and still lit the showroom floor.
    const beamA = Math.min(0.5, this.fog * 62 + this.darkness * 0.05);
    if (this.beamMat) this.beamMat.alpha = beamA;
    const showBeam = this.lampsOn && beamA > 0.03;
    if (showBeam !== this.beamsVisible) {
      this.beamsVisible = showBeam;
      for (const b of this.beams) b.setEnabled(showBeam);
    }

    // ---- brake lamps -----------------------------------------------------
    const bI = braking ? 3.6 : 0.16;
    if (r.brake) r.brake.emissiveIntensity = bI;
    if (r.tail) r.tail.emissiveIntensity = braking ? 2.6 : 0.55 + this.darkness * 0.35;
    if (this.brakeGlow) this.brakeGlow.intensity = braking ? 2.4 : 0;
    // rotors glow after hard braking
    if (r.disc) {
      const heat = this.brakeCool * 0.5;
      r.disc.emissiveColor.set(heat * 0.9, heat * 0.12, heat * 0.02);
    }
    void this.lastBraking;
    this.lastBraking = braking;

    // ---- reverse lamps ---------------------------------------------------
    if (r.reverse) r.reverse.emissiveIntensity = input.reversing ? 1.8 : 0.0;

    // ---- indicators ------------------------------------------------------
    if (r.indicatorL && r.indicatorR) {
      const hardLeft = input.steer < -0.55;
      const hardRight = input.steer > 0.55;
      if (hardLeft || hardRight) {
        const side = hardLeft ? -1 : 1;
        if (this.indicatorSide !== side) { this.indicatorSide = side; this.steerHold = 0; }
        this.steerHold += dt;
      } else {
        this.steerHold = Math.max(0, this.steerHold - dt * 2);
        if (this.steerHold <= 0) this.indicatorSide = 0;
      }
      // hazards blink on a crash
      const hazard = this.crashFlash > 0.01;
      const on = hazard ? (Math.sin(this.blink * 12) > 0 ? 1 : 0) : 0;
      this.blink += dt;
      const tick = Math.sin(this.blink * 11 > 0 ? this.blink * 11 : this.blink * 11) > 0 ? 1 : 0;
      void tick;
      const phase = (Math.sin(this.blink * 9.5) > 0) ? 1 : 0;
      r.indicatorL.emissiveIntensity = hazard ? on * 2.4 : (this.indicatorSide === -1 ? phase * 2.4 : 0.05);
      r.indicatorR.emissiveIntensity = hazard ? on * 2.4 : (this.indicatorSide === 1 ? phase * 2.4 : 0.05);
    }
  }

  dispose() {
    for (const sp of this.spots) sp.dispose();
    this.brakeGlow?.dispose();
    for (const b of this.beams) b.dispose();
    this.beamMat?.dispose();
    this.beamMat = null;
  }
}

/** soft gradient used for the beam cone (bright at the lamp, fading out) */
function beamTexture(scene: BABYLON.Scene): BABYLON.DynamicTexture {
  const tex = new BABYLON.DynamicTexture('beamTex', { width: 64, height: 256 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, 64, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, 'rgba(210,225,255,0.55)');
  g.addColorStop(0.18, 'rgba(190,210,255,0.30)');
  g.addColorStop(0.55, 'rgba(170,195,255,0.12)');
  g.addColorStop(1.0, 'rgba(160,190,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);
  // soften the sides so the cone has no hard silhouette
  const side = ctx.createLinearGradient(0, 0, 64, 0);
  side.addColorStop(0, 'rgba(0,0,0,0.55)');
  side.addColorStop(0.5, 'rgba(0,0,0,0)');
  side.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = side;
  ctx.fillRect(0, 0, 64, 256);
  ctx.globalCompositeOperation = 'source-over';
  tex.update();
  tex.hasAlpha = true;
  return tex;
}
